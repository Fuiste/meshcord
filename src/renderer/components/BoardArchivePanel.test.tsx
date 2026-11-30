import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createCc1BoardClient } from '../lib/cascadiaBoard';
import {
  boardDirectoryKey,
  boardStorageScope,
  DEFAULT_BOARD_HOST,
  loadBoardHosts,
  saveBoardHost,
} from '../lib/cascadiaBoardHosts';
import { sendBoardDm } from '../lib/cascadiaBoardTransport';
import { boardCacheKey } from '../lib/meshcordBoardArchive';
import { rememberMeshcordRadioScope } from '../lib/meshcordRadioScope';
import { meshcoreProtocol } from '../lib/protocols/MeshCoreProtocol';
import { useIdentityStore } from '../stores/identityStore';
import { BoardArchivePanel } from './BoardArchivePanel';

const slot = 'offline-meshcore';
const first = 'meshcore:pk:' + '11'.repeat(32);
const second = 'meshcore:pk:' + '22'.repeat(32);
const host = DEFAULT_BOARD_HOST;
const rid = 'abcde0123456';
const command = '["new","b","meeting","wednesday"]';
function connect(signature: string) {
  useIdentityStore.setState({
    identities: {
      [slot]: {
        id: slot,
        protocol: meshcoreProtocol,
        signature,
        transports: [],
        createdAt: 0,
        lastSeenAt: 0,
      },
    },
  });
  rememberMeshcordRadioScope(slot, signature);
}
describe('board archives', () => {
  beforeEach(() => {
    localStorage.clear();
    useIdentityStore.setState({ identities: {} });
  });
  afterEach(() => {
    useIdentityStore.setState({ identities: {} });
  });
  it('keeps ambiguous imported receipts read-only until their owner is explicitly associated', async () => {
    localStorage.setItem(boardDirectoryKey(slot), JSON.stringify([host]));
    localStorage.setItem(boardCacheKey(slot, host) + ':writes', JSON.stringify({ [rid]: command }));
    connect(first);
    expect(loadBoardHosts(slot)).toEqual([]);
    const onAssociated = vi.fn();
    const user = userEvent.setup();
    render(
      <BoardArchivePanel
        slot={slot}
        scope={boardStorageScope(slot)}
        radioLabel="alder"
        online
        onAssociated={onAssociated}
      />,
    );
    await user.click(screen.getByText('saved board archives'));
    expect(screen.getByText('1 unconfirmed board write')).toBeVisible();
    expect(localStorage.getItem(boardCacheKey(first, host) + ':writes')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'associate archive with this radio' }));
    expect(onAssociated).toHaveBeenCalledOnce();
    expect(loadBoardHosts(slot)).toEqual([host]);
    expect(localStorage.getItem(boardCacheKey(first, host) + ':writes')).toBe(
      JSON.stringify({ [rid]: command }),
    );

    const send = vi.fn<(text: string) => Promise<void>>().mockResolvedValue(undefined);
    const client = createCc1BoardClient({
      identityId: boardStorageScope(slot),
      host,
      sendDm: send,
    });
    const posted = client.create('bulletin', 'meeting', 'wednesday');
    expect(send).toHaveBeenCalledWith('!cc1 ' + rid + ' ' + command);
    client.accept(
      'cc1 ' +
        rid +
        ' 1/1 ' +
        Buffer.from(JSON.stringify(['saved', 'b', '14', 'alder', '2026-11-30', 0])).toString(
          'base64url',
        ),
    );
    await posted;
    expect(localStorage.getItem(boardCacheKey(first, host) + ':writes')).toBeNull();
  });
  it('preserves offline history after restart and blocks a stale radio handoff after slot reuse', async () => {
    connect(first);
    saveBoardHost(slot, host);
    useIdentityStore.setState({ identities: {} });
    expect(boardStorageScope(slot)).toBe(first);
    expect(loadBoardHosts(slot)).toEqual([host]);
    connect(second);
    expect(loadBoardHosts(slot)).toEqual([]);
    await expect(sendBoardDm(slot, '!cc1', host, first)).rejects.toThrow();
    useIdentityStore.setState({ identities: {} });
    expect(loadBoardHosts(slot)).toEqual([]);
    connect(first);
    expect(loadBoardHosts(slot)).toEqual([host]);
  });
});
