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
    <div className="border-ink-800 mb-2 shrink-0 border-b pb-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <h2 className="text-ink-100 me-auto flex min-w-0 items-center gap-2 text-base font-semibold">
          <Icon size={18} aria-hidden className="text-muted shrink-0" />
          <span className="min-w-0 break-words">{title}</span>
        </h2>
        {actions}
        <button
          type="button"
          onClick={onSearch}
          aria-pressed={searchOpen}
          aria-label={t('chatPanel.searchMessages')}
          title={t('chatPanel.searchMessages')}
          className="text-muted hover:bg-sidebar-active-bg hover:text-ink-100 rounded-md p-1.5"
        >
          <Search size={16} aria-hidden />
        </button>
        <button
          type="button"
          ref={toolsButton}
          aria-controls={toolsId}
          aria-expanded={toolsOpen}
          onClick={() => {
            setToolsOpen((open) => !open);
          }}
          className="text-ink-200 border-ink-800 hover:bg-sidebar-active-bg flex items-center gap-1.5 rounded-md border px-2 py-1 text-xs font-medium"
        >
          <SlidersHorizontal size={14} aria-hidden />
          {t('chatPanel.toolbarLabel')}
          <ChevronDown size={12} aria-hidden />
        </button>
      </div>
      <div id={toolsId} ref={toolsPanel} className={toolsOpen ? 'mt-2' : undefined}>
        {toolsOpen && tools}
      </div>
    </div>
  );
}
