import { act, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';

import { draftsStorageKey, loadDraftsInitial } from '../lib/chatPanelProtocolStorage';
import { useChatDraftInput } from './useChatDraftInput';

describe('chat draft persistence', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  it('keeps preview channel and DM drafts across initial mount, view changes and remount', () => {
    const saved = { 'ch:0': 'preview channel note', 'dm:66': 'preview direct note' };
    localStorage.setItem(draftsStorageKey('meshcore'), JSON.stringify(saved));
    const { result, rerender, unmount } = renderHook(
      ({ view }) => useChatDraftInput('meshcore', view),
      { initialProps: { view: 'ch:0' }, wrapper: StrictMode },
    );
    expect(result.current[0]).toBe(saved['ch:0']);
    rerender({ view: 'dm:66' });
    expect(result.current[0]).toBe(saved['dm:66']);
    unmount();
    expect(loadDraftsInitial('meshcore')).toEqual(saved);
    const reopened = renderHook(() => useChatDraftInput('meshcore', 'ch:0'));
    expect(reopened.result.current[0]).toBe(saved['ch:0']);
  });

  it('persists an active edit immediately and clears only the manually emptied view', () => {
    localStorage.setItem(draftsStorageKey('meshcore'), JSON.stringify({ 'ch:1': 'keep' }));
    const { result } = renderHook(() => useChatDraftInput('meshcore', 'ch:0'));
    act(() => {
      result.current[1]('before window close');
    });
    expect(loadDraftsInitial('meshcore')).toEqual({
      'ch:0': 'before window close',
      'ch:1': 'keep',
    });
    act(() => {
      result.current[1]('');
    });
    expect(loadDraftsInitial('meshcore')).toEqual({ 'ch:1': 'keep' });
  });
});
