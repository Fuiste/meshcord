import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { MeshcoreWaitingMessagesHeaderIndicator } from '../components/MeshcoreWaitingMessagesHeaderIndicator';
import { StatusBar } from '../components/shell/StatusBar';
import UpdateStatusIndicator from '../components/UpdateStatusIndicator';
import { useMessageCount } from '../hooks/useMessageCount';
import type { UpdateState } from '../lib/desktopViewTypes';
import { createOnlineRecoveryScheduler } from '../lib/onlineRecoveryDebounce';
import { runUpdateAction } from '../lib/runUpdateAction';
import { createUpdateMenuNotifyController } from '../lib/updateMenuNotifyController';
import type { MeshcordSession } from './session';

function UpdateControl() {
  const { t } = useTranslation();
  const [state, setState] = useState<UpdateState>({ phase: 'idle' });
  const notify = useMemo(
    () =>
      createUpdateMenuNotifyController(t, (title, body) =>
        window.electronAPI.notify.show(title, body),
      ),
    [t],
  );
  const api = window.electronAPI.update;
  useEffect(() => {
    const unsubscribe = [
      api.onChecking((payload) => {
        notify.onChecking(payload);
        setState({ phase: 'idle' });
      }),
      api.onAvailable((info) => {
        setState({ ...info, phase: 'available' });
        notify.flushSettled('available', { version: info.version });
      }),
      api.onNotAvailable(() => {
        setState((s) => ({ ...s, phase: 'up-to-date' }));
        notify.flushSettled('upToDate');
      }),
      api.onProgress((info) => {
        setState((s) => ({ ...s, phase: 'downloading', percent: info.percent }));
      }),
      api.onDownloaded(() => {
        setState((s) => ({ ...s, phase: 'ready' }));
      }),
      api.onError((info) => {
        setState((s) => ({ ...s, phase: 'error', errorMessage: info.message }));
        notify.flushSettled('error', { message: info.message });
      }),
      api.onOffline(() => {
        setState((s) => ({
          ...s,
          phase: s.phase === 'ready' ? 'ready' : 'offline',
          errorMessage: undefined,
        }));
      }),
    ];
    const check = () => {
      if (navigator.onLine) runUpdateAction(() => api.check(), setState, 'check for updates');
    };
    const scheduler = createOnlineRecoveryScheduler(check);
    const online = () => {
      scheduler.onOnline();
    };
    const timer = window.setTimeout(check, 5000);
    window.addEventListener('online', online);
    return () => {
      unsubscribe.forEach((off) => {
        off();
      });
      window.clearTimeout(timer);
      window.removeEventListener('online', online);
      scheduler.dispose();
    };
  }, [api, notify]);
  return (
    <UpdateStatusIndicator
      updateState={state}
      onCheck={() => {
        runUpdateAction(() => api.check(), setState, 'check for updates');
      }}
      onDownload={() => {
        runUpdateAction(() => api.download(), setState, 'download update');
      }}
      onInstall={() => {
        runUpdateAction(() => api.install(), setState, 'install update');
      }}
      onViewRelease={() => {
        runUpdateAction(() => api.openReleases(state.releaseUrl), setState, 'open release');
      }}
    />
  );
}
export function WorkspaceStatus({ session }: { session: MeshcordSession }) {
  const { runtime, nodes, identity } = session;
  const { t } = useTranslation();
  const count = useMessageCount(identity);
  return (
    <StatusBar
      liveStatus={runtime.state.status}
      stats={t('app.footerStats', {
        nodeCount: nodes.size,
        nodeLabel: t('tabs.contacts'),
        messageCount: count,
      })}
      update={<UpdateControl />}
    >
      <MeshcoreWaitingMessagesHeaderIndicator
        waitingMessagesCount={runtime.waitingMessagesCount}
        waitingMessagesSyncActive={runtime.waitingMessagesSyncActive}
        waitingMessagesSyncProgress={runtime.waitingMessagesSyncProgress}
        waitingMessagesSilentDrainActive={runtime.waitingMessagesSilentDrainActive}
        waitingMessagesDrainDeferred={runtime.waitingMessagesDrainDeferred}
        connectionType={runtime.state.connectionType}
        onSync={() => {
          void runtime.syncRadioChats();
        }}
      />
    </StatusBar>
  );
}
