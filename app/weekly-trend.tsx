"use client";

import { useState } from "react";

type Week = { week: string; total: number };
const dates = new Intl.DateTimeFormat("en-US", {
  timeZone: "UTC", month: "short", day: "numeric", year: "numeric",
});

function weekLabel(week: string) {
  const start = new Date(week + "T00:00:00Z");
  return dates.formatRange(start, new Date(start.getTime() + 6 * 86400000));
}

export default function WeeklyTrend({ weeks }: { weeks: Week[] }) {
  const [selected, setSelected] = useState<number>();
  if (!weeks.length) return <p className="trend">No weeks in this range.</p>;
  const last = weeks.length - 1;
  const max = Math.max(1, ...weeks.map(w => w.total));
  const points = weeks.map(({total}, i) => ({
    x: last ? 30 + 660 * i / last : 360,
    y: 225 - 190 * Math.log1p(total) / Math.log1p(max),
  }));
  const index = Math.min(last, selected ?? last);
  const point = points[index];
  const week = weeks[index];
  const label = weekLabel(week.week);
  const value = week.total.toLocaleString("en-US") + " tokens";
  function pick(event: React.PointerEvent<HTMLDivElement>) {
    const box = event.currentTarget.getBoundingClientRect();
    const x = 720 * (event.clientX - box.left) / box.width;
    setSelected(Math.max(0, Math.min(last, Math.round((x - 30) / 660 * last))));
  }
  return <div className="trend">
    <div className="trendPlot" role="slider" aria-label="Weekly token burn trend line"
      aria-valuemin={0} aria-valuemax={last} aria-valuenow={index}
      aria-valuetext={label + ", " + value} tabIndex={0}
      onPointerMove={pick} onPointerDown={pick}
      onPointerLeave={e => { if (e.pointerType === "mouse") setSelected(undefined); }}
      onFocus={() => setSelected(i => i ?? last)} onBlur={() => setSelected(undefined)}
      onKeyDown={e => {
        switch (e.key) {
          case "ArrowLeft": case "ArrowDown": setSelected(Math.max(0,index-1)); break;
          case "ArrowRight": case "ArrowUp": setSelected(Math.min(last,index+1)); break;
          case "Home": setSelected(0); break;
          case "End": setSelected(last); break;
          case "Escape": setSelected(undefined); break;
          default: return;
        }
        e.preventDefault();
      }}>
      <svg viewBox="0 0 720 260" aria-hidden="true">
        <path d="M30 40H690M30 120H690M30 200H690" stroke="rgba(240,236,228,0.12)" />
        <polyline points={points.map(p=>p.x+","+p.y).join(" ")} fill="none" stroke="var(--accent)" strokeWidth="5" strokeLinecap="round" />
        {selected!==undefined && <line x1={point.x} x2={point.x} y1="12" y2="248" stroke="var(--muted)" strokeDasharray="5 5" />}
        {(selected!==undefined || !last) && <circle cx={point.x} cy={point.y} r="8" fill="var(--accent)" stroke="var(--ink)" strokeWidth="3"/>}
      </svg>
      {selected!==undefined && <div className="trendTip" aria-hidden="true"
        style={{left:"clamp(0px, calc("+point.x/7.2+"% - 96px), 100% - 192px)", [point.y>130?"top":"bottom"]:0}}>
        <span>{label}</span>
        <strong>{value}</strong>
      </div>}
    </div>
  </div>;
}
