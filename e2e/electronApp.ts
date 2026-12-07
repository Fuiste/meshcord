import type { ChildProcess } from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, lstatSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { _electron as electron, type ElectronApplication, type Page } from '@playwright/test';

/** Playwright is always invoked from the repository root (`pnpm run test:e2e`). */
export const repoRoot = process.cwd();

/** Exercise the station shipped alongside the desktop under test. */
export function stationTestRuntime() {
  const packaged = process.env.MESHCORD_E2E_PACKAGED_EXE;
  const cli = packaged
    ? path.join(path.dirname(packaged), 'resources', 'station', 'meshcord.cjs')
    : path.join(repoRoot, 'dist-electron', 'station', 'meshcord.cjs');
  return { cli, runtime: packaged ? path.join(path.dirname(cli), 'node.exe') : process.execPath };
}

const DISPOSE_USER_DATA_MAX_ATTEMPTS = 5;
const DISPOSE_USER_DATA_RETRY_BASE_MS = 50;
/** Graceful `app.close()` budget before escalating to a force-kill. */
const CLOSE_APP_TIMEOUT_MS = 10_000;
/** Short wait after SIGKILL / taskkill for Playwright's close promise to settle. */
const FORCE_KILL_WAIT_MS = 2_000;

export interface LaunchAppOptions {
  /** Start the standalone station desktop against this disposable station home. */
  stationHome: string;
  /** Reuse an existing user-data dir (for relaunch tests). */
  userDataDir?: string;
  /** When true, closeApp/teardown will not delete userDataDir. */
  retainUserData?: boolean;
}

export interface LaunchedApp {
  app: ElectronApplication;
  page: Page;
  userDataDir: string;
  retainUserData: boolean;
  rendererConsoleErrors: string[];
  crashed: boolean;
  didFailLoad: boolean;
}

export function authorizeE2eProfile(userDataDir: string): string {
  if (
    !path.isAbsolute(userDataDir) ||
    !/^mesh-(?:origin-)?e2e-[a-zA-Z0-9]+$/.test(path.basename(userDataDir)) ||
    lstatSync(userDataDir).isSymbolicLink() ||
    path.dirname(realpathSync(userDataDir)) !== realpathSync(tmpdir())
  ) {
    throw new Error('E2E requires a test-owned temporary profile');
  }
  const token = randomUUID();
  writeFileSync(path.join(userDataDir, '.mesh-e2e-profile'), token, { mode: 0o600 });
  return token;
}

/** Resolve after `ms` milliseconds (used by dispose retries and close timeouts). */
function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

/**
 * Remove a temp user-data directory. Retries transient rm failures (e.g. Electron
 * still releasing file locks), then surfaces the final error.
 */
export async function disposeUserData(userDataDir: string): Promise<void> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= DISPOSE_USER_DATA_MAX_ATTEMPTS; attempt++) {
    try {
      rmSync(userDataDir, { recursive: true, force: true });
      return;
    } catch (err) {
      lastError = err;
      if (attempt < DISPOSE_USER_DATA_MAX_ATTEMPTS) {
        await sleepMs(DISPOSE_USER_DATA_RETRY_BASE_MS * attempt);
      }
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

/**
 * Launch the station desktop for E2E, optionally using a packaged executable.
 *
 * Failure path: if setup after `electron.launch` fails (`firstWindow` or readiness
 * waits), close the Electron process, remove a user-data dir owned by this call
 * (created here, not a retained caller-owned dir), and rethrow the original error.
 * CDP session setup is optional and swallowed by a local catch â€” those errors do not
 * reach this outer cleanup path. Specs assign `launched` only after this resolves,
 * so afterEach teardown is not required for that failure path.
 */
export async function launchApp(options: LaunchAppOptions): Promise<LaunchedApp> {
  const stationApp = path.join(repoRoot, 'dist-electron', 'standalone', 'app');
  const packagedExe = process.env.MESHCORD_E2E_PACKAGED_EXE;
  const { cli, runtime } = stationTestRuntime();
  const entries = [
    cli,
    runtime,
    path.join(path.dirname(cli), 'station-store-worker.cjs'),
    packagedExe
      ? path.join(path.dirname(packagedExe), 'resources', 'app.asar')
      : path.join(stationApp, 'dist-electron', 'main', 'station.js'),
  ];
  for (const entry of entries) {
    if (!existsSync(entry)) throw new Error('missing station build file: ' + entry);
  }
  const executablePath =
    packagedExe ?? (createRequire(path.join(repoRoot, 'package.json'))('electron') as string);
  if (!existsSync(executablePath)) {
    throw new Error(`Electron binary not found at ${executablePath}. Run pnpm install.`);
  }

  const ownsUserDataDir = options.userDataDir == null;
  const userDataDir = options.userDataDir ?? mkdtempSync(path.join(tmpdir(), 'mesh-e2e-'));
  const retainUserData = options.retainUserData ?? false;

  const profileToken = authorizeE2eProfile(userDataDir);
  const args = packagedExe ? [] : [stationApp];
  args.push(`--user-data-dir=${userDataDir}`);
  // OS-specific: disposable macOS E2E profiles must not wait for or access the user's Keychain.
  if (process.platform === 'darwin') args.push('--use-mock-keychain');
  // OS-specific: Chromium setuid sandbox is unreliable in headless/CI Linux; match start-electron.mjs.
  if (process.platform === 'linux') {
    args.push('--disable-setuid-sandbox');
  }

  const env: Record<string, string | undefined> = { ...process.env };
  env.MESH_E2E_USER_DATA = userDataDir;
  env.MESHCORD_STATION_HOME = options.stationHome;
  env.MESHCORD_CLIENT_HOME = path.join(userDataDir, 'client');
  env.MESH_E2E_PROFILE_TOKEN = profileToken;

  const app = await electron.launch({
    executablePath,
    args,
    cwd: repoRoot,
    env: env as Record<string, string>,
  });

  try {
    const page = await app.firstWindow();
    const launched: LaunchedApp = {
      app,
      page,
      userDataDir,
      retainUserData,
      rendererConsoleErrors: [],
      crashed: false,
      didFailLoad: false,
    };

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        launched.rendererConsoleErrors.push(msg.text());
      }
    });
    page.on('crash', () => {
      launched.crashed = true;
    });
    page.on('pageerror', (err) => {
      launched.rendererConsoleErrors.push(String(err));
    });

    try {
      const session = await page.context().newCDPSession(page);
      await session.send('Network.enable');
      session.on('Network.loadingFailed', (event: { type?: string; canceled?: boolean }) => {
        if (event.canceled) return;
        if (event.type === 'Document') {
          launched.didFailLoad = true;
        }
      });
    } catch {
      // catch-no-log-ok CDP optional on some Electron builds
    }

    await page.waitForSelector('#root', { state: 'visible', timeout: 45_000 });
    await page
      .getByRole('button', { name: 'open station', exact: true })
      .waitFor({ timeout: 45_000 });

    return launched;
  } catch (err) {
    let shutdownFailed = false;
    try {
      await closeElectronApplication(app);
    } catch (shutdownErr) {
      shutdownFailed = true;
      console.warn(
        '[e2e] Electron shutdown failed after launch error:',
        shutdownErr instanceof Error ? shutdownErr.message : shutdownErr,
      );
    }
    // Only remove the profile once shutdown confirmed the process is gone.
    if (ownsUserDataDir && !shutdownFailed) {
      try {
        await disposeUserData(userDataDir);
      } catch {
        // catch-no-log-ok best-effort; original launch error is rethrown
      }
    }
    throw err;
  }
}

/** True when `proc` is missing or has already exited (exit or signal code set). */
function hasProcessExited(proc: ChildProcess | undefined): boolean {
  return proc?.exitCode !== null || proc?.signalCode !== null;
}

/**
 * Force-kill a stuck Electron process. Windows uses taskkill /T for the tree;
 * POSIX SIGKILLs the main pid only (not the process group â€” Electron may share
 * Playwright's group, and a group kill would take down the test worker).
 */
export function forceKillElectronProcess(proc: ChildProcess | undefined): void {
  if (proc == null || hasProcessExited(proc)) return;
  const pid = proc.pid;
  if (pid == null) return;

  try {
    if (process.platform === 'win32') {
      // OS-specific: taskkill /T ends the Electron process tree on Windows.
      execFileSync('taskkill', ['/pid', String(pid), '/T', '/F'], { stdio: 'ignore' });
      return;
    }
    process.kill(pid, 'SIGKILL');
  } catch {
    // catch-no-log-ok process already exited or is inaccessible
  }
}

/** Outcome of {@link closeElectronApplication}. */
export interface CloseElectronApplicationResult {
  /** True when graceful close did not exit the process and a force-kill was used. */
  forceKilled: boolean;
}

/**
 * Close an ElectronApplication with a hard timeout. A hung or rejected `app.close()`
 * (before-quit handlers, CDP sessions, stray children) previously burned the full
 * Playwright test timeout in afterEach and then the worker teardown budget, failing
 * CI even when the flaky test itself passed on retry.
 *
 * Resolves only after the Electron process has exited. Force-kills when close times
 * out or settles while the process is still live; throws if it remains alive after
 * the force-kill wait so callers do not delete a still-locked profile.
 */
export async function closeElectronApplication(
  app: ElectronApplication,
): Promise<CloseElectronApplicationResult> {
  let proc: ChildProcess | undefined;
  try {
    proc = app.process();
  } catch {
    // catch-no-log-ok process() can throw if the app already exited
  }

  // Settle rejections so the race can finish; process liveness is the success signal.
  const closePromise = app.close().catch(() => {
    // catch-no-log-ok close may reject while exiting or after a prior kill
  });

  const timedOut = await Promise.race([
    closePromise.then(() => false as const),
    sleepMs(CLOSE_APP_TIMEOUT_MS).then(() => true as const),
  ]);

  let forceKilled = false;
  if (!hasProcessExited(proc)) {
    forceKilled = true;
    forceKillElectronProcess(proc);
    // Always wait the budget â€” a settled closePromise must not skip the kill settle time.
    if (!hasProcessExited(proc)) {
      await sleepMs(FORCE_KILL_WAIT_MS);
    }
  }

  if (!hasProcessExited(proc)) {
    throw new Error(
      timedOut
        ? 'Timed out closing Electron app; process still running after force-kill'
        : 'Electron process still running after close/force-kill',
    );
  }

  if (forceKilled) {
    console.warn(
      '[e2e] closeElectronApplication: Electron did not exit cleanly; used force-kill fallback',
    );
  }

  return { forceKilled };
}

/** Close a launched E2E app with the bounded force-kill close path. */
export async function closeApp(launched: LaunchedApp): Promise<void> {
  await closeElectronApplication(launched.app);
}
