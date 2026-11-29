// SQLite storage through Node's built-in `node:sqlite` (no native addon).
//
// Three tables: design sessions, the photos uploaded into them, and the chat
// turns. Generated images aren't stored here, only their run and attachment
// ids: the bytes stay with the run on Seclai and are fetched through the
// download handler.

import { mkdirSync } from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";

import { getConfig } from "./config.server";

const SCHEMA = `
CREATE TABLE IF NOT EXISTS sessions (
  id         TEXT PRIMARY KEY,
  owner_id   TEXT NOT NULL,
  title      TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_owner ON sessions(owner_id, updated_at DESC);

CREATE TABLE IF NOT EXISTS uploads (
  id         TEXT PRIMARY KEY,
  session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  filename   TEXT NOT NULL,
  mime       TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('headshot', 'style')),
  path       TEXT NOT NULL,
  created_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS uploads_session ON uploads(session_id);

CREATE TABLE IF NOT EXISTS messages (
  id               INTEGER PRIMARY KEY AUTOINCREMENT,
  session_id       TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
  role             TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content          TEXT NOT NULL DEFAULT '',
  upload_ids_json  TEXT NOT NULL DEFAULT '[]',
  run_id           TEXT,
  status           TEXT,
  attachments_json TEXT NOT NULL DEFAULT '[]',
  error            TEXT,
  cancel_reason    TEXT,
  created_at       INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS messages_session ON messages(session_id, id);
CREATE INDEX IF NOT EXISTS messages_run ON messages(run_id);
`;

/** The notes a cancelled reply stored in `error` before `cancel_reason` existed. */
const OLD_CANCEL_TEXT: Record<string, string> = {
  "not-sent": "Stopped before the request was sent. Nothing reached Seclai.",
  stopped: "Stopped before this reply was saved. The run may still have finished on Seclai.",
  "run-cancelled": "The run was cancelled on Seclai.",
};

export function openDatabase(file: string): DatabaseSync {
  // timeout: another process may hold the write lock briefly, switching a new
  // file to WAL or migrating it; wait for it rather than fail. Set on open, so
  // it covers the pragmas below too.
  const db = new DatabaseSync(file, { timeout: 5000 });
  try {
    db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    db.exec(SCHEMA);
    addCancelReason(db);
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

const OLD_CANCEL_ROWS = `status = 'cancelled' AND cancel_reason IS NULL AND error IN (${Object.values(OLD_CANCEL_TEXT)
  .map(() => "?")
  .join(", ")})`;

function cancelReasonWork(db: DatabaseSync): { addColumn: boolean; backfill: boolean } {
  const columns = db.prepare("PRAGMA table_info(messages)").all().map((c) => c.name);
  if (!columns.includes("cancel_reason")) return { addColumn: true, backfill: true };
  const stale = db.prepare(`SELECT 1 FROM messages WHERE ${OLD_CANCEL_ROWS} LIMIT 1`).get(...Object.values(OLD_CANCEL_TEXT));
  return { addColumn: false, backfill: !!stale };
}

/**
 * `cancel_reason` was added after the first release. A database made before
 * then gets the column, and replies that stored the reason's text in `error`
 * get the reason back: on every open, since a database may have gained the
 * column before the backfill existed.
 *
 * Checked first without a lock, so an up-to-date database (even a read-only
 * one) opens without writing. When there is work, it runs in one write
 * transaction and is checked again inside it, so two processes opening the
 * same old file don't both add the column.
 */
function addCancelReason(db: DatabaseSync) {
  if (!Object.values(cancelReasonWork(db)).some(Boolean)) return;
  db.exec("BEGIN IMMEDIATE");
  try {
    const work = cancelReasonWork(db);
    if (work.addColumn) db.exec("ALTER TABLE messages ADD COLUMN cancel_reason TEXT");
    if (work.backfill) {
      const backfill = db.prepare(
        "UPDATE messages SET cancel_reason = ?, error = NULL WHERE status = 'cancelled' AND cancel_reason IS NULL AND error = ?",
      );
      for (const [reason, text] of Object.entries(OLD_CANCEL_TEXT)) backfill.run(reason, text);
    }
    db.exec("COMMIT");
  } catch (err) {
    // SQLite may already have rolled back itself (a full disk, an I/O error);
    // a second ROLLBACK would then throw and hide the real error.
    if (db.isTransaction) db.exec("ROLLBACK");
    throw err;
  }
}

let instance: DatabaseSync | null = null;

export function getDb(): DatabaseSync {
  if (instance) return instance;
  const { dataDir } = getConfig();
  mkdirSync(dataDir, { recursive: true });
  instance = openDatabase(path.join(dataDir, "thumbnails.sqlite"));
  return instance;
}
