"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { keys, policy, type Status } from "../lib/budget/policy";
import Genealogy from "./genealogy";

const headers = { "x-token-burn": "dashboard" };
const date = new Intl.DateTimeFormat("en-US", {
  timeZone: "America/New_York", month: "short", day: "numeric",
  hour: "numeric", minute: "2-digit", timeZoneName: "short",
});

function countdown(ms: number) {
  const minutes = Math.ceil(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  if (minutes <= 0) return "Checking reset";
  return [days && days + "d", hours && hours + "h", minutes % 60 + "m"].filter(Boolean).join(" ");
}

function points(value: number) {
  return Number(value.toFixed(2)) + "%";
}

export default function Allowance({onMeter}:{onMeter:(daily:Record<string,number>)=>void}) {
  const [data, setData] = useState<Status>();
  const [error, setError] = useState("");
  const [now, setNow] = useState(0);
  const [local, setLocal] = useState(false);
  const [busy, setBusy] = useState(false);
  const loading = useRef(false);

  const refresh = useCallback(async (action?: "pause" | "resume") => {
    if (loading.current) return;
    loading.current = true;
    setBusy(true);
    try {
      if (action) {
        const change = await fetch("/api/allowance?action=" + action, { method: "POST", headers });
        if (!change.ok) throw Error();
      }
      const response = await fetch("/api/allowance", { cache: "no-store", headers, signal: AbortSignal.timeout(25000) });
      if (response.status === 404) { setLocal(false); return; }
      if (!response.ok) throw Error();
      const reading=await response.json();
      setData(reading);
      if (reading.daily) onMeter(reading.daily);
      setNow(Date.now());
      setError("");
    } catch {
      setData(undefined);
      setError(action ? "Control state unconfirmed. Refresh to check." :
        "Limits unavailable. Check your Codex sign-in and local server. Jobs require a fresh reading.");
    } finally {
      loading.current = false;
      setBusy(false);
    }
  }, [onMeter]);

  useEffect(() => {
    if (!["127.0.0.1", "localhost"].includes(location.hostname)) return;
    setLocal(true);
    void refresh();
  }, [refresh]);

  useEffect(() => {
    if (!local) return;
    const update = () => {
      setNow(Date.now());
      if (!document.hidden) void refresh();
    };
    const tick = setInterval(() => setNow(Date.now()), 1000);
    const poll = setInterval(update, 30000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(tick);
      clearInterval(poll);
      document.removeEventListener("visibilitychange", update);
    };
  }, [local, refresh]);

  if (!local) return null;
  const fresh = data && now >= data.checked && now - data.checked <= policy.maxAgeMs &&
    keys.every(k => data.windows[k].reset > now);
  const status = fresh ? data : undefined;
  const recovery = status && keys.some(k => status.windows[k].recovery);
  const credits = status?.credits;
  const state = !status ? "Checking" : status.paused ? "Paused" : status.active ? "Occupied" :
    status.reason ? "On hold" : credits?.fallback ? "Credits" : recovery ? "Recovery" : "Ready";

  return (
    <>
    <section className="panel allowance" aria-label="Live Codex allowance">
      <div className="controlHeader">
        <div>
          <p className="label">Codex Plus · Local only</p>
          <h2>Live allowance</h2>
        </div>
        <div className="actions">
          <button onClick={() => refresh()} disabled={busy} aria-label="Refresh allowance">
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
              <path d="M21 3v6h-6M3 21v-6h6M21 9A9.5 9.5 0 0 0 4 6M3 15a9.5 9.5 0 0 0 17 3"/>
            </svg>
          </button>
          <button disabled={busy || !data} onClick={() => refresh(data?.paused ? "resume" : "pause")}>
            {data?.paused ? "Resume jobs" : "Pause new jobs"}
          </button>
        </div>
      </div>
      {status ? <div className="limits">
        {keys.map(key => {
          const w = status.windows[key];
          return <div className="limit" key={key}>
            <div className="limitTitle">
              <h3>{key === "fiveHour" ? "Five-hour" : "Weekly"}</h3>
              <span>{points(w.used)} used</span>
            </div>
            <div className="remaining"><strong>{points(100 - w.used)}</strong> left on account</div>
            <div className="meter" aria-hidden="true"><i style={{ width: points(100 - w.used) }}/></div>
            <div className="reset">Resets in {countdown(w.reset - now)} <span>{date.format(w.reset)}</span></div>
            <div className="budgetLine">Genealogy estimate <b>{Number(w.charged.toFixed(2))} pts</b></div>
            <div className="budgetLine">{w.recovery ? "Genealogy with recovery" : "Genealogy remaining"} <b>{Number(w.available.toFixed(2))} pts</b></div>
          </div>;
        })}
        <div className="limit allocation">
          <div className="limitTitle">
            <h3>Genealogy budget</h3>
            <span role="status" className={"pill " + (status.reason ? "estimated" : "exact")}>{state}</span>
          </div>
          <div className="split" aria-hidden="true">
            <i style={{width: policy.genealogy + "%"}}/><i style={{width: policy.projects + "%"}}/><i/>
          </div>
          <div className="shares">
            <span><b>{policy.genealogy}%</b>Genealogy</span>
            <span><b>{policy.projects}%</b>Other projects</span>
            <span><b>{policy.reserve}%</b>Reserve</span>
          </div>
          <p>{status.reason || (credits?.fallback ? "Purchased credits cover exhausted windows. Other limits still apply." :
            recovery ? "Unused project capacity is available only in windows resetting within 30 minutes." :
            "Jobs must fit both windows. After five minutes, fresh readings can reduce estimates. Unused project points open in the last 30 minutes.")}</p>
        </div>
      </div> : <p className="limit" role="status">{error || "Checking both allowance windows…"}</p>}
      {credits && <div className="limit">
        <div className="limitTitle">
          <h3>Purchased Codex credits</h3>
          <span>{credits.balance?.toFixed(2) ?? "Unknown"} on account</span>
        </div>
        <div className="budgetLine">Available for genealogy <b>{credits.available.toFixed(2)} credits</b></div>
        <div className="budgetLine">Estimated use · In progress <b>{credits.charged.toFixed(2)} · {credits.pending.toFixed(2)}</b></div>
        <div className="shares">
          <span><b>{credits.genealogy.toFixed(2)}</b>Genealogy</span>
          <span><b>{credits.projects.toFixed(2)}</b>Other projects</span>
          <span><b>{credits.reserve.toFixed(2)}</b>Reserve</span>
        </div>
        <p className="reset">{credits.enabled ? `Includes a ${credits.margin.toFixed(2)} credit safety margin. Each paid job reserves ${credits.perJob} credits.` : "Credit use disabled."} No automatic purchases.</p>
      </div>}
      <div className="controlFoot">
        <span>Includes a {policy.margin}-point safety margin. Pausing lets the current job finish.</span>
        {status && <span>Checked {new Date(status.checked).toLocaleTimeString()} · Updates every 30s</span>}
      </div>
    </section>
    <Genealogy status={status} />
    </>
  );
}
