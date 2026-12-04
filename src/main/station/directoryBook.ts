import type { StatementSync } from 'node:sqlite';

import type { DirectoryCommand, Friends, Member, Members } from '../../shared/stationDirectory';
import { finishCommand, reserveCommand } from './storeControl';
import { StationStoreError } from './storeTypes';

export const directorySchema = `
 CREATE TABLE friend(radio_id TEXT NOT NULL,peer_key TEXT NOT NULL,PRIMARY KEY(radio_id,peer_key),
   FOREIGN KEY(radio_id,peer_key) REFERENCES contact(radio_id,public_key)) STRICT;
 CREATE TABLE team_member(unit_id INTEGER PRIMARY KEY,callsign TEXT NOT NULL,role TEXT NOT NULL,is_self INTEGER NOT NULL,revision INTEGER NOT NULL) STRICT;
 CREATE UNIQUE INDEX team_self ON team_member(is_self) WHERE is_self=1;
 CREATE TABLE team_link(radio_id TEXT NOT NULL,peer_key TEXT NOT NULL,unit_id INTEGER NOT NULL REFERENCES team_member ON DELETE CASCADE,
   on_roster INTEGER NOT NULL,PRIMARY KEY(radio_id,peer_key),FOREIGN KEY(radio_id,peer_key) REFERENCES contact(radio_id,public_key)) STRICT;
 CREATE INDEX team_unit_links ON team_link(unit_id,radio_id,peer_key);
 PRAGMA user_version=15;`;
type Sql = (s: string) => StatementSync;
interface Deps {
  sql: Sql;
  transaction: <A>(work: () => A) => A;
  change: (radio: string | null, id: string) => void;
}
export function directoryBook({ sql, transaction, change }: Deps) {
  function friends(radio_id: string, after = ''): Friends {
    const rows =
      sql(`SELECT f.peer_key,c.name,c.active,d.conversation_id,coalesce(d.inbound_total-d.read_total,0) unread_count
      FROM friend f JOIN contact c ON c.radio_id=f.radio_id AND c.public_key=f.peer_key
      LEFT JOIN conversation d ON d.radio_id=f.radio_id AND d.peer_key=f.peer_key
      WHERE f.radio_id=? AND f.peer_key>? ORDER BY f.peer_key LIMIT 101`).all(radio_id, after);
    return {
      friends: rows.slice(0, 100).map((row) => ({
        radio_id,
        peer_key: String(row.peer_key),
        name: String(row.name),
        active: row.active === 1,
        conversation_id: typeof row.conversation_id === 'string' ? row.conversation_id : null,
        unread_count: Number(row.unread_count),
      })),
      next: rows.length > 100 ? String(rows[99].peer_key) : null,
    };
  }
  function teamMembers(roster: boolean, after = 0): Members {
    const filter = roster
      ? ' AND EXISTS(SELECT 1 FROM team_link l WHERE l.unit_id=m.unit_id AND l.on_roster=1)'
      : '';
    const rows = sql(
      'SELECT * FROM team_member m WHERE unit_id>?' + filter + ' ORDER BY unit_id LIMIT 101',
    ).all(after);
    const members = rows.slice(0, 100).map((row) => ({
      unit_id: Number(row.unit_id),
      callsign: String(row.callsign),
      role: String(row.role),
      is_self: row.is_self === 1,
      revision: Number(row.revision),
      links: [] as Member['links'][number][],
    }));
    if (members.length) {
      const byUnit = new Map(members.map((member) => [member.unit_id, member]));
      const links =
        sql(`SELECT l.*,c.name,c.active FROM team_link l JOIN contact c ON c.radio_id=l.radio_id AND c.public_key=l.peer_key
        WHERE l.unit_id IN (SELECT value FROM json_each(?)) ORDER BY l.unit_id,l.radio_id,l.peer_key`).all(
          JSON.stringify(members.map((member) => member.unit_id)),
        );
      for (const l of links)
        if (!roster || l.on_roster === 1)
          byUnit.get(Number(l.unit_id))?.links.push({
            radio_id: String(l.radio_id),
            peer_key: String(l.peer_key),
            name: String(l.name),
            active: l.active === 1,
            on_roster: l.on_roster === 1,
          });
    }
    return { members, next: rows.length > 100 ? members[members.length - 1].unit_id : null };
  }
  function directoryCommand(cmd: DirectoryCommand) {
    return transaction(() => {
      const payload = JSON.stringify(
        Object.fromEntries(Object.entries(cmd).sort(([a], [b]) => a.localeCompare(b))),
      );
      const taken = reserveCommand(sql, cmd.command_id, payload);
      if (!taken.created) return taken.entry.result;
      if (
        'peer_key' in cmd &&
        !sql('SELECT 1 FROM contact WHERE radio_id=? AND public_key=?').get(
          cmd.radio_id,
          cmd.peer_key,
        )
      )
        throw new StationStoreError('not_found', 'contact is absent from this radio directory');
      let result;
      if (cmd.kind === 'friend.set') {
        if (cmd.pinned)
          sql('INSERT OR IGNORE INTO friend VALUES(?,?)').run(cmd.radio_id, cmd.peer_key);
        else
          sql('DELETE FROM friend WHERE radio_id=? AND peer_key=?').run(cmd.radio_id, cmd.peer_key);
        result = { pinned: cmd.pinned };
        change(cmd.radio_id, cmd.peer_key);
      } else {
        const current = sql('SELECT revision FROM team_member WHERE unit_id=?').get(cmd.unit_id);
        if ((current?.revision ?? 0) !== cmd.expected_revision)
          throw new StationStoreError('conflict', 'member changed; refresh its card');
        if (cmd.kind !== 'team.save' && !current)
          throw new StationStoreError('not_found', 'unknown team member');
        const revision = cmd.expected_revision + 1;
        switch (cmd.kind) {
          case 'team.save': {
            const hasControl = Array.from(cmd.callsign + cmd.role).some(
              (c) => c.charCodeAt(0) < 32 || c.charCodeAt(0) === 127,
            );
            if (!cmd.callsign.trim() || hasControl)
              throw new StationStoreError('invalid_input', 'invalid callsign or role');
            if (
              cmd.is_self &&
              sql('SELECT 1 FROM team_member WHERE is_self=1 AND unit_id<>?').get(cmd.unit_id)
            )
              throw new StationStoreError('conflict', 'another member is marked as self');
            sql(`INSERT INTO team_member VALUES(?,?,?,?,?) ON CONFLICT(unit_id) DO UPDATE SET
              callsign=excluded.callsign,role=excluded.role,is_self=excluded.is_self,revision=excluded.revision`).run(
              cmd.unit_id,
              cmd.callsign.trim(),
              cmd.role.trim(),
              Number(cmd.is_self),
              revision,
            );
            break;
          }
          case 'team.link': {
            const owner = sql('SELECT unit_id FROM team_link WHERE radio_id=? AND peer_key=?').get(
              cmd.radio_id,
              cmd.peer_key,
            );
            if (owner && owner.unit_id !== cmd.unit_id)
              throw new StationStoreError('conflict', 'contact already linked to another member');
            sql(
              `INSERT INTO team_link(radio_id,peer_key,unit_id,on_roster) VALUES(?,?,?,?) ON CONFLICT(radio_id,peer_key) DO UPDATE SET on_roster=excluded.on_roster`,
            ).run(cmd.radio_id, cmd.peer_key, cmd.unit_id, Number(cmd.on_roster));
            break;
          }
          case 'team.unlink':
            sql('DELETE FROM team_link WHERE unit_id=? AND radio_id=? AND peer_key=?').run(
              cmd.unit_id,
              cmd.radio_id,
              cmd.peer_key,
            );
            break;
          case 'team.remove':
            sql('DELETE FROM team_member WHERE unit_id=?').run(cmd.unit_id);
            break;
        }
        if (cmd.kind === 'team.link' || cmd.kind === 'team.unlink')
          sql('UPDATE team_member SET revision=? WHERE unit_id=?').run(revision, cmd.unit_id);
        result = { unit_id: cmd.unit_id, revision, removed: cmd.kind === 'team.remove' };
        change('radio_id' in cmd ? cmd.radio_id : null, String(cmd.unit_id));
      }
      finishCommand(sql, cmd.command_id, { state: 'complete', result });
      return result;
    });
  }
  return { friends, teamMembers, directoryCommand };
}
