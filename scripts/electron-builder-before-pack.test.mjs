import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  FileMatcher,
  getMainFileMatchers,
  getNodeModuleFileMatcher,
} from 'app-builder-lib/out/fileMatcher.js';
import { doMergeConfigs } from 'app-builder-lib/out/util/config/config.js';
import yaml from 'js-yaml';
import path from 'path';
import {
  archKeyFromElectronBuilder,
  packSidecarResourcePath,
  resolveStagedSidecarPathForPackContext,
  stagedSidecarPath,
} from './reticulum-sidecar-staging.mjs';

const projectRoot = path.resolve('/repo/mesh-client');

describe('reticulum-sidecar-staging', () => {
  it('maps electron-builder Arch enum to staging keys', () => {
    expect(archKeyFromElectronBuilder(1)).toBe('x64');
    expect(archKeyFromElectronBuilder(3)).toBe('arm64');
    expect(() => archKeyFromElectronBuilder(0)).toThrow(/Unsupported electron-builder arch/);
  });

  it('resolves staged sidecar paths per platform and arch', () => {
    expect(stagedSidecarPath(projectRoot, 'win32', 'x64')).toBe(
      path.join(
        projectRoot,
        'resources/reticulum-sidecar/staged/win32-x64/mesh-client-reticulum.exe',
      ),
    );
    expect(stagedSidecarPath(projectRoot, 'win32', 'arm64')).toBe(
      path.join(
        projectRoot,
        'resources/reticulum-sidecar/staged/win32-arm64/mesh-client-reticulum.exe',
      ),
    );
    expect(stagedSidecarPath(projectRoot, 'linux', 'arm64')).toBe(
      path.join(
        projectRoot,
        'resources/reticulum-sidecar/staged/linux-arm64/mesh-client-reticulum',
      ),
    );
    expect(stagedSidecarPath(projectRoot, 'darwin', 'arm64')).toBe(
      path.join(
        projectRoot,
        'resources/reticulum-sidecar/staged/darwin-arm64/mesh-client-reticulum',
      ),
    );
    expect(stagedSidecarPath(projectRoot, 'darwin', 'x64')).toBe(
      path.join(projectRoot, 'resources/reticulum-sidecar/staged/darwin-x64/mesh-client-reticulum'),
    );
  });

  it('resolves pack context paths for beforePack hook', () => {
    expect(resolveStagedSidecarPathForPackContext(projectRoot, 'win32', 3)).toBe(
      stagedSidecarPath(projectRoot, 'win32', 'arm64'),
    );
    expect(packSidecarResourcePath(projectRoot, 'win32')).toBe(
      path.join(projectRoot, 'resources/reticulum-sidecar/mesh-client-reticulum.exe'),
    );
    expect(packSidecarResourcePath(projectRoot, 'linux')).toBe(
      path.join(projectRoot, 'resources/reticulum-sidecar/mesh-client-reticulum'),
    );
  });
});

describe('packaged sidecar resources', () => {
  it('ships the selected binary without staging copies for either architecture', () => {
    const config = yaml.load(readFileSync('electron-builder.yml', 'utf8'));
    const resource = config.extraResources.find(
      (entry) => entry.from === 'resources/reticulum-sidecar',
    );
    const source = path.join(projectRoot, resource.from);
    const matcher = new FileMatcher(
      source,
      '/bundle/reticulum-sidecar',
      (value) => value,
      resource.filter,
    );
    const filter = matcher.createFilter();
    const file = { isDirectory: () => false };
    const directory = { isDirectory: () => true };

    expect(filter(path.join(source, 'mesh-client-reticulum'), file)).toBe(true);
    expect(filter(path.join(source, 'mesh-client-reticulum.exe'), file)).toBe(true);
    expect(filter(path.join(source, 'README.md'), file)).toBe(true);
    expect(filter(path.join(source, 'staged'), directory)).toBe(false);
    for (const platform of ['darwin', 'linux', 'win32']) {
      for (const arch of ['x64', 'arm64']) {
        const staged = path.join(source, 'staged', `${platform}-${arch}`);
        expect(filter(staged, directory)).toBe(false);
        expect(filter(path.join(staged, 'mesh-client-reticulum'), file)).toBe(false);
        expect(filter(path.join(staged, 'mesh-client-reticulum.exe'), file)).toBe(false);
        expect(filter(path.join(staged, 'RESOLVED_SHAS.txt'), file)).toBe(false);
      }
    }
  });
});

describe('windows native addon packaging', () => {
  it('packages legacy app files and native bindings while excluding other build outputs', () => {
    const config = doMergeConfigs([yaml.load(readFileSync('electron-builder.yml', 'utf8'))]);
    const info = {
      projectDir: projectRoot,
      buildResourcesDir: config.directories.buildResources,
      debugLogger: { isEnabled: false },
      config,
    };
    const destination = path.resolve('/bundle');
    const args = [projectRoot, destination, (v) => v, config.win];
    const filters = getMainFileMatchers(
      ...args,
      { info },
      path.join(projectRoot, config.directories.output),
      false,
    ).map((matcher) => matcher.createFilter());
    const inApp = (file) =>
      filters.some((filter) => filter(path.join(projectRoot, file), { isDirectory: () => false }));
    expect(inApp('dist/renderer/index.html')).toBe(true);
    expect(inApp('dist-electron/main/index.js')).toBe(true);
    for (const output of [
      'station/meshcord.cjs',
      'station-windows/x64/node.exe',
      'runtime-cache/node-win-x64.zip',
      'standalone/app/package.json',
    ]) {
      expect(inApp('dist-electron/' + output), output).toBe(false);
    }
    expect(inApp('src/renderer/index.tsx')).toBe(false);
    expect(inApp('.npmrc')).toBe(false);

    const filter = getNodeModuleFileMatcher(...args, info).createFilter();
    const matched = (relative, directory = false) =>
      filter(path.join(projectRoot, 'node_modules/classic-level', relative), {
        isDirectory: () => directory,
      });
    expect(matched('build/Release', true)).toBe(true);
    expect(matched('build/Release/classic_level.node')).toBe(true);
    expect(matched('prebuilds/win32-x64/classic-level.node')).toBe(true);
    expect(matched('build/binding.sln')).toBe(false);
    expect(matched('build/Release/leveldb.lib')).toBe(false);
    expect(matched('build/Release/obj', true)).toBe(false);
    expect(matched('deps/leveldb/Release', true)).toBe(false);
    expect(matched('deps/snappy/snappy.vcxproj.filters')).toBe(false);
  });
});
