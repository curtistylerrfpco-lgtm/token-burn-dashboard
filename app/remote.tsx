"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import RemoteWorkspace from "./remote-workspace";
import { openMonitorAuth } from "../lib/monitor/auth";
import { isStale, type Snapshot } from "../lib/monitor/snapshot";
import type { historyData } from "../lib/monitor/history";
import { keys, policy } from "../lib/budget/policy";
import Dashboard from "./dashboard";
import PurchasedCredits from "./purchased-credits";

const format = (time: number) => new Date(time).toLocaleString(undefined, {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});
const percent = (n: number) => Number(n.toFixed(2)) + "%";

export default function Remote({ updated }: { updated: string }) {
  const [history, setHistory] = useState<typeof historyData>();
  const [data, setData] = useState<Snapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [ready, setReady] = useState(false);
  const [message, setMessage] = useState("");
  const [now, setNow] = useState(0);
  const client = useRef<ReturnType<typeof openMonitorAuth> | null>(null);
  const pending = useRef<AbortController | null>(null);
  const [retry, setRetry] = useState(false);
  const [canRemember, setCanRemember] = useState(false);
  const workspaceToken = useCallback(async () => {
    const current = client.current;
    if (!current) return;
    const session = await current.auth.getSession();
    if (current === client.current && !session.error) return session.data.session?.access_token;
  }, []);

  function reset(reason = "") {
    pending.current?.abort();
    pending.current = null;
    setData(null);
    setHistory(undefined);
    setRetry(false);
    setMessage(reason);
  }

  async function signOut(reason = "") {
    const current = client.current;
    reset(reason);
    setBusy(true);
    try {
      await current?.auth.signOut({ scope: "local" });
    } finally {
      setMessage(reason);
      setBusy(false);
    }
  }

  async function read(initial = false) {
    const current = client.current;
    if (!current || pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    const cancelled = () => controller.signal.aborted || client.current !== current;
    try {
      const { data, error } = await current.auth.getSession();
      if (cancelled()) return;
      if (error) throw error;
      if (!data.session) return reset();
      const request = (token: string) => fetch("/api/monitor" + (initial ? "?history=1" : ""), {
        cache: "no-store", headers: { authorization: "Bearer " + token },
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(20000)]), redirect: "error",
      });
      let response = await request(data.session.access_token);
      if (cancelled()) return;
      if (response.status === 401) {
        // Handle a token expiring between the session check and the request.
        const renewed = await current.auth.refreshSession();
        if (cancelled()) return;
        if (renewed.error || !renewed.data.session) throw Error();
        response = await request(renewed.data.session.access_token);
        if (cancelled()) return;
      }
      if (response.status === 401 || response.status === 403)
        return await signOut("Sign in with the authorized Supabase account.");
      if (!response.ok) throw Error();
      const result = await response.json();
      if (cancelled()) return;
      if (initial) setHistory(result.history);
      setData(result.snapshot);
      setNow(Date.now());
      setRetry(false);
      setMessage("");
    } catch {
      if (cancelled()) return;
      setRetry(initial);
      setMessage(initial ? "Could not load the monitor. Check your connection and retry."
        : "Connection lost. Showing the last received snapshot.");
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }

  function connect(remember?: boolean) {
    const current = openMonitorAuth(remember);
    client.current = current;
    setCanRemember(current.canRemember);
    current.auth.onAuthStateChange(event => {
      // Never use tokens received from another tab directly.
      if (event === "SIGNED_OUT" && client.current === current && !current.hasSession())
        reset("Session ended. Sign in again.");
    });
    return current;
  }

  useEffect(() => {
    const current = connect();
    void read(true).finally(() => { if (client.current === current) setReady(true); });
    return () => {
      pending.current?.abort();
      pending.current = null;
      void client.current?.auth.dispose();
      client.current = null;
    };
  }, []);

  useEffect(() => {
    if (!history && !retry) return;
    function tick() {
      setNow(Date.now());
      if (!document.hidden) void read(!history);
    }
    const poll = setInterval(tick, 30000);
    document.addEventListener("visibilitychange", tick);
    window.addEventListener("online", tick);
    return () => {
      clearInterval(poll);
      document.removeEventListener("visibilitychange", tick);
      window.removeEventListener("online", tick);
    };
  }, [history, retry]);

  async function signIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy || !client.current) return;
    const fields = new FormData(e.currentTarget);
    const remember = fields.has("remember");
    e.currentTarget.reset();
    setMessage("");
    setBusy(true);
    try {
      if (client.current.shared !== remember) {
        await client.current.auth.dispose();
        connect(remember);
      }
      const { error } = await client.current.auth.signInWithPassword({
        email: String(fields.get("email")), password: String(fields.get("password")),
      });
      if (error) return setMessage(error.status === 429 ? "Too many attempts. Try later."
        : error.status === 400 ? "Sign-in failed. Check your email and password."
        : "Could not reach Supabase. Try again.");
      await read(true);
    } catch { setMessage("Could not sign in. Try again."); }
    finally { setBusy(false); }
  }

  if (!history) return <main className="remoteLogin">
    <form className="panel" onSubmit={signIn} method="post">
      <p className="label">Token Burn Dashboard</p>
      <h1>Remote monitoring</h1>
      {retry ? <>
        <p role="alert">{message}</p>
        <button type="button" onClick={() => void read(true)}>Retry connection</button>
        <button type="button" onClick={() => void signOut()}>Sign out</button>
      </> : <>
      <p>Sign in with your Supabase account to view allowance and research progress.</p>
      <label>Email<input name="email" type="email" autoComplete="username" disabled={!ready} required /></label>
      <label>Password<input name="password" type="password" autoComplete="current-password" disabled={!ready} required /></label>
      <label className="remember"><input name="remember" type="checkbox" disabled={!canRemember || busy} />
        Keep me signed in on this device</label>
      <small>{ready && !canRemember ? "Your browser is blocking persistent storage." : "Only select this on a private device."}</small>
      {message && <p role="alert">{message}</p>}
      <button disabled={busy || !ready}>{busy || !ready ? "Checking access…" : "Sign in"}</button>
      </>}
      <small>Read-only access · Family records stay on your computer<br />
        Usage history refreshed {updated}</small>
    </form>
  </main>;

  const stale = !!message || !data || isStale(data, now);
  const worker = data?.worker;
  const late = !!worker?.next && now > worker.next + 120000;
  return <Dashboard {...history} daily={worker?.daily} monitor={<><section className="panel allowance">
    <div className="controlHeader">
      <div>
        <p className="label">Remote monitor · Read only</p>
        <h2>{stale ? "Awaiting a fresh update" : worker?.waiting ? "Codex · Waiting for budget" : "Controller · " + data.state}</h2>
      </div>
      <div className="actions">
        <button onClick={() => read()}>Refresh</button>
        <button onClick={() => void signOut()}>Sign out</button>
      </div>
    </div>
    {message && <p className="limit" role="alert">{message}</p>}
    {data && <div className="limits">
      {keys.map(key => {
        const w = data.windows?.[key];
        return <div className="limit" key={key}>
          <h3>{key === "fiveHour" ? "Five-hour" : "Weekly"} allowance</h3>
          {w ? <>
            <div className="remaining"><strong>{percent(100 - w.used)}</strong> {stale ? "left at last sync" : "left on account"}</div>
            <div className="meter"><i style={{ width: percent(100 - w.used) }} /></div>
            <div className="reset">Reset · {format(w.reset)}</div>
            <div className="budgetLine">Genealogy estimate <b>{Number(w.charged.toFixed(2))} pts</b></div>
            <div className="budgetLine">{w.recovery ? "Genealogy with recovery" : "Genealogy remaining"} <b>{Number(w.available.toFixed(2))} pts</b></div>
          </> : <p>Local reading unavailable.</p>}
        </div>;
      })}
      <div className="limit allocation">
        <h3>Genealogy progress</h3>
        <div className="budgetLine">People / records <b>{data.counts.people} / {data.counts.records}</b></div>
        <div className="budgetLine">Queued / held <b>{data.counts.queued} / {data.counts.held}</b></div>
        <div className="budgetLine">Running <b>{data.counts.running}</b></div>
        <div className="budgetLine">Completed / failed <b>{data.counts.completed} / {data.counts.failed}</b></div>
        <p>{policy.genealogy}% genealogy · {policy.projects}% other projects · {policy.reserve}% reserve</p>
      </div>
    </div>}
    {data && <PurchasedCredits credits={data.credits} stale={stale} />}
    {worker && <section aria-label="OpenClaw activity" className="workerMonitor">
      <div className="limits">
        <div className="limit">
          <h3>OpenClaw · Gemini</h3>
          <b className="workerState">{stale ? "Last known · " : late ? "Update overdue · " : ""}{worker.state}</b>
          <div className="budgetLine">Last run <b>{worker.last ? format(worker.last) : "—"}</b></div>
          <div className="budgetLine">Next check <b>{worker.next && !late && !stale ? format(worker.next) : "—"}</b></div>
        </div>
        <div className="limit">
          <h3>Archive searches</h3>
          <div className="budgetLine">Queued / completed <b>{worker.searches} / {worker.completed}</b></div>
          <div className="budgetLine">Excerpts waiting <b>{worker.pending}</b></div>
          <div className="budgetLine">Drafts for review <b>{worker.drafts}</b></div>
          {!!worker.failed && <div className="budgetLine">Failed searches <b>{worker.failed}</b></div>}
        </div>
        <div className="limit allocation">
          <h3>Gemini monthly usage</h3>
          <div className="budgetLine">Estimated / limit <b>${(worker.micros/1e6).toFixed(6)} / ${worker.limit/1e6}</b></div>
          <div className="meter"><i style={{width:percent(Math.min(100,worker.micros/worker.limit*100))}}/></div>
          <div className="budgetLine">Exact tokens <b>{worker.tokens.toLocaleString()}</b></div>
          <div className="reset">USD before credits · Includes reservations</div>
        </div>
      </div>
    </section>}
    <div className="controlFoot">
      <span>{data ? "Last sync · " + format(data.synced) : "Waiting for first sync"}</span>
      <span>{stale ? "Check the local computer and sync task." : "The local computer sends a snapshot every two minutes."}</span>
    </div>
  </section>
  <RemoteWorkspace getToken={workspaceToken}/>
  </>} />;
}
