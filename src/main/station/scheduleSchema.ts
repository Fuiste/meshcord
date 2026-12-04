export const scheduleSchema = `
CREATE TABLE broadcast_policy(id INTEGER PRIMARY KEY CHECK(id=1),enabled INTEGER NOT NULL,revision INTEGER NOT NULL) STRICT;
INSERT INTO broadcast_policy VALUES(1,0,0);
CREATE TABLE broadcast_slot(slot INTEGER PRIMARY KEY CHECK(slot BETWEEN 1 AND 12),revision INTEGER NOT NULL,definition TEXT,next_due INTEGER) STRICT;
CREATE INDEX broadcast_next ON broadcast_slot(next_due) WHERE next_due IS NOT NULL;
CREATE TABLE broadcast_run(id TEXT PRIMARY KEY,slot INTEGER NOT NULL,revision INTEGER NOT NULL,source TEXT NOT NULL,due INTEGER,started INTEGER NOT NULL,finished INTEGER,state TEXT NOT NULL) STRICT;
CREATE UNIQUE INDEX broadcast_occurrence ON broadcast_run(slot,due) WHERE source='timer';
CREATE INDEX broadcast_recent ON broadcast_run(slot,started DESC);
CREATE TABLE broadcast_target(run_id TEXT NOT NULL REFERENCES broadcast_run(id) ON DELETE CASCADE,ordinal INTEGER NOT NULL,radio TEXT NOT NULL,kind TEXT NOT NULL,key TEXT NOT NULL,
  command_id TEXT NOT NULL UNIQUE,operation_id TEXT,state TEXT NOT NULL,detail TEXT,PRIMARY KEY(run_id,ordinal)) STRICT;
PRAGMA user_version=14;
`;
