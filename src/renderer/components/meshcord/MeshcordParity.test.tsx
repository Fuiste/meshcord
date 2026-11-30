import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

import { computeTabMappings } from '@/renderer/lib/appTabMappings';
import i18n from '@/renderer/lib/i18n';
import { computeNavSections } from '@/renderer/lib/navSections';
import { MESHCORE_CAPABILITIES } from '@/renderer/lib/radio/BaseRadioProvider';
import { TAB_SLOT_IDS } from '@/renderer/lib/tabSlotIds';

import { PanelLauncher } from '../shell/PanelLauncher';

// Recorded from Fuiste/mesh-client 90939173 (the Cascadia fork of v6.11.0).
// Keep the expected routes independent of the registries the production shell reads.
const cascadiaRoutes = {
  chat: [
    ['Chat', 'Chat'],
    ['Friends', 'Friends'],
    ['Rooms', 'Rooms'],
  ],
  boards: [['Boards', 'Boards']],
  network: [
    ['Nodes', 'Contacts'],
    ['TeamContacts', 'Contact Cards'],
    ['TeamRoster', 'Team Roster'],
    ['Modules', 'Repeaters'],
    ['RoomServers', 'Room servers'],
    ['TAK', 'TAK'],
    ['ScheduledBroadcasts', 'Broadcasts'],
  ],
  map: [['Map', 'Map']],
  monitor: [
    ['Diagnostics', 'Diagnostics'],
    ['Stats', 'Stats'],
    ['Sniffer', 'Sniffer'],
    ['RF', 'RF'],
    ['Graph', 'Graph'],
  ],
  device: [
    ['Connection', 'Connection'],
    ['Radio', 'Radio'],
    ['Telemetry', 'Telemetry'],
    ['Admin', 'Administration'],
    ['Security', 'Security'],
  ],
  incident: [['Incident', 'Incident']],
  app: [['App', 'App']],
} as const;

describe('cascadia meshcore parity', () => {
  it('exposes all 24 baseline destinations through the same mapping and launcher used by the desktop', () => {
    const mappings = computeTabMappings(i18n.getFixedT('en'), 'meshcore', MESHCORE_CAPABILITIES);
    const sections = computeNavSections(mappings, MESHCORE_CAPABILITIES);
    expect(
      Object.fromEntries(
        sections.map((section) => [section.id, section.tabs.map((tab) => [tab.slot, tab.label])]),
      ),
    ).toEqual(cascadiaRoutes);

    const opened = vi.fn();
    render(
      <PanelLauncher
        sections={sections}
        badgeCounts={{}}
        pins={[]}
        platform="win32"
        onOpenTab={opened}
        onTogglePin={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    for (const routes of Object.values(cascadiaRoutes)) {
      for (const [slot, label] of routes) {
        fireEvent.click(screen.getByRole('button', { name: label }));
        const [tabIndex] = opened.mock.lastCall as [number];
        expect(TAB_SLOT_IDS[mappings.tabIndexToPanelIndex[tabIndex]]).toBe(slot);
      }
    }
  });

  it('preserves the capability gates for actions nested in baseline panels', () => {
    const actions = [
      'hasHopCount',
      'hasMqttConnectionPanel',
      'hasEnvironmentTelemetry',
      'hasRfStats',
      'hasTraceRoute',
      'hasPerHopSnr',
      'hasBatteryTelemetry',
      'hasRepeaterStatus',
      'hasOnDemandNodeStatus',
      'hasUserManagedContactGroups',
      'hasCompanionContactManagementConfig',
      'hasCompanionTelemetryPrivacyConfig',
      'hasCompanionCli',
      'hasSecurityPanel',
      'hasTakPanel',
      'hasTakTrackerChannels',
      'hasContactImportExport',
      'hasCryptoOperations',
      'hasRawPacketLog',
      'hasRoomServersPanel',
      'hasJsonRadioConfigImport',
      'hasFirmwareUpdateCheck',
      'hasDiagnosticsPanel',
      'hasDeviceFirmwareFlash',
      'hasGattBleScanning',
    ] as const;
    for (const capability of actions)
      expect(MESHCORE_CAPABILITIES[capability], capability).toBe(true);
  });
});
