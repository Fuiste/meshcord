import { boardId, wireKind } from '../../shared/cc1BoardWire';
import type { BoardRequestCommand } from '../../shared/stationBoards';

const count = (v: unknown): v is number =>
  typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const id = (v: unknown): v is string => typeof v === 'string' && v.length > 0 && v.length <= 100;
const validDate = (v: unknown): v is string =>
  typeof v === 'string' && v.length <= 48 && Number.isFinite(Date.parse(v.replace(' ', 'T')));

export function boardReceipt(command: BoardRequestCommand, wire: unknown[]) {
  if (command.kind === 'board.fetch') {
    const operation = command.entry ? 'read' : 'list';
    const [tag, next, records] = wire;
    if (
      tag !== operation ||
      !(next === null || (count(next) && next > command.offset)) ||
      !Array.isArray(records)
    )
      throw new Error('invalid board page');
    const rows = records.map((row: unknown) => {
      if (!Array.isArray(row)) throw new Error('invalid board row');
      const fields: unknown[] = row;
      if (command.entry) {
        const [author, at, body] = fields;
        if (typeof author !== 'string' || !validDate(at) || typeof body !== 'string')
          throw new Error('invalid board post');
        return { author, at, body };
      }
      const [key, subject, replies, at] = fields;
      if (!id(key) || typeof subject !== 'string' || !count(replies) || !validDate(at))
        throw new Error('invalid board index entry');
      return { entry: boardId(command.section, key), subject, replies, at };
    });
    return { kind: 'page' as const, offset: command.offset, next, rows };
  }
  const [tag, section, key, author, at, replies] = wire;
  const kind = command.kind === 'board.reply' ? 'discussion' : command.section;
  if (
    tag !== 'saved' ||
    section !== wireKind(kind) ||
    !id(key) ||
    typeof author !== 'string' ||
    !count(replies) ||
    !validDate(at)
  )
    throw new Error('invalid board storage receipt');
  const entry = boardId(kind, key);
  if (command.kind === 'board.reply' && command.entry !== entry)
    throw new Error('receipt refers to a different thread');
  return {
    kind: 'saved' as const,
    entry,
    author,
    at,
    replies,
    body: command.body,
    ...(command.kind === 'board.create' ? { subject: command.subject } : {}),
  };
}
