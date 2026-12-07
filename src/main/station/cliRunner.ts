import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Writable } from 'node:stream';
import { setTimeout as delay } from 'node:timers/promises';

import { Schema } from 'effect';

import { StationNegotiation } from '../../shared/stationChatWire';
import { decodeStationCommand } from '../../shared/stationContract';
import { archiveBytes } from './archiveClient';
import { stationQuery, StationRemoteError, stationWatch } from './clientApi';
import { stationCommands } from './clientCommands';
import { IncompatibleStation, stationExitStatus } from './cliExit';
import { cliHelp, CliUsageError, planCli } from './cliPlan';
import { inspectFirmwareFile } from './firmwareCli';
import { openStationApplication } from './http';
import { selectionFile, writeSelection } from './interchange';
import { UnconfirmedStationCommand } from './localClient';
import { acquireLocalStation, StationAlreadyRunningError } from './localServer';
import { clearMapPack, currentMapPack, installMapPack } from './mapPack';
import { exportMedia, publishFile } from './mediaCli';
import { stationDirectory } from './profile';
import { stageLegacyProfile } from './profileCapture';
import { exportStationProfile } from './profileExport';
import { downloadProfile, previewProfile } from './profileTransferClient';
import { profileWorker } from './profileTransferFiles';
import { loginWithRepeaterCredential } from './repeaterClientLogin';
import { repeaterClientVault } from './repeaterClientVault';
import { readRoomPassword } from './roomCli';
import { roomClientCredential } from './roomClientCredentials';
import { readScheduleDefinition } from './scheduleCli';
import { deviceSettingNames, readChannelKey, readDeviceSecretFile } from './settingsCli';
import { runSpectrum } from './spectrumCli';
import { requestWifi } from './wifiClient';
import { exportWifi } from './wifiExport';

const compatible = Schema.is(StationNegotiation);

async function line(stream: Writable, text: string) {
  if (!stream.write(text + '\n')) await once(stream, 'drain');
}

function printable(value: unknown): string {
  // JSON escapes terminal controls carried by radio names or message bodies.
  return JSON.stringify(value, null, 2);
}

export async function runStationCli(
  args: string[],
  io: {
    input?: NodeJS.ReadStream;
    out: Writable;
    err: Writable;
    signal: AbortSignal;
    workerPath: string;
  },
): Promise<number> {
  let plan: ReturnType<typeof planCli>;
  try {
    plan = planCli(args, randomUUID);
  } catch (error) {
    // catch-no-log-ok the cli writes its usage error to the caller's stderr.
    await line(io.err, error instanceof Error ? error.message : 'invalid arguments');
    return 2;
  }
  const dir = stationDirectory(plan.profile);
  if (plan.action === 'help') {
    await line(io.out, cliHelp);
    return 0;
  }
  const snapshot = async () => {
    const value = await stationQuery(dir, '/v1/snapshot?limit=1', { signal: io.signal });
    if (!compatible(value)) throw new IncompatibleStation('incompatible station api version');
    return value;
  };
  let checked: Promise<StationNegotiation> | undefined;
  const snap = () => (checked ??= snapshot());
  const selectedRadio = async () => {
    if (plan.radio) return plan.radio;
    const { radios } = await snap();
    if (radios.length !== 1) throw new CliUsageError('select a radio with --radio <public key>');
    return radios[0].radio_id;
  };
  try {
    if (plan.action === 'inspect-firmware') {
      const inspection = await inspectFirmwareFile(plan.file, plan.bootloader).catch(
        (cause: unknown) => {
          if (cause instanceof Error && !('code' in cause)) throw new CliUsageError(cause.message);
          throw new CliUsageError('could not read the selected firmware file');
        },
      );
      await line(io.out, printable(inspection));
      return 0;
    }
    if (plan.action === 'serve') {
      const shutdown = new AbortController();
      const exitSignal = AbortSignal.any([io.signal, shutdown.signal]);
      const station = await acquireLocalStation(dir, () =>
        openStationApplication(dir, io.workerPath, () => {
          shutdown.abort();
        }),
      ).catch(async (error: unknown) => {
        if (!(error instanceof StationAlreadyRunningError)) throw error;
        const existing = await snap();
        await line(
          io.err,
          'station already running · profile ' +
            plan.profile +
            ' · api v' +
            String(existing.api_version),
        );
        return null;
      });
      if (!station) return 0;
      try {
        await line(io.err, 'station ready · profile ' + plan.profile);
        if (!exitSignal.aborted)
          await new Promise<void>((done) => {
            exitSignal.addEventListener(
              'abort',
              () => {
                done();
              },
              { once: true },
            );
          });
      } finally {
        await station.close();
      }
      return 0;
    }
    // Local file operations and report drafts work before a station is started.
    if (
      ![
        'device-list',
        'report-draft',
        'profile-preview',
        'profile-export',
        'map-pack',
        'map-install-pack',
        'map-clear-pack',
        'repeater-credentials',
        'pending-commands',
        'room-client-credential',
        'dismiss-command',
      ].includes(plan.action)
    )
      await snap();
    if (plan.action === 'watch') {
      const snapshot = await snap();
      let cursor = plan.after ?? snapshot.cursor;
      if (!plan.after) await line(io.out, JSON.stringify({ kind: 'checkpoint', cursor }));
      let retries = 0;
      while (!io.signal.aborted) {
        try {
          for await (const item of stationWatch(dir, cursor, io.signal, plan.radio)) {
            await line(io.out, JSON.stringify(item));
            cursor = item.cursor;
            retries = 0;
          }
        } catch (error) {
          if (io.signal.aborted) break;
          if (error instanceof StationRemoteError || retries >= 5) throw error;
          retries++;
          await line(io.err, 'station stream interrupted · resuming from last cursor');
          await delay(Math.min(5000, 250 * 2 ** retries), undefined, { signal: io.signal });
        }
      }
      return io.signal.aborted ? 130 : 0;
    }
    if (plan.action === 'spectrum') {
      let radio = plan.radio;
      if (!radio) {
        const state = await snap();
        if (state.radios.length !== 1)
          throw new CliUsageError('select the receiver with --radio <public key>');
        radio = state.radios[0].radio_id;
      }
      await runSpectrum(dir, radio, plan, io.signal, (text) => line(io.out, text));
      return io.signal.aborted && plan.view === 'watch' ? 130 : 0;
    }
    if (plan.action === 'archive-record') {
      for await (const chunk of archiveBytes(
        (path) => stationQuery(dir, path, { signal: io.signal }),
        plan.collection,
        plan.seq,
      ))
        if (!io.out.write(chunk)) await once(io.out, 'drain', { signal: io.signal });
      await line(io.out, '');
      return 0;
    }
    let result: unknown;
    let exitCode = 0;
    if (plan.action === 'pending-commands')
      result = await stationCommands(dir, 'cli').recover(io.signal);
    if (plan.action === 'room-client-credential') {
      const radio = await selectedRadio();
      const command_id = plan.explicitId ? plan.commandId : undefined;
      const action =
        plan.kind === 'remember'
          ? {
              kind: 'remember' as const,
              command_id,
              password: plan.passwordStdin ? await readRoomPassword(io.input ?? process.stdin) : '',
            }
          : plan.kind === 'saved'
            ? { kind: 'saved' as const, command_id }
            : { kind: plan.kind };
      const update = await roomClientCredential(
        plan.profile,
        dir,
        radio,
        plan.peer,
        action,
        io.signal,
      );
      result = update;
      if (plan.kind === 'remember' && !update.saved) {
        await line(io.err, 'room login succeeded. saving the password on this client failed.');
        exitCode = 1;
      }
    }
    if (plan.action === 'dismiss-command') {
      await stationCommands(dir, 'cli').dismiss(plan.id);
      result = { dismissed: plan.id };
    }
    if (plan.action === 'repeater-credentials') {
      const vault = repeaterClientVault(plan.profile);
      if (plan.forgetRole) await vault.forget(plan.targetRadio, plan.peer, plan.forgetRole);
      result = {
        radio_id: plan.targetRadio,
        peer_key: plan.peer,
        roles: await vault.roles(plan.targetRadio, plan.peer),
      };
    }
    if (plan.action === 'repeater-credential-login') {
      const radio = await selectedRadio();
      const credential =
        plan.credential.mode === 'remember'
          ? {
              mode: 'remember' as const,
              password: await readRoomPassword(io.input ?? process.stdin),
            }
          : plan.credential;
      const login = await loginWithRepeaterCredential(
        plan.profile,
        dir,
        radio,
        plan.peer,
        credential,
        io.signal,
      );
      result = login;
      if (login.remembered === false) {
        await line(io.err, 'repeater login succeeded. saving the password on this client failed.');
        exitCode = 1;
      }
    }
    if (plan.action === 'map-pack') result = { pack: await currentMapPack(dir) };
    if (plan.action === 'map-install-pack') result = { pack: await installMapPack(dir, plan.file) };
    if (plan.action === 'map-clear-pack') {
      await clearMapPack(dir);
      result = { pack: null };
    }
    if (plan.action === 'export-selection')
      result = await writeSelection(
        plan.file,
        await selectionFile(dir, { kind: plan.kind, radio: plan.radio!, id: plan.id }),
      );
    if (plan.action === 'report-draft') result = plan.report;
    if (plan.action === 'export-wifi') {
      const selected = plan.targetRadio;
      try {
        result = await exportWifi(plan.file, () => requestWifi(dir, selected, io.signal));
      } catch (cause) {
        // catch-no-log-ok Filesystem and decoder failures are intentionally credential-free.
        if (cause instanceof StationRemoteError) throw cause;
        throw new CliUsageError(
          'could not export wi-fi credential to a new file in an owner-only directory',
        );
      }
    }
    if (plan.action === 'device-list') result = deviceSettingNames();
    if (plan.action === 'schedule-file') {
      const definition = await readScheduleDefinition(plan.path);
      const cmd = {
        kind: 'schedule.save',
        command_id: plan.commandId,
        slot: plan.slot,
        expect: plan.expect,
        definition,
      };
      await line(io.err, 'command id ' + JSON.stringify(plan.commandId));
      result = await stationQuery(dir, '/v1/commands', {
        method: 'POST',
        body: JSON.stringify(cmd),
        signal: io.signal,
      });
    }
    if (plan.action === 'channel-key-file') {
      const selected = plan.radio ?? (await snap()).radios;
      const radio =
        typeof selected === 'string'
          ? selected
          : selected.length === 1
            ? selected[0].radio_id
            : null;
      if (!radio) throw new CliUsageError('select a radio with --radio <public key>');
      const command = decodeStationCommand(
        plan.command(
          radio,
          plan.deviceSecret
            ? await readDeviceSecretFile(plan.file)
            : await readChannelKey(plan.file),
        ),
      );
      if (!command) throw new CliUsageError('invalid channel configuration');
      await line(io.err, 'command id ' + JSON.stringify(plan.commandId));
      result = await stationQuery(dir, '/v1/commands', {
        method: 'POST',
        body: JSON.stringify(command),
        signal: io.signal,
      });
    }
    if (plan.action === 'stop')
      result = await stationQuery(dir, '/v1/stop', {
        method: 'POST',
        body: '{}',
        signal: io.signal,
      });
    if (plan.action === 'profile-preview' || plan.action === 'profile-export') {
      // Preserve the local offline file commands when no station is running.
      const online = await snap().then(
        (snapshot) => snapshot.capabilities?.includes('profile.stream.v1') === true,
        (cause: unknown) => {
          if (
            cause instanceof Error &&
            'code' in cause &&
            (cause.code === 'ENOENT' || cause.code === 'ECONNREFUSED')
          )
            return false;
          throw cause;
        },
      );
      if (plan.action === 'profile-preview')
        result = online
          ? await previewProfile(
              dir,
              plan.path,
              profileWorker(process.execPath, io.workerPath),
              io.signal,
            )
          : await stageLegacyProfile(plan.path, dir);
      else
        result = online
          ? await downloadProfile(dir, plan.path, io.signal)
          : await exportStationProfile(dir, plan.path);
    }
    if (plan.action === 'media-export')
      result = await exportMedia(dir, plan.id, plan.file, io.signal);
    if (plan.action === 'media-publish') {
      const radio = await selectedRadio();
      const command = await publishFile(plan, radio, plan.commandId);
      await line(io.err, 'command id ' + JSON.stringify(plan.commandId));
      result = await stationCommands(dir, 'cli').send(command, plan.explicitId, io.signal);
    }
    if (plan.action === 'scoped-query') {
      const radio = await selectedRadio();
      result = await stationQuery(dir, plan.path(radio), { signal: io.signal });
      if ('decode' in plan && plan.decode) result = plan.decode(result);
    }
    if (plan.action === 'query') {
      result = await stationQuery(dir, plan.path, { signal: io.signal });
      if ('decode' in plan && plan.decode) result = plan.decode(result);
    }
    if (plan.action === 'mutate') {
      await line(io.err, 'command id ' + JSON.stringify(plan.commandId));
      let radio = plan.radio;
      if (plan.needsRadio && !radio) {
        const state = await snap();
        if (state.radios.length !== 1)
          throw new CliUsageError('select a radio with --radio <public key> (see radio list)');
        radio = state.radios[0].radio_id;
      }
      const command = decodeStationCommand(plan.command(radio ?? ''));
      if (!command) throw new CliUsageError('invalid command arguments');
      if (
        (command.kind === 'room.login' && command.credential_mode !== 'saved') ||
        command.kind === 'repeater.login'
      ) {
        const password = plan.passwordStdin
          ? await readRoomPassword(io.input ?? process.stdin)
          : '';
        await stationQuery(
          dir,
          command.kind === 'room.login' ? '/v1/rooms/credentials' : '/v1/repeaters/credentials',
          {
            method: 'POST',
            signal: io.signal,
            body: JSON.stringify({
              command_id: command.command_id,
              radio_id: command.radio_id,
              peer_key: command.peer_key,
              password,
            }),
          },
        );
      }
      result = await stationCommands(dir, 'cli').send(command, plan.explicitId, io.signal);
    }
    await line(io.out, plan.format === 'json' ? JSON.stringify(result) : printable(result));
    return exitCode;
  } catch (error) {
    // catch-no-log-ok each failure is reported on stderr with a scriptable exit status.
    if (error instanceof UnconfirmedStationCommand) {
      await line(
        io.err,
        error.message + ' · inspect with meshcord operation pending --profile ' + plan.profile,
      );
      return 6;
    }
    if (io.signal.aborted) return 130;
    if (error instanceof IncompatibleStation) {
      await line(io.err, error.message);
      return 7;
    }
    if (error instanceof StationRemoteError) {
      await line(io.err, JSON.stringify({ error: { code: error.code, message: error.message } }));
      return stationExitStatus(error.code);
    }
    if (error instanceof CliUsageError) {
      await line(io.err, error.message);
      return 2;
    }
    if (
      error instanceof Error &&
      'code' in error &&
      (error.code === 'EACCES' || error.code === 'EPERM')
    ) {
      await line(io.err, 'access to the station profile was denied');
      return 3;
    }
    const missing =
      error instanceof Error &&
      'code' in error &&
      ['ENOENT', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'EPIPE'].includes(String(error.code));
    await line(
      io.err,
      missing
        ? 'station unavailable · start meshcord serve --profile ' + plan.profile
        : error instanceof Error
          ? JSON.stringify(error.message)
          : 'station unavailable',
    );
    return missing ? 4 : 1;
  }
}
