import type { DatabaseSync } from "node:sqlite";
import { transact } from "../budget/store.ts";
import { approve, geminiSchema, geminiSummary } from "./gemini.ts";
import { addSearch } from "./archives.ts";
import { checkEstimate, type Ledger } from "../budget/policy.ts";
import { confidence, kinds, priorities, relationship, type Workspace } from "./model.ts";

const schema = `
  CREATE TABLE family.people (
    id INTEGER PRIMARY KEY, name TEXT NOT NULL, notes TEXT NOT NULL
  );
  CREATE TABLE family.sources (
    id INTEGER PRIMARY KEY, citation TEXT NOT NULL UNIQUE
  );
  CREATE TABLE family.evidence (
    id INTEGER PRIMARY KEY, person INTEGER NOT NULL REFERENCES people, relative INTEGER REFERENCES people,
    kind TEXT NOT NULL, date TEXT NOT NULL, place TEXT NOT NULL, details TEXT NOT NULL,
    confidence TEXT NOT NULL, source INTEGER NOT NULL REFERENCES sources,
    CHECK(person <> relative)
  );
  CREATE INDEX family.subject ON evidence(person);
  CREATE INDEX family.relative ON evidence(relative);
  CREATE TABLE family.tasks (
    id INTEGER PRIMARY KEY, person INTEGER NOT NULL REFERENCES people, question TEXT NOT NULL,
    normalized TEXT NOT NULL, priority TEXT NOT NULL CHECK(priority IN ('High','Normal','Low')),
    fiveHour REAL NOT NULL CHECK(fiveHour BETWEEN 0.01 AND 75),
    weekly REAL NOT NULL CHECK(weekly BETWEEN 0.01 AND 75),
    state TEXT NOT NULL CHECK(state IN ('queued','held','running','completed','failed','cancelled')),
    claim TEXT UNIQUE, CHECK((state='running') = (claim IS NOT NULL)),
    UNIQUE(person,normalized)
  );
  CREATE INDEX family.pending ON tasks(state,priority,id);
  CREATE TABLE family.journal (
    id INTEGER PRIMARY KEY, person INTEGER NOT NULL REFERENCES people,
    task INTEGER REFERENCES tasks, question TEXT, claim TEXT UNIQUE,
    summary TEXT NOT NULL, outcome TEXT NOT NULL, created INTEGER NOT NULL,
    fiveHour REAL, weekly REAL
  );
  PRAGMA family.user_version=1;
`;

export function family<T>(fn: (db: DatabaseSync, ledger: Ledger) => T, folder?: string) {
  return transact((ledger, db) => {
    const version = db.prepare("PRAGMA family.user_version").get()?.user_version;
    if (version === 0) db.exec(schema);
    else if (version !== 1) throw Error("Unsupported genealogy schema");
    db.exec(geminiSchema);
    return fn(db, ledger);
  }, folder, true);
}

export const facts = `SELECT e.id,person,relative,kind,date,place,details,confidence,citation
  FROM family.evidence e JOIN family.sources s ON e.source=s.id`;
export const queue = `SELECT id,person,question,priority,fiveHour,weekly,state FROM family.tasks`;
export const order = " ORDER BY CASE priority WHEN 'High' THEN 1 WHEN 'Normal' THEN 2 ELSE 3 END,id";

export function workspace(db: DatabaseSync): Workspace {
  return {
    gemini: geminiSummary(db),
    people: db.prepare("SELECT * FROM family.people ORDER BY name COLLATE NOCASE,id").all(),
    evidence: db.prepare(facts + " ORDER BY e.id DESC").all(),
    tasks: db.prepare(queue + order).all(),
    journal: db.prepare("SELECT id,person,task,question,summary,outcome,created,fiveHour,weekly FROM family.journal ORDER BY id DESC").all(),
  } as unknown as Workspace;
}

export class InputError extends Error {}

function requireValue(ok: unknown, message: string): asserts ok {
  if (!ok) throw new InputError(message);
}

export function change(db: DatabaseSync, input: Record<string, unknown>) {
  const field = (key: string, required = false, max = 4000) => {
    const value = input[key] ?? "";
    requireValue(typeof value === "string" && value.trim().length <= max && (!required || value.trim()),
      "Check the " + key + " field.");
    return value.trim();
  };
  const number = (key: string) => {
    const n = input[key];
    requireValue(typeof n === "number" && Number.isFinite(n) && n > 0, "Invalid " + key);
    return n;
  };
  const exists = (id: number) => {
    requireValue(db.prepare("SELECT 1 FROM family.people WHERE id=?").get(id), "Select an existing person.");
    return id;
  };
  const action = field("action", true);
  if (action==="archiveSearch") {
    try { addSearch(db,input); }
    catch (error) { throw new InputError(error instanceof Error ? error.message : "Check search."); }
    return;
  }
  if (action==="cancelSearch") {
    requireValue(db.prepare("UPDATE family.archive_searches SET state='cancelled' WHERE id=? AND state='pending'")
      .run(number("id")).changes,"Search is no longer pending.");
    return;
  }
  if (action === "geminiSwitch") {
    requireValue(typeof input.enabled === "boolean", "Choose whether to run Gemini.");
    db.prepare("UPDATE family.gemini_settings SET enabled=?").run(Number(input.enabled));
    return;
  }
  if (action === "excerpt") {
    try { approve(db,number("task"),field("source",true,1000),field("excerpt",true),input.confirmed === true); }
    catch (error) { throw new InputError(error instanceof Error ? error.message : "Check excerpt."); }
    return;
  }
  if (action === "excerptState") {
    const id = number("id");
    const state = field("state");
    const job = db.prepare("SELECT task,state FROM family.extractions WHERE id=?").get(id);
    requireValue(job && ((job.state==="pending" && state==="cancelled") ||
      (["review","failed"].includes(String(job.state)) && state==="reviewed")), "Refresh the Gemini queue.");
    if (state==="reviewed" && job.task) {
      db.prepare(`INSERT INTO family.journal(person,task,question,summary,outcome,created)
        SELECT person,id,question,?,'Note',? FROM family.tasks WHERE id=?`)
        .run("Gemini excerpt #" + id + ". " + field("summary",true), Date.now(), job.task);
    }
    db.prepare("UPDATE family.extractions SET state=? WHERE id=?").run(state,id);
    return;
  }
  if (action === "person") {
    const name = field("name", true, 180);
    const notes = field("notes");
    if (input.id) db.prepare("UPDATE family.people SET name=?,notes=? WHERE id=?").run(name, notes, exists(number("id")));
    else db.prepare("INSERT INTO family.people(name,notes) VALUES(?,?)").run(name, notes);
    return;
  }
  if (action === "state") {
    const id = number("id");
    const state = field("state");
    const current = db.prepare("SELECT state FROM family.tasks WHERE id=?").get(id)?.state;
    const allowed = current === "queued" ? ["held","cancelled"] :
      current === "held" ? ["queued","cancelled"] :
      ["completed","failed","cancelled"].includes(String(current)) ? ["queued"] : [];
    requireValue(allowed.includes(state), "Task changed or unavailable. Refresh the queue.");
    requireValue(!db.prepare("SELECT 1 FROM family.extractions WHERE task=? AND state='running'").get(id),
      "An excerpt for this question is running.");
    requireValue(!db.prepare("SELECT 1 FROM family.archive_searches WHERE task=? AND state='running'").get(id),
      "A search for this question is running.");
    db.prepare("UPDATE family.tasks SET state=? WHERE id=?").run(state, id);
    return;
  }
  const person = exists(number("person"));
  if (action === "note") {
    db.prepare("INSERT INTO family.journal(person,summary,outcome,created) VALUES(?,?,'Note',?)")
      .run(person, field("summary", true), Date.now());
    return;
  }
  if (action === "evidence") {
    const kind = field("kind");
    const rating = field("confidence");
    requireValue(kinds.some(k => k === kind) && confidence.some(c => c === rating), "Invalid kind or confidence.");
    const relative = relationship(kind) ? exists(number("relative")) : null;
    requireValue(person !== relative, "Choose two different people.");
    const citation = field("citation", true);
    const date = field("date", false, 100);
    const place = field("place", false, 300);
    const details = field("details");
    requireValue(relative || date || place || details, "Enter a date, place or finding.");
    db.prepare("INSERT OR IGNORE INTO family.sources(citation) VALUES(?)").run(citation);
    const source = db.prepare("SELECT id FROM family.sources WHERE citation=?").get(citation)!.id;
    const values = [person, relative, kind, date, place, details, rating, source];
    if (input.id) {
      requireValue(db.prepare(`UPDATE family.evidence SET person=?,relative=?,kind=?,date=?,place=?,details=?,
        confidence=?,source=? WHERE id=?`).run(...values, number("id")).changes, "Unknown record.");
    } else {
      db.prepare(`INSERT INTO family.evidence(person,relative,kind,date,place,details,confidence,source)
        VALUES(?,?,?,?,?,?,?,?)`).run(...values);
    }
    return;
  }
  requireValue(action === "task", "Invalid operation.");
  const priority = field("priority");
  requireValue(priorities.some(p => p === priority), "Invalid priority.");
  const estimate = { fiveHour: number("fiveHour"), weekly: number("weekly") };
  try { checkEstimate(estimate); } catch { throw new InputError("Use estimates between 0.01 and 75."); }
  const question = field("question", true, 1200);
  const normalized = question.normalize("NFKC").toLowerCase().replace(/\s+/g, " ").replace(/[?.!]+$/, "").trim();
  requireValue(normalized, "Enter a research question.");
  const id = input.id ? number("id") : 0;
  const dup = db.prepare("SELECT id FROM family.tasks WHERE person=? AND normalized=? AND id<>?").get(person, normalized, id);
  requireValue(!dup, "That question already exists. Check task #" + dup?.id + " in the queue or history.");
  const values = [person, question, normalized, priority, estimate.fiveHour, estimate.weekly];
  if (id) {
    requireValue(!db.prepare("SELECT 1 FROM family.archive_searches WHERE task=? AND state IN ('pending','running')").get(id),
      "Resolve this question's archive searches first.");
    requireValue(!db.prepare("SELECT 1 FROM family.extractions WHERE task=? AND state IN ('pending','running','review')").get(id),
      "Resolve this question's Gemini excerpts first.");
    requireValue(db.prepare(`UPDATE family.tasks SET person=?,question=?,normalized=?,priority=?,fiveHour=?,weekly=?
      WHERE id=? AND state IN ('queued','held') AND NOT EXISTS (SELECT 1 FROM family.journal WHERE task=? AND person<>?)`)
      .run(...values, id, id, person).changes, "Only pending tasks can change. Keep the same person after a run.");
  } else {
    db.prepare(`INSERT INTO family.tasks(person,question,normalized,priority,fiveHour,weekly,state)
      VALUES(?,?,?,?,?,?,'queued')`).run(...values);
  }
}
