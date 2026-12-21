"use client";

import type { Status } from "../lib/budget/policy";
import type { Workspace } from "../lib/genealogy/model";

const dollars = (micros:number) => "$" + (micros / 1_000_000).toFixed(6);

export default function GeminiPanel({data, busy, status, save}:{
  data:Workspace; busy:boolean; status?:Status;
  save:(payload:Record<string,unknown>)=>Promise<boolean | undefined>;
}) {
  const {jobs, searches, month, micros, limit, tokens, enabled} = data.gemini;
  const pending=jobs.filter(j=>j.state==="pending");
  const review=jobs.filter(j=>j.state==="review");
  const issue=jobs.find(j=>j.state==="failed");
  const running=jobs.some(j=>j.state==="running") || searches.some(s=>s.state==="running");
  const queued=data.tasks.filter(t=>t.state==="queued");
  const waiting=searches.filter(s=>s.state==="pending").length;
  const questions=queued.map(t=><option key={t.id} value={t.id}>#{t.id} · {t.question.slice(0,62)}</option>);
  const label=!enabled ? "Off" : issue ? "Check failed call" : running ? "Processing" :
    !status ? "Waiting for limits" : status.paused ? "Paused" : status.active ? "Worker busy" :
    status.reason && !["Five-hour budget exhausted","Weekly budget exhausted"].includes(status.reason) ? status.reason :
    micros+10000>limit ? "Monthly limit" : pending.length || waiting ? "Waiting for worker" : "Idle";
  return <details className="gemini">
    <summary>OpenClaw · Gemini <span>{label} · {waiting} searches queued · {pending.length} excerpts pending · {review.length} to review</span>
      <strong>{dollars(micros)} / ${limit/1e6}</strong></summary>
    <div className="researchBody">
      <div>
        <h3>Monthly usage · {month} UTC</h3>
        <progress aria-label="Gemini cost reserved or spent" max={limit} value={Math.min(limit,micros)}/>
        <p><b>{tokens.toLocaleString()} exact tokens</b> · estimated costs before credits, including reservations. Other apps and your Google balance are excluded.</p>
        <button disabled={busy} onClick={()=>save({action:"geminiSwitch",enabled:!enabled})}>
          {enabled?"Disable Gemini":"Enable Gemini"}</button>
        <form onSubmit={async e=>{
          e.preventDefault();
          const form=e.currentTarget;
          const f=new FormData(form);
          const [archive,region,kind]=String(f.get("index")).split("|");
          if(await save({action:"archiveSearch",task:Number(f.get("task")),archive,region,kind,
            first:f.get("first"),last:f.get("last"),start:Number(f.get("start")),end:Number(f.get("end")),
            confirmed:f.has("confirmed")})) form.reset();
        }}>
          <h3>Search a public archive</h3>
          <label>Queued question<select name="task" defaultValue="" required>
            <option value="">Choose a question</option>{questions}
          </select></label>
          <label>Index<select name="index">
            <option value="nl|Netherlands|birth">Open Archives · Dutch births</option>
            {["Victoria","Cape Breton"].flatMap(region=>["birth","marriage","death"].map(kind=>
              <option key={region+kind} value={"ns|"+region+"|"+kind}>Nova Scotia · {region} · {kind}</option>))}
          </select></label>
          <div className="estimates">
            <label>Given name<input name="first" required minLength={2} maxLength={46}/></label>
            <label>Surname<input name="last" required minLength={2} maxLength={46}/></label>
            <label>From year<input name="start" type="number" required min={1800} max={1905}/></label>
            <label>Through year<input name="end" type="number" required min={1800} max={1905}/></label>
          </div>
          <p>Up to ten years per search. The archive receives these historical search terms. Up to three eligible public index records can go to Gemini automatically.</p>
          <label className="confirm"><input type="checkbox" name="confirmed" required/>These names are public and belong to deceased people.</label>
          <button className="primary" disabled={busy || !queued.length}>Queue archive search</button>
        </form>
        <form onSubmit={async e=>{
          e.preventDefault();
          const form=e.currentTarget;
          const f=new FormData(form);
          if(await save({action:"excerpt",task:Number(f.get("task")),source:f.get("source"),
            excerpt:f.get("excerpt"),confirmed:f.has("confirmed")})) form.reset();
        }}>
          <h3>Approve a public excerpt</h3>
          <label>Queued question<select name="task" defaultValue="" required>
            <option value="">Choose a question</option>
            {questions}
          </select></label>
          <label>Source URL · stays local<input type="url" name="source" placeholder="https://" required maxLength={1000}/></label>
          <label>Text to send to Google<textarea name="excerpt" required maxLength={4000} placeholder="Public record dated 1905 or earlier"/></label>
          <label className="confirm"><input type="checkbox" name="confirmed" required/>I reviewed this public excerpt. It contains no living people or private details.</label>
          <p>Approved text can run during a Codex budget hold. Manual pause stops new calls. No question, family notes or source link is sent.</p>
          <button className="primary" disabled={busy || !queued.length}>Approve for Gemini</button>
        </form>
      </div>
      <div className="researchList">
        <h3>Archive searches</h3>
        {!searches.length && <p>No searches queued yet.</p>}
        <div className="records archiveHistory">{searches.map(s=><article key={s.id}>
          <small>Question #{s.task} · {s.region} · {s.kind} · {s.start}–{s.end}</small>
          <h4>{s.first} {s.last} · {s.state}</h4>
          {s.state==="complete" && <p>{s.found} index hits · {s.added} new excerpts</p>}
          {s.message && <p>{s.message}</p>}
          {s.state==="pending" && <>
            {!queued.some(t=>t.id===s.task) && <p>Parent question is not queued.</p>}
            <button disabled={busy} onClick={()=>save({action:"cancelSearch",id:s.id})}>Cancel search</button>
          </>}
        </article>)}</div>
        <h3>Source review &amp; call history</h3>
        <p>Compare each draft with the original before saving evidence. Reviewing a draft never changes the tree.</p>
        {issue && <p role="alert">New calls are on hold until you review the failed call.</p>}
        {!jobs.length && <p>No excerpts submitted yet.</p>}
        <div className="records">{jobs.map(j=><article key={j.id}>
          <small>#{j.id} · {j.state} {j.task && "· Question #"+j.task} {j.started && "· "+new Date(j.started).toLocaleString()}</small>
          <h4>{/^https:\/\/(www\.openarchieven\.nl|archives\.novascotia\.ca)\//.test(j.source)
            ? <a href={j.source} target="_blank" rel="noreferrer">{j.source}</a> : j.source}</h4>
          {j.task && j.state==="pending" && !queued.some(t=>t.id===j.task) && <p>Parent question is no longer queued. This excerpt will not run.</p>}
          <p>{j.excerpt}</p>
          {j.result && <pre>{j.result}</pre>}
          {j.started && <small>{j.input===null ? "Reserved" : j.input+" in · "+j.output+" out"} · {dollars(j.micros)}</small>}
          {j.state==="pending" && <button disabled={busy} onClick={()=>save({action:"excerptState",id:j.id,state:"cancelled"})}>Cancel excerpt</button>}
          {["review","failed"].includes(j.state) && <form onSubmit={e=>{
            e.preventDefault();
            void save({action:"excerptState",id:j.id,state:"reviewed",summary:new FormData(e.currentTarget).get("summary")});
          }}>
            {j.task && <label>Review note for journal<input name="summary" required maxLength={3500}/></label>}
            <button disabled={busy}>{j.state==="failed"?"Acknowledge and release hold":"Mark reviewed"}</button>
          </form>}
        </article>)}</div>
      </div>
    </div>
  </details>;
}
