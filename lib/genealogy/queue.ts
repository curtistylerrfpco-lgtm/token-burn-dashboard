import { randomUUID } from "node:crypto";
import { admit, blockedBy, evaluate, settle, type Snapshot } from "../budget/policy.ts";
import { facts, family, order, queue } from "./database.ts";
import type { Task } from "./model.ts";

export function takeNext(before: Snapshot, now = Date.now(), folder?: string) {
  return family((db, ledger) => {
    const status = evaluate(before, ledger, now);
    const pending = db.prepare(queue + " WHERE state='queued'" + order).all() as unknown as Task[];
    if (!pending.length) return { reason: "Queue empty", empty: true };
    const task = pending.find(item => !blockedBy(status, item));
    if (!task) return { reason: status.reason || "No queued task fits both budgets" };
    const id = "queue:" + randomUUID();
    // Never put the task itself into the budget ledger.
    const estimate = { fiveHour: task.fiveHour, weekly: task.weekly };
    const reason = admit(before, ledger, now, estimate, id);
    if (reason) return { reason };
    db.prepare("UPDATE family.tasks SET state='running',claim=? WHERE id=?").run(id, task.id);
    const subject = db.prepare("SELECT * FROM family.people WHERE id=?").get(task.person);
    const evidence = db.prepare(facts + " WHERE person=? OR relative=? ORDER BY e.id DESC")
      .all(task.person, task.person);
    const relatives = db.prepare(`SELECT id,name FROM family.people WHERE id IN
      (SELECT relative FROM family.evidence WHERE person=? UNION SELECT person FROM family.evidence WHERE relative=?)`)
      .all(task.person, task.person);
    const history = db.prepare(`SELECT question,summary,outcome,created FROM family.journal
      WHERE person=? ORDER BY id DESC LIMIT 10`).all(task.person);
    const unverifiedExcerpts = db.prepare(`SELECT id,source,excerpt,result FROM family.extractions
      WHERE task=? AND state='review' ORDER BY id`).all(task.id);
    return { id, payload: { taskId: task.id, question: task.question, estimate, subject, evidence, relatives, history, unverifiedExcerpts } };
  }, folder);
}

// Save the result first. A missing closing reading keeps this job locked but
// does not discard its research or cause it to be dispatched a second time.
export function recordResult(id: string, success: boolean, summary: string, folder?: string) {
  if (!summary.trim() || summary.length > 16000) throw Error("Invalid worker summary");
  family((db, ledger) => {
    if (ledger.active?.id !== id) throw Error("No matching claim");
    const result = db.prepare(`INSERT INTO family.journal(person,task,question,claim,summary,outcome,created)
      SELECT person,id,question,claim,?,?,? FROM family.tasks WHERE claim=?`)
      .run(summary.trim(), success ? "Completed" : "Failed", Date.now(), id);
    if (!result.changes) throw Error("Missing running task");
  }, folder);
}

export function finishTask(id: string, after: Snapshot, folder?: string) {
  family((db, ledger) => {
    const job = ledger.active;
    const task = db.prepare("SELECT id,person,question FROM family.tasks WHERE claim=?").get(id);
    if (!task || !job || job.id !== id) throw Error("No matching queue claim");
    const entry = db.prepare("SELECT outcome FROM family.journal WHERE claim=?").get(id);
    if (!entry) {
      db.prepare(`INSERT INTO family.journal(person,task,question,claim,summary,outcome,created)
        VALUES(?,?,?,?,'Interrupted before a result was saved. Review before retrying.','Failed',?)`)
        .run(task.person, task.id, task.question, id, Date.now());
    }
    const prior = ledger.pool?.charged ?? 0;
    const cost = settle(ledger, id, after);
    if (ledger.pool && ledger.pool.charged > prior) {
      db.exec(`CREATE TABLE IF NOT EXISTS main.credit_usage (
        claim TEXT PRIMARY KEY, started INTEGER, ended INTEGER,
        opening INTEGER, closing INTEGER, reserved INTEGER, charged INTEGER)`);
      db.prepare("INSERT INTO main.credit_usage VALUES(?,?,?,?,?,?,?)").run(id, job.before.checked,
        after.checked, job.before.creditUnits!, after.creditUnits!, job.reserved ?? 0, ledger.pool.charged - prior);
    }
    db.prepare("UPDATE family.journal SET fiveHour=?,weekly=? WHERE claim=?")
      .run(cost.fiveHour, cost.weekly, id);
    db.prepare("UPDATE family.tasks SET state=?,claim=NULL WHERE claim=?")
      .run(entry?.outcome === "Completed" ? "completed" : "failed", id);
  }, folder);
}
