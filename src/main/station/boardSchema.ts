export const boardSchema = `
  CREATE TABLE board_host (
    radio_id TEXT NOT NULL,host_key TEXT NOT NULL,name TEXT NOT NULL,
    PRIMARY KEY(radio_id,host_key)
  ) STRICT;
  CREATE TABLE board_request (
    operation_id TEXT PRIMARY KEY,request_id TEXT NOT NULL,radio_id TEXT NOT NULL,host_key TEXT NOT NULL,
    attempt INTEGER NOT NULL,state TEXT NOT NULL,command TEXT NOT NULL,updated_at INTEGER NOT NULL,
    receipt TEXT, UNIQUE(radio_id,host_key,request_id), FOREIGN KEY(radio_id,host_key) REFERENCES board_host
  ) STRICT;
  CREATE UNIQUE INDEX board_active_exchange ON board_request(radio_id,host_key)
    WHERE state IN ('accepted','awaiting_receipt');
  CREATE INDEX board_activity ON board_request(radio_id,host_key,updated_at DESC,operation_id);
  CREATE TABLE board_fragment (
    operation_id TEXT NOT NULL REFERENCES board_request,part INTEGER NOT NULL,total INTEGER NOT NULL,
    data TEXT NOT NULL,PRIMARY KEY(operation_id,part)
  ) STRICT;
  CREATE TABLE board_page (
    radio_id TEXT NOT NULL,host_key TEXT NOT NULL,section TEXT NOT NULL,entry TEXT NOT NULL,offset INTEGER NOT NULL,
    observed_at INTEGER NOT NULL,payload TEXT NOT NULL,
    PRIMARY KEY(radio_id,host_key,section,entry,offset),
    FOREIGN KEY(radio_id,host_key) REFERENCES board_host
  ) STRICT;
`;
