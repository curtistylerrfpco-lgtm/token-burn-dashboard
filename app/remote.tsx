"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { apikey, endpoint } from "../lib/monitor/config";
import { isStale, type Snapshot } from "../lib/monitor/snapshot";
import type { historyData } from "../lib/monitor/history";
import { keys, policy } from "../lib/budget/policy";
import Dashboard from "./dashboard";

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
  // Tab memory only. Keep passwords and refresh tokens out of Next and storage.
  const token = useRef("");
  const expires = useRef(0);

  useEffect(() => setReady(true), []);

  function clear(reason = "") {
    const value = token.current;
    token.current = "";
    setData(null);
    setHistory(undefined);
    setMessage(reason);
    if (value) void fetch(endpoint + "/auth/v1/logout?scope=local", {
      method: "POST", headers: { apikey, authorization: "Bearer " + value }, redirect: "error",
    }).catch(() => {});
  }

  async function read(initial = false) {
    const value = token.current;
    if (!value) return;
    try {
      const response = await fetch("/api/monitor" + (initial ? "?history=1" : ""), {
        cache: "no-store", headers: { authorization: "Bearer " + value },
        signal: AbortSignal.timeout(20000), redirect: "error",
      });
      if (value !== token.current) return;
      if (response.status === 401 || response.status === 403)
        return clear("Sign in with the authorized Supabase account.");
      if (!response.ok) throw Error();
      const result = await response.json();
      if (value !== token.current) return;
      if (initial) setHistory(result.history);
      setData(result.snapshot);
      setNow(Date.now());
      setMessage("");
    } catch {
      if (value !== token.current) return;
      if (initial) clear("Monitor unavailable. Try signing in again.");
      else setMessage("Connection lost. Showing the last received snapshot.");
    }
  }

  useEffect(() => {
    if (!history) return;
    function tick() {
      setNow(Date.now());
      if (Date.now() >= expires.current) clear("Session expired. Sign in again.");
      else if (!document.hidden) void read();
    }
    const poll = setInterval(tick, 30000);
    document.addEventListener("visibilitychange", tick);
    return () => { clearInterval(poll); document.removeEventListener("visibilitychange", tick); };
  }, [history]);

  async function signIn(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (busy) return;
    const fields = new FormData(e.currentTarget);
    e.currentTarget.reset();
    setMessage("");
    setBusy(true);
    try {
      const response = await fetch(endpoint + "/auth/v1/token?grant_type=password", {
        method: "POST", headers: { apikey, "Content-Type": "application/json" }, redirect: "error",
        signal: AbortSignal.timeout(15000),
        body: JSON.stringify({ email: fields.get("email"), password: fields.get("password") }),
      });
      if (!response.ok) return setMessage(response.status === 429 ? "Too many attempts. Try later." : "Sign-in failed. Check your email and password.");
      const session = await response.json();
      if (!session.access_token || !session.expires_in) throw Error();
      token.current = session.access_token;
      expires.current = Date.now() + session.expires_in * 1000;
      await read(true);
    } catch { clear("Could not reach Supabase. Try again."); }
    finally { setBusy(false); }
  }

  if (!history) return <main className="remoteLogin">
    <form className="panel" onSubmit={signIn} method="post">
      <p className="label">Token Burn Dashboard</p>
      <h1>Remote monitoring</h1>
      <p>Sign in with your Supabase account to view allowance and research progress.</p>
      <label>Email<input name="email" type="email" autoComplete="username" disabled={!ready} required /></label>
      <label>Password<input name="password" type="password" autoComplete="current-password" disabled={!ready} required /></label>
      {message && <p role="alert">{message}</p>}
      <button disabled={busy || !ready}>{busy ? "Checking access…" : "Sign in"}</button>
      <small>Read-only access · Family records stay on your computer<br />
        Usage history refreshed {updated}</small>
    </form>
  </main>;

  const stale = !!message || !data || isStale(data, now);
  return <Dashboard {...history} monitor={<section className="panel allowance">
    <div className="controlHeader">
      <div>
        <p className="label">Remote monitor · Read only</p>
        <h2>{stale ? "Awaiting a fresh update" : "Controller · " + data.state}</h2>
      </div>
      <div className="actions">
        <button onClick={() => read()}>Refresh</button>
        <button onClick={() => clear()}>Sign out</button>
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
    <div className="controlFoot">
      <span>{data ? "Last sync · " + format(data.synced) : "Waiting for first sync"}</span>
      <span>{stale ? "Check the local computer and sync task." : "The local computer sends a snapshot every two minutes."}</span>
    </div>
  </section>} />;
}
