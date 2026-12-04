import { Ellipsis } from 'lucide-react-motion';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { RadioChatSyncButton } from '../chat/RadioChatSyncButton';
import LanguageSelector from '../LanguageSelector';
import { MeshcoreFloodAdvertHeaderButton } from '../MeshcoreFloodAdvertHeaderButton';
import { QuitButton } from '../shell/QuitButton';
import { IconButton } from '../ui/Button';

interface Props {
  disabled: boolean;
  onSync: () => Promise<void>;
  onSend: () => Promise<void>;
  onSendZeroHop: () => Promise<void>;
}

export function MeshcordWorkspaceActions({ disabled, onSync, onSend, onSendZeroHop }: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const panelId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const ownedEvent = useRef<Event | null>(null);
  const label = t('meshcord.workspaceActions');

  useEffect(() => {
    if (!open) return;
    // React capture also sees events inside the portaled advert and language pickers.
    const closeOutside = (event: Event) => {
      if (event !== ownedEvent.current) setOpen(false);
    };
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('focusin', closeOutside);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('focusin', closeOutside);
    };
  }, [open]);

  return (
    <div
      role="presentation"
      className="relative"
      onPointerDownCapture={(event) => {
        ownedEvent.current = event.nativeEvent;
      }}
      onFocusCapture={(event) => {
        ownedEvent.current = event.nativeEvent;
      }}
      onKeyDown={(event) => {
        if (!open || event.key !== 'Escape' || event.defaultPrevented) return;
        if (event.target instanceof Element && event.target.closest('[role="alertdialog"]')) return;
        event.stopPropagation();
        setOpen(false);
        trigger.current?.focus();
      }}
    >
      <IconButton
        ref={trigger}
        data-workspace-actions=""
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-controls={panelId}
        active={open && 'brand'}
        icon={<Ellipsis size={18} aria-hidden />}
        onClick={() => {
          setOpen((shown) => !shown);
        }}
      />
      <div
        id={panelId}
        data-workspace-actions-panel=""
        hidden={!open}
        role="group"
        aria-label={label}
        className="border-ink-700 bg-deep-black shadow-level-3 absolute end-0 top-full z-40 mt-1 min-w-52 rounded-lg border p-1.5"
      >
        <RadioChatSyncButton onSync={onSync} disabled={disabled} feedback="toast" showLabel />
        <MeshcoreFloodAdvertHeaderButton
          disabled={disabled}
          onSend={onSend}
          onSendZeroHop={onSendZeroHop}
          showLabel
        />
        <div className="border-ink-800 my-1 border-t" />
        <LanguageSelector showLabel />
        <QuitButton showLabel />
      </div>
    </div>
  );
}
