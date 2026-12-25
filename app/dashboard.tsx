"use client";

import { useEffect, useMemo, useState } from "react";
import Allowance from "./allowance";

import type { BurnRow } from "../lib/burn-data";
import { mergeWorkerDays, openClawSplit, sourceColumns, sumSource } from "../lib/burn-data";
import WeeklyTrend from "./weekly-trend";
import { getWindowRows, type WindowKey, windows } from "../lib/date-windows";
import {
  fermiScale,
  formatTokens,
  logHeatLevel,
  movingAverage7,
  sumTokens,
  weeklyTotals,
} from "../lib/token-math";

export default function TokenBurnDashboard({ rows: initialRows, updated: initialDate, monitor, daily }: {
  rows: BurnRow[]; updated: string; monitor?: React.ReactNode; daily?:Record<string,number>;
}) {
  const [windowKey, setWindowKey] = useState<WindowKey>("180");
  const [history, setHistory] = useState<{ rows: BurnRow[]; updated: string }>();
  const [failed, setFailed] = useState(false);
  const local = !monitor;
  useEffect(() => {
    if (!local) return;
    let disposed = false, busy = false;
    async function refresh() {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const response = await fetch("/api/history", { cache:"no-store", headers:{"x-token-burn":"dashboard"},
          signal:AbortSignal.timeout(50_000) });
        if (!response.ok) throw Error();
        const data = await response.json();
        if (!disposed) { setHistory(data); setFailed(false); }
      } catch {
        if (!disposed) setFailed(true);
      } finally { busy = false; }
    }
    void refresh();
    const timer = setInterval(refresh, 15 * 60_000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      disposed = true;
      clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [local]);
  const rows = history?.rows ?? initialRows;
  const updated = history ? history.updated.slice(0,16).replace("T"," ") + " ET" : initialDate;
  const [localDays,setLocalDays]=useState<Record<string,number>>({});
  const selectedRows = useMemo(() => getWindowRows(mergeWorkerDays(rows,daily??localDays),windowKey),
    [rows,daily,localDays,windowKey]);
  const meterDate=Object.keys(daily??localDays).sort().at(-1);
  const total = sumTokens(selectedRows);
  const maxDay = Math.max(...selectedRows.map((row) => row.total), 0);
  const peakDay = selectedRows.reduce(
    (peak, row) => (row.total > peak.total ? row : peak),
    selectedRows[0] || rows[0],
  );
  const lastAverage =
    selectedRows.length > 0 ? movingAverage7(selectedRows, selectedRows.length - 1) : 0;
  const drivers = buildDriverRows(selectedRows, total);
  const weekly = weeklyTotals(selectedRows);
  const split = openClawSplit(selectedRows);
  const sourceTotal = sourceColumns.reduce((sum, source) => sum + sumSource(selectedRows, source.key), 0);
  const tableRows = selectedRows.slice(-30).reverse();

  return (
    <main className="page">
      <header className="masthead">
        <svg width="32" height="32" viewBox="0 0 32 32" fill="currentColor" aria-hidden="true">
          <rect x="1" y="16" width="6" height="14" rx="2"/>
          <rect x="12" y="3" width="6" height="27" rx="2"/>
          <rect x="23" y="10" width="6" height="20" rx="2"/>
        </svg>
        <h1>Token Burn Dashboard</h1>
      </header>
      {monitor ?? <Allowance onMeter={setLocalDays} />}
      <section className="hero">
        <div>
          <p className="eyebrow">{failed ? "Refresh failed · Last update" : local && !history ? "Refreshing history · Saved" : "History updated"} {updated}</p>
          <h2>Usage history</h2>
        </div>
        <div className="range" aria-label="Select time range">
          {windows.map((windowOption) => (
            <button
              key={windowOption.key}
              type="button"
              aria-pressed={windowKey === windowOption.key}
              onClick={() => setWindowKey(windowOption.key)}
            >
              {windowOption.label}
            </button>
          ))}
        </div>
      </section>

      <section className="stats" aria-label="Token burn summary">
        <Metric label="Total burn" value={formatTokens(total)} note="selected window" />
        <Metric label="Peak day" value={formatTokens(peakDay?.total || 0)} note={peakDay?.date || "n/a"} />
        <Metric label="7d average" value={formatTokens(lastAverage)} note="moving average" />
        <Metric label="Active days" value={`${selectedRows.length}`} note="rows in view" />
      </section>

      <section className="grid">
        <Panel
          label="Daily burn"
          title="Heatmap"
          note="Log color scale so quiet days and spikes can share one surface."
        >
          <div className="heatmap" aria-label="Daily token burn heatmap">
            {selectedRows.map((row) => (
              <span
                key={row.date}
                className={`cell heat${logHeatLevel(row.total, maxDay)}`}
                title={`${row.date}: ${formatTokens(row.total)} tokens, ${row.driver}`}
              />
            ))}
          </div>
          <div className="legend" aria-hidden>
            <span>less</span>
            {[0, 1, 2, 3, 4, 5].map((level) => (
              <i key={level} className={`heat${level}`} />
            ))}
            <span>more</span>
          </div>
        </Panel>

        <Panel
          label="Weekly trend"
          title="Log-scaled trend"
          note="Hover, tap or use the arrow keys to see weekly totals."
        >
          <WeeklyTrend key={windowKey} weeks={weekly} />
        </Panel>
      </section>

      <section className="grid">
        <Panel
          label={"Source split · " + (windowKey === "all" ? "All time" : windowKey + " days")}
          title="Exact beside estimated"
          note="Exact values use recorded token counts. Export estimates use visible text."
        >
          <div className="sourceGrid">
            {sourceColumns.map((source) => {
              const value = sumSource(selectedRows, source.key);
              const share = sourceTotal ? Math.round((value / sourceTotal) * 100) : 0;
              return (
                <div key={source.key} className="source">
                  <span className={`pill ${source.fidelity}`}>{source.fidelity}</span>
                  <strong>{source.key==="gemini_openclaw_tokens" ? value.toLocaleString("en-US") : formatTokens(value)}</strong>
                  <span className="muted">
                    {source.label} / {share===0 && value>0 ? "<1" : share}%
                  </span>
                  {source.key==="gemini_openclaw_tokens" && <div className="tokenSplit">
                    <span>OpenClaw sessions <b>{split.sessions.toLocaleString("en-US")}</b></span>
                    <span>Genealogy worker <b>{split.worker.toLocaleString("en-US")}</b></span>
                  </div>}
                </div>
              );
            })}
          </div>
          <p className="footerNote sourceNote">
            {failed ? "Refresh failed. Showing history from " : local && !history ? "Refreshing saved history from " : "History refreshed "}{updated}.
            {local && " Updates every 15 minutes while visible."}
            {meterDate && <> Latest worker usage recorded {meterDate}.</>}
            {" "}Codex totals use each thread’s last update date.
          </p>
        </Panel>

        <Panel
          label="Drivers"
          title="What is burning tokens"
          note="Keep driver labels boring and consistent: shipping, research, review, video, admin."
        >
          <div className="driverGrid">
            {drivers.map((driver) => (
              <div key={driver.label} className="driver">
                <strong>{driver.label}</strong>
                <span className="track">
                  <i style={{ width: `${driver.share}%` }} />
                </span>
                <span>{driver.share}%</span>
              </div>
            ))}
          </div>
        </Panel>
      </section>

      <section className="grid">
        <Panel
          label="Scale equivalents"
          title="Make the number human"
          note="Approximate comparisons are useful only when the math stays visible."
        >
          <div className="equivalents">
            {fermiScale(total).map((item) => (
              <div key={item.label} className="equivalent">
                <span className="muted">{item.label}</span>
                <strong>{item.value}</strong>
                <span>{item.note}</span>
              </div>
            ))}
          </div>
        </Panel>

        <Panel
          label="Peak day"
          title={peakDay?.driver || "No data"}
          note={peakDay?.evidence || "Add evidence notes to explain why a day spiked."}
        >
          <div className="sourceGrid peakDay">
            <Metric label="Date" value={peakDay?.date || "n/a"} note="local bucket" />
            <Metric label="Burn" value={formatTokens(peakDay?.total || 0)} note="all sources" />
          </div>
        </Panel>
      </section>

      <section className="panel">
        <div className="panelHeader">
          <div>
            <p className="label">Moving-average table</p>
            <h2>Last 30 days</h2>
          </div>
          <p>Exact and estimated columns stay separate.</p>
        </div>
        <div className="tableWrap">
          <table className="table">
            <thead>
              <tr>
                <th>Date</th>
                <th>Total</th>
                <th>7d avg</th>
                <th>Codex exact</th>
                <th>Gemini/OpenClaw exact</th>
                <th>Gemini export est.</th>
                <th>ChatGPT est.</th>
                <th>Driver</th>
              </tr>
            </thead>
            <tbody>
              {tableRows.map((row) => {
                const originalIndex = selectedRows.findIndex((candidate) => candidate.date === row.date);
                return (
                  <tr key={row.date}>
                    <td>
                      <strong>{row.date}</strong>
                    </td>
                    <td>{formatTokens(row.total)}</td>
                    <td>{formatTokens(movingAverage7(selectedRows, originalIndex))}</td>
                    <td>{row.date>updated ? "Pending" : formatTokens(row.codex_tokens)}</td>
                    <td>{row.gemini_openclaw_tokens.toLocaleString("en-US")}</td>
                    <td>{formatTokens(row.gemini_export_est)}</td>
                    <td>{formatTokens(row.chatgpt_est)}</td>
                    <td>{row.driver}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>


    </main>
  );
}

function Metric({ label, value, note }: { label: string; value: string; note: string }) {
  return (
    <div className="stat">
      <span className="label">{label}</span>
      <strong>{value}</strong>
      <span>{note}</span>
    </div>
  );
}

function Panel({
  label,
  title,
  note,
  children,
}: {
  label: string;
  title: string;
  note: string;
  children: React.ReactNode;
}) {
  return (
    <article className="panel">
      <div className="panelHeader">
        <div>
          <p className="label">{label}</p>
          <h2>{title}</h2>
        </div>
        <p>{note}</p>
      </div>
      {children}
    </article>
  );
}

function buildDriverRows(selectedRows: BurnRow[], total: number) {
  const totals = new Map<string, number>();

  for (const row of selectedRows) {
    totals.set(row.driver, (totals.get(row.driver) || 0) + row.total);
  }

  return Array.from(totals, ([label, value]) => ({
    label,
    value,
    share: total ? Math.round((value / total) * 100) : 0,
  }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);
}
