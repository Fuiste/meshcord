import { type SetStateAction, useCallback, useLayoutEffect, useState } from 'react';

import { clearDraft, loadDraftsInitial, saveDraft } from '../lib/chatPanelProtocolStorage';
import type { MeshProtocol } from '../lib/types';

function readDraft(protocol: MeshProtocol, viewKey: string) {
  return { protocol, viewKey, text: loadDraftsInitial(protocol)[viewKey] ?? '', edited: false };
}

/** Restore the addressed conversation before rendering. Persist only edits, including a send or
 * explicit clear. A transient empty composer during startup must never erase a stored draft. */
export function useChatDraftInput(protocol: MeshProtocol, viewKey: string) {
  const [draft, setDraft] = useState(() => readDraft(protocol, viewKey));
  if (draft.protocol !== protocol || draft.viewKey !== viewKey) {
    setDraft(readDraft(protocol, viewKey));
  }

  const setInput = useCallback((change: SetStateAction<string>) => {
    setDraft((current) => {
      const text = typeof change === 'function' ? change(current.text) : change;
      return text === current.text ? current : { ...current, text, edited: true };
    });
  }, []);

  useLayoutEffect(() => {
    if (!draft.edited) return;
    if (draft.text.trim()) saveDraft(draft.protocol, draft.viewKey, draft.text);
    else clearDraft(draft.protocol, draft.viewKey);
  }, [draft]);

  return [draft.text, setInput] as const;
}
