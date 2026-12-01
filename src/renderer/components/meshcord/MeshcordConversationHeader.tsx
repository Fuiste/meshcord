import {
  AtSign,
  ChevronDown,
  CloudSun,
  Hash,
  MessagesSquare,
  Search,
  SlidersHorizontal,
  Star,
} from 'lucide-react-motion';
import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { IconButton } from '../ui/Button';

interface Props {
  title: string;
  kind: 'channel' | 'dm' | 'starred' | 'weather' | 'empty';
  searchOpen: boolean;
  onSearch: () => void;
  actions: ReactNode;
  tools: ReactNode;
}

const icons = {
  channel: Hash,
  dm: AtSign,
  starred: Star,
  weather: CloudSun,
  empty: MessagesSquare,
};

/** A single conversation's heading and an in-flow disclosure for its radio and timeline controls. */
export function MeshcordConversationHeader({
  title,
  kind,
  searchOpen,
  onSearch,
  actions,
  tools,
}: Props) {
  const { t } = useTranslation();
  const [toolsOpen, setToolsOpen] = useState(false);
  const toolsId = useId();
  const toolsButton = useRef<HTMLButtonElement>(null);
  const toolsPanel = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!toolsOpen) return;
    const panel = toolsPanel.current;
    const dismiss = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.stopPropagation();
      setToolsOpen(false);
      toolsButton.current?.focus();
    };
    panel?.addEventListener('keydown', dismiss);
    return () => panel?.removeEventListener('keydown', dismiss);
  }, [toolsOpen]);
  const Icon = icons[kind];
  return (
    <div className="border-ink-800 @container shrink-0 border-b px-3 py-2 sm:px-5">
      <div className="flex min-h-9 min-w-0 items-center gap-2">
        <h2 className="text-ink-100 flex min-w-0 flex-1 items-center gap-2 text-base font-semibold">
          <Icon size={20} aria-hidden className="text-muted shrink-0" />
          <span className="truncate" title={title}>
            {title}
          </span>
        </h2>
        <div className="flex shrink-0 items-center gap-0.5">{actions}</div>
        <IconButton
          size="sm"
          active={searchOpen && 'brand'}
          onClick={onSearch}
          aria-pressed={searchOpen}
          aria-label={t('chatPanel.searchMessages')}
          title={t('chatPanel.searchMessages')}
          icon={<Search size={16} aria-hidden />}
        />
        <button
          type="button"
          ref={toolsButton}
          aria-controls={toolsId}
          aria-expanded={toolsOpen}
          aria-label={t('chatPanel.toolbarLabel')}
          title={t('chatPanel.toolbarLabel')}
          onClick={() => {
            setToolsOpen((open) => !open);
          }}
          className="text-muted hover:bg-sidebar-active-bg hover:text-ink-100 aria-expanded:bg-sidebar-active-bg aria-expanded:text-bright-green flex min-h-8 shrink-0 items-center gap-1.5 rounded-md px-2 text-xs font-medium"
        >
          <SlidersHorizontal size={14} aria-hidden />
          <span className="hidden @lg:inline">{t('chatPanel.toolbarLabel')}</span>
          <ChevronDown size={12} aria-hidden className={toolsOpen ? 'rotate-180' : undefined} />
        </button>
      </div>
      <div id={toolsId} ref={toolsPanel} className={toolsOpen ? 'mt-2' : undefined}>
        {toolsOpen && tools}
      </div>
    </div>
  );
}
