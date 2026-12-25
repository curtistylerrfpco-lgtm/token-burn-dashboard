import { mkdirSync, readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { emptyLedger, type Ledger } from "./policy.ts";

// Device credentials stay in the user profile. The two SQLite files must move
// together. Never silently create a second ledger if a configured disk is absent.
export function databaseFolder(profile = join(homedir(), ".token-burn-dashboard")) {
  let root: string;
  try {
    root = readFileSync(join(profile, "storage-root.txt"), "utf8").trim();
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return profile;
    throw error;
  }
  if (!isAbsolute(root)) throw Error("Invalid private storage location");
  const folder = join(root, "Dashboard");
  for (const file of ["budget.sqlite", "genealogy.sqlite"]) {
    const stat = statSync(join(folder, file));
    if (!stat.isFile() || !stat.size) throw Error("Private database unavailable");
  }
  return folder;
}

// The CLI and Next run in separate processes. Serialize admission and persist
// the claim before starting any child. A crash leaves the gate closed.
export function transact<T>(fn: (ledger: Ledger, db: DatabaseSync) => T,
  folder = databaseFolder(), attachFamily = false) {
  mkdirSync(folder, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(folder, "budget.sqlite"));
  try {
    db.exec("PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON; PRAGMA temp_store=MEMORY");
    // SQLite's rollback journal covers both files in a single commit.
    if (attachFamily) db.prepare("ATTACH DATABASE ? AS family").run(join(folder, "genealogy.sqlite"));
    db.exec("BEGIN IMMEDIATE; CREATE TABLE IF NOT EXISTS controller (id INTEGER PRIMARY KEY, state TEXT NOT NULL)");
    const row = db.prepare("SELECT state FROM controller WHERE id=1").get();
    const ledger: Ledger = row ? JSON.parse(String(row.state)) : emptyLedger();
    const result = fn(ledger, db);
    const next = JSON.stringify(ledger);
    if (row?.state !== next)
      db.prepare("INSERT OR REPLACE INTO controller VALUES (1, ?)").run(next);
    db.exec("COMMIT");
    return result;
  } finally {
    db.close();
  }
}
