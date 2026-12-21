"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { apikey, endpoint } from "../lib/monitor/config";
import { matchesTerms, unpackWorkspace, type ReadOnlyWorkspace } from "../lib/monitor/workspace";

type Session = { getToken:()=>Promise<string | undefined> };
const tabs = ["Queue","People","Evidence","Journal"] as const;
type Tab = typeof tabs[number];
const date = (n:number) => new Date(n).toLocaleString(undefined,{dateStyle:"medium",timeStyle:"short"});

export default function RemoteWorkspace({ getToken }:Session) {
  const [open,setOpen]=useState(false);
  return <section className="panel genealogy remoteWorkspace" aria-label="Genealogy research">
    <div className="controlHeader">
      <div>
        <p className="label">Private workspace · Read only</p>
        <h2>Genealogy research</h2>
      </div>
      <button type="button" aria-expanded={open} aria-controls="workspaceViewer"
        onClick={()=>setOpen(!open)}>{open?"Hide workspace":"Open workspace"}</button>
    </div>
    <div id="workspaceViewer">{open && <Viewer getToken={getToken}/>}</div>
  </section>;
}

function Viewer({getToken}:Session) {
  const [copy,setCopy]=useState<Awaited<ReturnType<typeof unpackWorkspace>>>();
  const [loading,setLoading]=useState(true);
  const [error,setError]=useState("");
  const current=useRef<AbortController|null>(null);
  const load=useCallback(async()=>{
    if (current.current) return;
    const request=new AbortController();
    current.current=request;
    setLoading(true);
    try {
      const token=await getToken();
      if (!token || request.signal.aborted) throw Error();
      const response=await fetch(endpoint+"/rest/v1/rpc/token_burn_read_workspace",{
        method:"POST",headers:{apikey,Authorization:"Bearer "+token,"Content-Type":"application/json"},
        body:"{}",cache:"no-store",referrerPolicy:"no-referrer",redirect:"error",
        signal:AbortSignal.any([request.signal,AbortSignal.timeout(15000)])
      });
      if (!response.ok) throw Error();
      const value=await unpackWorkspace(await response.json());
      if (request.signal.aborted) return;
      setCopy(value);
      setError("");
    } catch {
      if (!request.signal.aborted) {
        setCopy(undefined);
        setError("Unable to open the private copy. Check your session and the local sync task, then retry.");
      }
    } finally {
      if (current.current===request) {current.current=null;setLoading(false);}
    }
  },[getToken]);

  useEffect(()=>{
    void load();
    const timer=setInterval(()=>{if(!document.hidden) void load();},120000);
    return ()=>{clearInterval(timer);current.current?.abort();current.current=null;};
  },[load]);

  return <>
    <div className="controlFoot">
      <span role="status">{copy ? "Copy saved "+date(copy.published) : loading ? "Opening private records…" : "Workspace unavailable"}</span>
      <button onClick={load} disabled={loading}>{loading?"Loading…":error?"Retry":"Refresh"}</button>
    </div>
    {error && <p className="limit" role="alert">{error}</p>}
    {copy && <Records data={copy.data}/>}
  </>;
}

function Source({text}:{text:string}) {
  return <p className="sourceRef">Source · {text.split(/(https?:\/\/[^\s<>"]+)/gi).map((part,i)=>
    i%2 ? <a key={i} href={part} rel="noreferrer noopener" target="_blank">Open source ↗</a> : part)}</p>;
}

function Records({data}:{data:ReadOnlyWorkspace}) {
  const [tab,setTab]=useState<Tab>("Queue");
  const [text,setText]=useState("");
  const [person,setPerson]=useState("");
  const [type,setType]=useState("");
  const [limit,setLimit]=useState(40);
  const {people,tasks,evidence,journal}=data;
  const names=new Map(people.map(p=>[p.id,p.name]));
  const name=(n:number)=>names.get(n) || "Person #"+n;
  const counts={Queue:tasks.length,People:people.length,Evidence:evidence.length,Journal:journal.length};
  const filterLabel={Queue:"Status",Evidence:"Record type",People:"",Journal:"Outcome"}[tab];
  const options=Array.from(new Set(tab==="Queue" ? tasks.map(t=>t.state) :
    tab==="Evidence" ? evidence.map(e=>e.kind) : journal.map(j=>j.outcome))).sort();
  const filter=(subject:number,relative:number|null,kind:string,...parts:unknown[]) =>
    (!person || Number(person)===subject || Number(person)===relative) &&
    (!type || type===kind) && matchesTerms(text,name(subject),relative?name(relative):"",kind,...parts);

  function select(t:Tab,id?:number) {
    setTab(t);setText("");setLimit(40);setType("");setPerson(id ? String(id) : "");
  }
  const visible=tab==="People" ? people.filter(p=>filter(p.id,null,"",p.id,p.notes)).map(p=>
    <article key={p.id}><h4>{p.name}</h4>{p.notes && <p>{p.notes}</p>}
      <div className="researchButtons">
        <button onClick={()=>select("Evidence",p.id)}>Evidence · {evidence.filter(e=>e.person===p.id||e.relative===p.id).length}</button>
        <button onClick={()=>select("Queue",p.id)}>Questions · {tasks.filter(t=>t.person===p.id).length}</button>
        <button onClick={()=>select("Journal",p.id)}>Journal · {journal.filter(j=>j.person===p.id).length}</button>
      </div>
    </article>) :
    tab==="Queue" ? [...tasks].sort((a,b)=>Number(b.state==="queued")-Number(a.state==="queued"))
      .filter(t=>filter(t.person,null,t.state,t.question,t.priority,"#"+t.id)).map(t=>
      <article key={t.id}>
        <small>#{t.id} · {t.priority} · {t.state} · {name(t.person)}</small>
        <h4>{t.question}</h4>
        <p>{t.fiveHour} five-hour points · {t.weekly} weekly points</p>
      </article>) :
    tab==="Evidence" ? evidence.filter(e=>filter(e.person,e.relative,e.kind,e.confidence,e.citation,e.details,e.date,e.place)).map(e=>
      <article key={e.id}>
        <small>{e.confidence} · {e.date} {e.place}</small>
        <h4>{name(e.person)} · {e.kind}{e.relative && " "+name(e.relative)}</h4>
        {e.details && <p>{e.details}</p>}
        <Source text={e.citation}/>
      </article>) :
    journal.filter(j=>filter(j.person,null,j.outcome,j.question,j.summary,date(j.created),j.task?"#"+j.task:"")).map(j=>
      <article key={j.id}>
        <small>{j.outcome} · {date(j.created)}</small>
        <h4>{name(j.person)}{j.task && " · Question #"+j.task}</h4>
        {j.question && <p>{j.question}</p>}<p>{j.summary}</p>
        {j.fiveHour!==null && <small>{j.fiveHour} five-hour points · {j.weekly} weekly points charged</small>}
      </article>);
  return <>
    <div className="researchNav">
      <div className="researchTabs">{tabs.map(t=>
        <button key={t} aria-pressed={t===tab} onClick={()=>select(t)}>{t} <span>{counts[t]}</span></button>)}</div>
    </div>
    <div className="researchBody">
      <div className="viewerFilters">
        <label>Search {tab.toLowerCase()}
          <input type="search" value={text} autoComplete="off" spellCheck={false} placeholder="Name, place or keyword"
            onChange={e=>{setText(e.target.value);setLimit(40);}}/>
        </label>
        {tab!=="People" && <>
          <label>Person<select value={person} onChange={e=>{setPerson(e.target.value);setLimit(40);}}>
            <option value="">Everyone</option>
            {people.map(p=><option key={p.id} value={p.id}>{p.name} · #{p.id}</option>)}
          </select></label>
          <label>{filterLabel}<select value={type} onChange={e=>{setType(e.target.value);setLimit(40);}}>
            <option value="">All</option>
            {options.map(v=><option key={v}>{v}</option>)}
          </select></label>
        </>}
        <button onClick={()=>select(tab)} disabled={!person&&!type&&!text}>Clear filters</button>
        <p>Search stays in this browser. Make changes in the local workspace.</p>
      </div>
      <div key={tab+":"+person+":"+type+":"+text} className="researchList">
        <strong aria-live="polite">{visible.length} of {counts[tab]} · {tab}</strong>
        <div className="records">{visible.slice(0,limit)}
          {visible.length>limit && <button onClick={()=>setLimit(n=>n+40)}>Show more</button>}
        </div>
      </div>
    </div>
  </>;
}
