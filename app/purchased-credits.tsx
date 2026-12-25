import type { Snapshot } from "../lib/monitor/snapshot";

const format = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amount = (n: number) => format.format(n);

export default function PurchasedCredits({ credits: c, stale }: { credits?: Snapshot["credits"]; stale: boolean }) {
  if (!c) return <section className="limit creditStrip">
    <h3>Purchased Codex credits</h3>
    <p>Waiting for a verified balance from your PC.</p>
  </section>;
  return <section className="limit creditStrip" aria-label="Purchased Codex credits">
    <div className="creditSummary">
      <div>
        <h3>Purchased Codex credits</h3>
        <span>{stale ? "Last known amounts" : !c.enabled ? "Credit use disabled" :
          c.fallback ? "Included limit reached" : "Using included allowance"}</span>
      </div>
      <div>Account balance<strong>{amount(c.balance)}</strong></div>
      <div>Available for genealogy<strong>{amount(c.available)}</strong></div>
    </div>
    <details>
      <summary>Details</summary>
      <div className="creditBreakdown">
        <div>
          <h3>Starting balance · {amount(c.initial)}</h3>
          <div className="budgetLine">Genealogy · 65% <b>{amount(c.genealogy)}</b></div>
          <div className="budgetLine">Other projects · 15% <b>{amount(c.projects)}</b></div>
          <div className="budgetLine">Reserve · 20% <b>{amount(c.reserve)}</b></div>
        </div>
        <div>
          <h3>Genealogy budget</h3>
          <div className="budgetLine">Safety margin · 5% <b>{amount(c.margin)}</b></div>
          <div className="budgetLine">Estimated usage <b>{amount(c.charged)}</b></div>
          <div className="budgetLine">Reserved for work in progress <b>{amount(c.pending)}</b></div>
        </div>
      </div>
      <p>Each paid job reserves {amount(c.perJob)} credits. Other account activity can reduce what’s available.
        The controller never buys credits.</p>
    </details>
  </section>;
}
