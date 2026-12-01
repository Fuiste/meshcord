import { useEffect, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

import GlobalScanQrControl from '../components/GlobalScanQrControl';
import { PanelLauncher } from '../components/shell/PanelLauncher';
import type { LauncherConversationItem, LauncherSettingItem } from '../lib/launcherDestinations';
import type { NavSection } from '../lib/navSections';
import { MESHCORE_CAPABILITIES } from '../lib/radio/BaseRadioProvider';
import { buildSettingSearchItems, type SettingSearchEntry } from '../lib/settingsSearch';
import { loadSettingSearchEntries } from '../lib/settingsSearchEntriesLoader';
import type { TabSlotId } from '../lib/tabSlotIds';
import type { MeshcordSession } from './session';
import type { useSidebarInbox } from './useSidebarInbox';

interface Props {
  session: MeshcordSession;
  inbox: ReturnType<typeof useSidebarInbox>;
  sections: NavSection[];
  pins: TabSlotId[];
  compact: boolean;
  onPin: (slot: TabSlotId) => void;
  onTab: (index: number) => void;
  onBoard: (key: string) => void;
  onSetting: (item: LauncherSettingItem) => void;
  onClose: () => void;
}
export default function WorkspaceLauncher({
  session,
  inbox,
  sections,
  pins,
  compact,
  onPin,
  onTab,
  onBoard,
  onSetting,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const [entries, setEntries] = useState<readonly SettingSearchEntry[]>([]);
  useEffect(() => {
    let active = true;
    void loadSettingSearchEntries()
      .then((rows) => {
        if (active) setEntries(rows);
      })
      .catch(console.error);
    return () => {
      active = false;
    };
  }, []);
  const settings = useMemo(
    () =>
      buildSettingSearchItems(
        entries,
        {
          capabilities: MESHCORE_CAPABILITIES,
          visibleSlots: new Set(sections.flatMap((section) => section.tabs.map((tab) => tab.slot))),
        },
        t,
      ),
    [entries, sections, t],
  );
  const channels = inbox.channels.map((row) => ({ ...row, search: row.name.toLowerCase() }));
  const contacts = useMemo(
    () =>
      [...session.nodes.values()].map((node) => ({
        id: String(node.node_id),
        name: node.long_name || node.short_name || String(node.node_id),
        detail: node.short_name,
        search: [node.long_name, node.short_name, node.node_id, node.public_key_hex]
          .join(' ')
          .toLowerCase(),
      })),
    [session.nodes],
  );
  const conversations: LauncherConversationItem[] = [
    ...inbox.dms.map((row) => ({
      kind: 'dm' as const,
      id: row.id,
      name: row.label,
      detail: t('chatPanel.dmSwitcher.listLabel'),
      search: row.label.toLowerCase(),
    })),
    ...inbox.rooms.map((row) => ({
      kind: 'room' as const,
      id: row.id,
      name: row.label,
      detail: t('tabs.rooms'),
      search: row.label.toLowerCase(),
    })),
    ...inbox.boards.map((row) => ({
      kind: 'board' as const,
      id: row.publicKey,
      name: row.name,
      detail: t('tabs.boards'),
      search: (row.name + ' ' + row.publicKey).toLowerCase(),
    })),
  ];
  return (
    <PanelLauncher
      sections={sections}
      badgeCounts={inbox.badges}
      pins={pins}
      platform={window.electronAPI.getPlatform()}
      onTogglePin={onPin}
      onOpenTab={onTab}
      onClose={onClose}
      variant={compact ? 'sheet' : 'dialog'}
      channels={channels}
      contacts={contacts}
      conversations={conversations}
      settings={settings}
      onOpenSetting={onSetting}
      onOpenChannel={session.openChannel}
      onOpenContact={(id) => {
        session.navigate('Nodes');
        session.openNode(Number(id));
      }}
      onOpenConversation={(item) => {
        if (item.kind === 'board') onBoard(item.id);
        else if (item.kind === 'dm') session.openDm(item.id);
        else session.openRoom(item.id);
      }}
      scanControl={
        <GlobalScanQrControl
          importMeshcoreContactFromQr={session.runtime.importContactFromQr}
          onHandled={onClose}
        />
      }
    />
  );
}
