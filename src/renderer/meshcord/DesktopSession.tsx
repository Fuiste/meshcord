import { Effect } from 'effect';
import { useEffect, useEffectEvent, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { classifyMeshClientDeepLink } from '../../shared/meshClientDeepLink';
import { ConfirmModal } from '../components/ConfirmModal';
import { useToast } from '../components/Toast';
import { useChatMacroShortcuts } from '../hooks/useChatMacroShortcuts';
import { generateLetsMeshAuthToken, readMeshcoreIdentityAsync } from '../lib/letsMeshJwt';
import { shouldAutoLaunchMeshcoreMqttAtStartup, tryAutoLaunchMqtt } from '../lib/mqttAutoLaunch';
import { offerMeshcoreChannelQr } from '../lib/qrChannelHandoff';
import { registerRoomMacroNavigator, type RoomMacroPlan } from '../lib/roomMacros';
import { MESH_PROTOCOL_STORAGE_KEY } from '../lib/storedMeshProtocol';
import type { MeshcordSession } from './session';

type RadioLink = Extract<
  ReturnType<typeof classifyMeshClientDeepLink>,
  { kind: 'meshcoreChannelAdd' | 'meshcoreContactAdd' }
>;

const refreshBrokerToken = Effect.fn('meshcord.refreshBrokerToken')(function* (host: string) {
  const identity = yield* Effect.promise(readMeshcoreIdentityAsync);
  if (!identity?.private_key || !identity.public_key) return;
  const { token, expiresAt } = yield* Effect.promise(() =>
    generateLetsMeshAuthToken(identity, host),
  );
  yield* Effect.promise(() => window.electronAPI.mqtt.updateMeshcoreToken(token, expiresAt));
});

/** One subscription for the window, including when the radio or the visible tool changes. */
const brokerSession = Effect.gen(function* () {
  const subscribe = window.electronAPI.mqtt.onRequestTokenRefresh;
  yield* Effect.acquireRelease(
    Effect.sync(() =>
      subscribe((host) => {
        Effect.runFork(refreshBrokerToken(host).pipe(Effect.catchCause(Effect.logWarning)));
      }),
    ),
    (unsubscribe) => Effect.sync(unsubscribe),
  );
  if (shouldAutoLaunchMeshcoreMqttAtStartup())
    yield* Effect.promise(() => tryAutoLaunchMqtt('meshcore')).pipe(
      Effect.catchCause(Effect.logWarning),
    );
  yield* Effect.never;
}).pipe(Effect.scoped);

export function DesktopSession({ session }: { session: MeshcordSession }) {
  const { t } = useTranslation();
  const { addToast } = useToast();
  const [pending, setPending] = useState<{
    url: string;
    link: RadioLink;
    identity: string | null;
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const openMacro = useEffectEvent((plan: RoomMacroPlan) => {
    if (plan.protocol !== 'meshcore' || plan.identityId !== session.identity) return false;
    if (plan.kind === 'meshcore-room') session.openRoom(plan.roomNodeId);
    else session.openChannel(plan.channelIndex);
    return true;
  });
  const receiveLink = useEffectEvent((url: string) => {
    const link = classifyMeshClientDeepLink(url);
    if (link.kind === 'meshcoreChannelAdd' || link.kind === 'meshcoreContactAdd')
      setPending({ url, link, identity: session.identity });
  });
  useChatMacroShortcuts();
  useEffect(() => {
    localStorage.setItem(MESH_PROTOCOL_STORAGE_KEY, 'meshcore');
    const abort = new AbortController();
    void Effect.runPromiseExit(brokerSession, { signal: abort.signal });
    const unsubLink = window.electronAPI.deepLink.onOpenUrl((url) => {
      receiveLink(url);
    });
    const unsubMacro = registerRoomMacroNavigator((plan) => openMacro(plan));
    return () => {
      abort.abort();
      unsubLink();
      unsubMacro();
    };
  }, []);
  if (pending?.identity !== session.identity) return null;
  const { url, link } = pending;
  const channel = link.kind === 'meshcoreChannelAdd';
  const submit = async () => {
    setBusy(true);
    try {
      if (link.kind === 'meshcoreContactAdd') {
        const result = await session.runtime.importContactFromQr(url);
        addToast(
          t(
            result.ok ? 'qrIngest.meshcoreContactImported' : 'qrIngest.meshcoreContactImportFailed',
          ),
          result.ok ? 'success' : 'error',
        );
        if (result.ok) setPending(null);
      } else {
        const outcome = await offerMeshcoreChannelQr(link);
        if (outcome === 'alreadyPending' || outcome === 'rejected')
          addToast(
            t(
              outcome === 'alreadyPending'
                ? 'qrIngest.meshcoreChannelAlreadyPending'
                : 'qrIngest.meshcoreChannelImportFailed',
            ),
            'error',
          );
        else {
          setPending(null);
          session.navigate('Radio');
        }
      }
    } catch {
      // catch-no-log-ok Report the failed import in the window. Channel links contain private keys.
      addToast(
        t(
          channel ? 'qrIngest.meshcoreChannelImportFailed' : 'qrIngest.meshcoreContactImportFailed',
        ),
        'error',
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <ConfirmModal
      title={t(
        channel
          ? 'qrIngest.confirmMeshcoreChannelImportTitle'
          : 'qrIngest.confirmMeshcoreContactImportTitle',
      )}
      message={t(
        channel
          ? 'qrIngest.confirmMeshcoreChannelImportBody'
          : 'qrIngest.confirmMeshcoreContactImportBody',
        { name: link.name },
      )}
      confirmLabel={t(
        channel
          ? 'qrIngest.confirmMeshcoreChannelImportAction'
          : 'qrIngest.confirmMeshcoreContactImportAction',
      )}
      confirmDisabled={busy}
      onConfirm={() => {
        void submit();
      }}
      onCancel={() => {
        if (!busy) setPending(null);
      }}
    />
  );
}
