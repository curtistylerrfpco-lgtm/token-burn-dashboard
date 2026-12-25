import type { Snapshot } from "../lib/monitor/snapshot";
import { keys, policy } from "../lib/budget/policy";
import PurchasedCredits from "./purchased-credits";

export const format = (time: number) => new Date(time).toLocaleString(undefined, {
  month: "short", day: "numeric", hour: "numeric", minute: "2-digit",
});
const percent = (n: number) => Number(n.toFixed(2)) + "%";

const money = (micros: number, decimals = 6) => "$" + (micros / 1e6).toFixed(decimals);
function countdown(ms: number) {
  const minutes = Math.ceil(ms / 60_000);
  const days = Math.floor(minutes / 1440);
  const hours = Math.floor(minutes / 60) % 24;
  if (minutes <= 0) return "Checking reset";
  return [days && days + "d", hours && hours + "h", minutes % 60 + "m"].filter(Boolean).join(" ");
}

export default function MonitorCards({data, stale, now}: {data: Snapshot; stale: boolean; now: number}) {
  const worker = data.worker;
  const late = !!worker?.next && now > worker.next + 120000;
  const month = new Date(data.synced).toLocaleDateString("en-US", {month:"long",timeZone:"UTC"});
  return <>
    <div className="limits">
      {keys.map(key => {
        const w = data.windows?.[key];
        return <div className="limit" key={key}>
          <h3>{key === "fiveHour" ? "Five-hour" : "Weekly"} allowance</h3>
          {w ? <>
            <div className="remaining"><strong>{percent(100 - w.used)}</strong> {stale ? "left at last sync" : "left on account"}</div>
            <div className="meter"><i style={{ width: percent(100 - w.used) }} /></div>
            <div className="reset">Reset · {format(w.reset)} {!stale && <span>{countdown(w.reset-now)}</span>}</div>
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
    </div>
    <PurchasedCredits credits={data.credits} stale={stale} />
    {!worker ? <section className="workerMonitor limit">
      <h3>OpenClaw · Gemini</h3>
      <p>Waiting for the genealogy worker’s usage figures.</p>
    </section> : <section aria-label="OpenClaw activity" className="workerMonitor">
      <div className="limits">
        <div className="limit">
          <h3>OpenClaw · Gemini</h3>
          <div className="workerNumber"><strong>{worker.tokens.toLocaleString("en-US")}</strong> exact tokens</div>
          <div className="budgetLine">{month} usage <b>{money(worker.micros)} / {money(worker.limit,2)}</b></div>
          <div className="meter" aria-hidden="true"><i style={{width:percent(worker.limit > 0 ? Math.min(100,worker.micros/worker.limit*100) : 0)}}/></div>
          <div className="budgetLine">Remaining <b>{money(Math.max(0,worker.limit-worker.micros))}</b></div>
          <p className="workerNote">Genealogy only · Estimated USD before credits, including reservations. Budget resets monthly in UTC.</p>
        </div>
        <div className="limit">
          <h3>Archive searches</h3>
          <div className="budgetLine">Queued <b>{worker.searches}</b></div>
          <div className="budgetLine">Completed <b>{worker.completed}</b></div>
          <div className="budgetLine">Excerpts waiting <b>{worker.pending}</b></div>
          <div className="budgetLine">Drafts for review <b>{worker.drafts}</b></div>
          {!!worker.failed && <div className="budgetLine">Failed searches <b>{worker.failed}</b></div>}
        </div>
        <div className="limit allocation">
          <h3>Gemini worker</h3>
          <b className="workerState">{stale ? "Last known · " : late ? "Update overdue · " : ""}{worker.state}</b>
          <div className="budgetLine">Last check <b>{worker.last ? format(worker.last) : "—"}</b></div>
          <div className="budgetLine">Next check <b>{worker.next && !late && !stale ? format(worker.next) : "—"}</b></div>
          {worker.state === "Monthly limit" && worker.reservation > 0 &&
            <p className="workerNote">Each new job needs {money(worker.reservation,2)} available. The remaining budget is too low to start another job.</p>}
        </div>
      </div>
    </section>}
  </>;
}
