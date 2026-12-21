"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { blockedBy, type Status } from "../lib/budget/policy";
import GeminiPanel from "./gemini-panel";
import { confidence, kinds, priorities, relationship, type Workspace, type Task, type Person, type Evidence } from "../lib/genealogy/model";

const tabs = ["Queue", "People", "Evidence", "Journal"] as const;
type Tab = typeof tabs[number];
const api = "/api/genealogy";
const headers = { "x-token-burn": "dashboard", "Content-Type": "application/json" };
const options = (values: readonly string[]) => values.map(v => <option key={v}>{v}</option>);

export default function Genealogy({ status }: { status?: Status }) {
  const [open, setOpen] = useState(false);
  return <section className="panel genealogy" aria-label="Genealogy research">
    <div className="controlHeader">
      <div>
        <p className="label">Private workspace · Local SQLite</p>
        <h2>Genealogy research</h2>
      </div>
      <div className="actions">
        <button aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide workspace" : "Open workspace"}</button>
      </div>
    </div>
    {open && <Research status={status} />}
  </section>;
}

function Research({ status }: { status?: Status }) {
  const [data, setData] = useState<Workspace>();
  const [tab, setTab] = useState<Tab>("Queue");
  const [edit, setEdit] = useState<number>();
  const [filter, setFilter] = useState("");
  const [kind, setKind] = useState<string>("Birth");
  const [revision, setRevision] = useState(0);
  const [message, setMessage] = useState("");
  const [error, setError] = useState("");
  const [offline, setOffline] = useState(false);
  const [busy, setBusy] = useState(false);
  const request = useRef(0);
  const form = useRef<HTMLFormElement>(null);

  const refresh = useCallback(async () => {
    const current = ++request.current;
    try {
      const res = await fetch(api, { headers, cache: "no-store" });
      if (!res.ok) throw Error();
      const result: Workspace = await res.json();
      if (request.current === current) {
        setData(result);
        setOffline(false);
      }
    } catch { if (request.current === current) setOffline(true); }
  }, []);

  useEffect(() => {
    if (busy) return;
    void refresh();
    const poll = setInterval(() => { if (!document.hidden) void refresh(); }, 30000);
    return () => clearInterval(poll);
  }, [refresh, busy]);

  function select(next: Tab, id?: number) {
    setTab(next);
    setEdit(id);
    setKind(data?.evidence.find(e => e.id === id)?.kind ?? "Birth");
    setError("");
    setMessage("");
    setFilter("");
    setRevision(n => n + 1);
    if (id) form.current?.scrollIntoView({ block: "nearest" });
  }

  async function save(payload: Record<string, unknown>) {
    if (busy) return;
    ++request.current;
    setBusy(true);
    setMessage("");
    setError("");
    try {
      const response = await fetch(api, { method: "POST", headers, body: JSON.stringify(payload) });
      if (!response.ok) {
        const problem = await response.json().catch(() => null);
        throw Error(problem?.error || "Save unconfirmed. Refresh before trying again.");
      }
      setData(await response.json());
      if (payload.action !== "state" && !["excerpt","excerptState","geminiSwitch","archiveSearch","cancelSearch"].includes(String(payload.action))) select(tab);
      setMessage(payload.action === "task" ? "Question saved to the local queue." : "Saved locally.");
      return true;
    } catch (e) {
      setError(e instanceof Error ? e.message : "Save unconfirmed.");
    } finally { setBusy(false); }
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields: Record<string, unknown> = Object.fromEntries(new FormData(event.currentTarget));
    for (const key of ["person", "relative", "fiveHour", "weekly"]) if (key in fields) fields[key] = Number(fields[key]);
    const action = { People: "person", Queue: "task", Evidence: "evidence", Journal: "note" }[tab];
    void save({ action, id: edit, ...fields });
  }

  if (!data) return <p className="limit" role="status">{offline ? "Local database unavailable. Retrying…" : "Opening records…"}</p>;
  const { people, evidence, tasks, journal } = data;
  const names = new Map(people.map(p => [p.id, p.name]));
  const name = (id: number) => names.get(id) + " · #" + id;
  const waiting = tasks.filter(t => t.state === "queued");
  const next = status && waiting.find(t => !blockedBy(status, t));
  const counts = { Queue: waiting.length, People: people.length, Evidence: evidence.length, Journal: journal.length };
  const person = people.find(p => p.id === edit);
  const record = evidence.find(e => e.id === edit);
  const task = tasks.find(t => t.id === edit);
  const subject = tab === "Queue" ? task?.person : tab === "Evidence" ? record?.person : undefined;
  const peopleOptions = people.map(p => <option key={p.id} value={p.id}>{name(p.id)}</option>);
  const title = { Queue: "question", People: "person", Evidence: "record", Journal: "note" }[tab];
  const matches = (...values: unknown[]) => values.join(" ").toLowerCase().includes(filter.trim().toLowerCase());
  const control = (t: Task, state: string, label: string) =>
    <button disabled={busy} onClick={() => save({ action: "state", id: t.id, state })}>{label}</button>;
  const editButton = (item: Person | Evidence | Task) =>
    <button onClick={() => select(tab, item.id)}>Edit</button>;

  return <>
    <GeminiPanel data={data} busy={busy || offline} status={status} save={save}/>
    {message && <p className="limit" role="status">{message}</p>}
    {error && <p className="limit" role="alert">{error}</p>}
    <div className="researchNav">
      <div className="researchTabs">{tabs.map(item =>
        <button key={item} aria-pressed={item === tab} onClick={() => select(item)}>{item} <span>{counts[item]}</span></button>)}</div>
      <button onClick={refresh} disabled={busy}>Refresh</button>
    </div>
    {offline && <p className="limit" role="alert">Database unreachable. Viewing the last saved records.</p>}
    <div className="researchBody">
      <form key={revision} ref={form} onSubmit={submit}>
        {tab !== "People" && !people.length ? <>
          <h3>Start with one person</h3>
          <p>Add a name or a private label to connect records and research questions.</p>
          <button type="button" className="primary" onClick={() => select("People")}>Add first person</button>
        </> : <>
          <h3>{edit ? "Edit" : "Add"} {title}</h3>
          {tab === "People" ? <>
            <label>Name or label<input required name="name" maxLength={180} defaultValue={person?.name}/></label>
            <label>Notes<textarea name="notes" maxLength={4000} defaultValue={person?.notes} placeholder="Other names, dates or places to distinguish this person"/></label>
          </> : <label>Person<select name="person" defaultValue={subject ?? (people.length === 1 ? people[0].id : "")} required>
            <option value="">Choose a person</option>{peopleOptions}</select></label>}
          {tab === "Queue" && <>
            <label>Research question<textarea required name="question" defaultValue={task?.question} maxLength={1200} placeholder="Which record identifies their parents?"/></label>
            <label>Priority<select name="priority" defaultValue={task?.priority ?? "Normal"}>{options(priorities)}</select></label>
            <div className="estimates">
              <label>Five-hour pts<input name="fiveHour" type="number" step="0.01" min="0.01" max="75" required defaultValue={task?.fiveHour ?? 2}/></label>
              <label>Weekly pts<input name="weekly" type="number" step="0.01" min="0.01" max="75" required defaultValue={task?.weekly ?? 0.25}/></label>
            </div>
            <p>Estimate percentage points of each allowance. Adding a question does not run it.</p>
          </>}
          {tab === "Evidence" && <>
            <label>Event or relationship<select name="kind" value={kind} onChange={e => setKind(e.target.value)}>{options(kinds)}</select></label>
            {relationship(kind) && <label>{kind === "Parent of" ? "Child" : "Spouse"}<select name="relative" required defaultValue={record?.relative ?? ""}>
              <option value="">Choose a person</option>{peopleOptions}</select></label>}
            <label>Date<input name="date" maxLength={100} placeholder="Exact or approximate" defaultValue={record?.date}/></label>
            <label>Place<input name="place" maxLength={300} defaultValue={record?.place}/></label>
            <label>Finding<textarea name="details" maxLength={4000} defaultValue={record?.details}/></label>
            <label>Source citation<textarea name="citation" required maxLength={4000} defaultValue={record?.citation} placeholder="Collection, record, page and link or file reference"/></label>
            <label>Confidence<select name="confidence" defaultValue={record?.confidence ?? "Unknown"}>{options(confidence)}</select></label>
          </>}
          {tab === "Journal" && <label>Research note<textarea name="summary" required maxLength={4000} placeholder="Searches, findings, conflicts and next steps"/></label>}
          <div className="researchButtons">
            <button className="primary" disabled={busy || offline}>{edit ? "Save changes" : tab === "Queue" ? "Queue question" : "Save " + title}</button>
            {edit && <button type="button" onClick={() => select(tab)}>Cancel edit</button>}
          </div>
        </>}
      </form>
      <div className="researchList">
        <input type="search" aria-label="Filter records" placeholder={"Search " + tab.toLowerCase()} value={filter} onChange={e => setFilter(e.target.value)}/>
        {tab === "Queue" && <p className="queueStatus">
          {!waiting.length ? "No queued questions" : !status || offline ? "Waiting for fresh readings" :
            status.reason || (next ? "Next eligible · #" + next.id + " · Awaiting local worker" : "No question fits both windows")}
        </p>}
        <div className="records">
          {tab === "Queue" && [...waiting, ...tasks.filter(t => t.state !== "queued")].filter(t =>
            matches(name(t.person), t.question, t.state, t.priority, "#" + t.id)).map(t =>
            <article key={t.id}>
              <small>#{t.id} · {t.priority} · {t.state} · {name(t.person)}</small>
              <h4>{t.question}</h4>
              <p>{t.fiveHour} five-hour pts · {t.weekly} weekly pts</p>
              {t.state === "queued" && status && !status.reason && blockedBy(status,t) && <p>{blockedBy(status,t)}</p>}
              <div className="researchButtons">
                {["queued","held"].includes(t.state) && editButton(t)}
                {t.state === "queued" && control(t,"held","Hold")}
                {t.state !== "queued" && t.state !== "running" && control(t,"queued", t.state === "held" ? "Release" : "Requeue")}
                {["queued","held"].includes(t.state) && control(t,"cancelled","Cancel")}
              </div>
            </article>)}
          {tab === "People" && people.filter(p => matches(name(p.id), p.notes)).map(p =>
            <article key={p.id}><h4>{name(p.id)}</h4><p>{p.notes}</p>
              <p>{evidence.filter(e => e.person === p.id || e.relative === p.id).length} records · {waiting.filter(t => t.person === p.id).length} queued</p>
              {editButton(p)}</article>)}
          {tab === "Evidence" && evidence.filter(e => matches(name(e.person), e.relative && name(e.relative), e.kind, e.confidence, e.details, e.date, e.place, e.citation)).map(e =>
            <article key={e.id}><small>{e.confidence} · {e.date} {e.place}</small>
              <h4>{name(e.person)} · {e.kind} {e.relative && name(e.relative)}</h4>
              <p>{e.details}</p><p>Source · {e.citation}</p>{editButton(e)}</article>)}
          {tab === "Journal" && journal.filter(j => matches(name(j.person),j.question,j.summary,j.outcome)).map(j =>
            <article key={j.id}><small>{j.outcome} · {new Date(j.created).toLocaleString()}</small>
              <h4>{name(j.person)} {j.task && " · Task #" + j.task}</h4>
              <p>{j.question}</p><p>{j.summary}</p>
              {j.task && <p>{j.fiveHour === null ? "Awaiting budget reconciliation" :
                j.fiveHour + " five-hour pts · " + j.weekly + " weekly pts charged"}</p>}</article>)}
        </div>
      </div>
    </div>
  </>;
}
