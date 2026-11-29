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

/** The schema version `PRAGMA user_version` records once the migrations below have run. */
const SCHEMA_VERSION = 1;

export function openDatabase(file: string, { busyTimeoutMs = 5000 }: { busyTimeoutMs?: number } = {}): DatabaseSync {
  // timeout: another process may hold the write lock briefly, switching a new
  // file to WAL or migrating it; wait for it rather than fail. Set on open, so
  // it covers the pragmas below too.
  const db = new DatabaseSync(file, { timeout: busyTimeoutMs });
  try {
    db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    db.exec(SCHEMA);
    migrate(db);
    return db;
  } catch (err) {
    db.close();
    throw err;
  }
}

function userVersion(db: DatabaseSync): number {
  return Number(db.prepare("PRAGMA user_version").get()?.user_version ?? 0);
}

/**
 * Brings a database made by an earlier version of this app up to date, once:
 * `user_version` records that it ran, so later opens read one pragma and take
 * no lock. The work runs in one write transaction, checked again inside it, so
 * two processes opening the same old file don't both do it.
 *
 * - `cancel_reason` was added after the first release. A database made
 *   before then gets the column.
 * - Replies that stored the reason's text in `error` get the reason back,
 *   including on a database that gained the column before the backfill
 *   existed.
 */
function migrate(db: DatabaseSync) {
  if (userVersion(db) >= SCHEMA_VERSION) return;
  db.exec("BEGIN IMMEDIATE");
  try {
    if (userVersion(db) < SCHEMA_VERSION) {
      const columns = db.prepare("PRAGMA table_info(messages)").all().map((c) => c.name);
      if (!columns.includes("cancel_reason")) db.exec("ALTER TABLE messages ADD COLUMN cancel_reason TEXT");
      const backfill = db.prepare(
        "UPDATE messages SET cancel_reason = ?, error = NULL WHERE status = 'cancelled' AND cancel_reason IS NULL AND error = ?",
      );
      for (const [reason, text] of Object.entries(OLD_CANCEL_TEXT)) backfill.run(reason, text);
      db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`);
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
