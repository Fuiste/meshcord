import { Effect } from 'effect';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { ConfirmModal } from '@/renderer/components/ConfirmModal';
import { mergeUnassociatedReadMarks } from '@/renderer/lib/meshcordReadMarks';
import { applyWorkspaceAppearance } from '@/renderer/meshcord/useMeshcordStartup';

import { importCascadiaProfile } from './importCascadiaProfile';

interface Props {
  chooseRadio: () => void;
  openOffline: () => void;
  onImported: () => Promise<void>;
}

export function MeshcordOnboarding({ chooseRadio, openOffline, onImported }: Props) {
  const { t } = useTranslation();
  const [message, setMessage] = useState<string | null>(null);
  const [imported, setImported] = useState(false);
  const [busy, setBusy] = useState(false);
  const running = useRef(false);

  const run = (action: Effect.Effect<void>) => {
    if (running.current) return;
    running.current = true;
    setBusy(true);
    void Effect.runPromise(action).finally(() => {
      running.current = false;
      setBusy(false);
    });
  };

  const importProfile = () => {
    run(
      Effect.gen(function* () {
        setMessage(t('meshcord.importing'));
        const result = yield* importCascadiaProfile(
          () => window.meshcord.profile.importCascadia(),
          window.localStorage,
          mergeUnassociatedReadMarks,
        ).pipe(
          Effect.catch((error) =>
            Effect.sync(() => {
              setMessage(
                t(
                  error.stage === 'preferences'
                    ? 'meshcord.importStorageFailed'
                    : 'meshcord.importFailed',
                ),
              );
              return null;
            }),
          ),
        );
        if (!result) return;
        if (result.cancelled) {
          setMessage(null);
          return;
        }
        setImported(true);
        const summary = t('meshcord.importDone', {
          messages: result.messages,
          contacts: result.contacts,
        });
        setMessage(summary);
        yield* Effect.tryPromise(async () => {
          applyWorkspaceAppearance();
          await onImported();
        }).pipe(
          Effect.catch(() =>
            Effect.sync(() => {
              setMessage(summary + ' ' + t('meshcord.reopenHint'));
            }),
          ),
        );
      }),
    );
  };

  const reopen = () => {
    run(
      Effect.tryPromise(() => window.electronAPI.restartApp()).pipe(
        Effect.catch(() =>
          Effect.sync(() => {
            setMessage(t('meshcord.reopenHint'));
          }),
        ),
      ),
    );
  };

  return (
    <ConfirmModal
      title={t('meshcord.welcome')}
      message={message ?? t('meshcord.setupBody')}
      confirmLabel={t('meshcord.chooseRadio')}
      cancelLabel={t('meshcord.openOffline')}
      altActionLabel={t(imported ? 'meshcord.reopen' : 'meshcord.importProfile')}
      onAltAction={imported ? reopen : importProfile}
      confirmDisabled={busy}
      onConfirm={() => {
        if (!running.current) chooseRadio();
      }}
      onCancel={() => {
        if (!running.current) openOffline();
      }}
    />
  );
}
