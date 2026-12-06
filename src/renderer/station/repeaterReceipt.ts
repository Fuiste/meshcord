import type { RepeaterCommand, RepeaterDesktopApi } from '../../shared/stationRepeater';

/** Closing a view stops observation of the receipt; the station still owns the command. */
export async function requestRepeaterOperation(
  api: RepeaterDesktopApi,
  profile: string,
  cmd: RepeaterCommand,
  signal: AbortSignal,
  credential?: string,
) {
  if (signal.aborted) return;
  await api.repeaterAction(profile, cmd, credential);
  while (!signal.aborted) {
    const receipt = await api.repeaterOperation(profile, cmd.command_id);
    if (signal.aborted) return;
    if (receipt.state === 'failed') throw new Error(receipt.message ?? 'remote request failed');
    if (receipt.state === 'complete') return receipt;
    await new Promise<void>((resolve) => {
      setTimeout(resolve, 600);
    });
  }
}
