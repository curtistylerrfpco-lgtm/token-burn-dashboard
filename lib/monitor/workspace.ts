import type { Workspace } from "../genealogy/model.ts";

export type ReadOnlyWorkspace = Pick<Workspace,"people"|"tasks"|"evidence"|"journal">;

// Explicit column allowlist. Keep worker inputs, drafts and local controls off the wire.
export function readingCopy({people,tasks,evidence,journal}:Workspace):ReadOnlyWorkspace {
  return {
    people:people.map(({id,name,notes})=>({id,name,notes})),
    tasks:tasks.map(({id,person,question,priority,fiveHour,weekly,state})=>
      ({id,person,question,priority,fiveHour,weekly,state})),
    evidence:evidence.map(({id,person,relative,kind,date,place,details,confidence,citation})=>
      ({id,person,relative,kind,date,place,details,confidence,citation})),
    journal:journal.map(({id,person,task,question,summary,outcome,created,fiveHour,weekly})=>
      ({id,person,task,question,summary,outcome,created,fiveHour,weekly})),
  };
}

export async function unpackWorkspace(raw:unknown) {
  const value = raw as {packed:string;published:number};
  if (!Number.isSafeInteger(value?.published) || typeof value.packed!=="string" || value.packed.length>2_000_000)
    throw Error("No workspace available");
  const bytes=Uint8Array.from(atob(value.packed),c=>c.charCodeAt(0));
  const stream=new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const reader=stream.getReader();
  const decoder=new TextDecoder();
  let text="", size=0;
  for (;;) {
    const block=await reader.read();
    if(block.done) break;
    size+=block.value.byteLength;
    if(size>12_000_000) {
      await reader.cancel();
      throw Error("Workspace too large");
    }
    text+=decoder.decode(block.value,{stream:true});
  }
  const data=JSON.parse(text+decoder.decode());
  if(data?.version!==1 || ![data.people,data.tasks,data.evidence,data.journal].every(Array.isArray))
    throw Error("Invalid workspace");
  return {data:readingCopy(data),published:value.published};
}

export function searchable(value:string) {
  return value.normalize("NFD").replace(/\p{M}/gu,"").toLowerCase().replace(/[’']/g,"");
}

export function matchesTerms(search:string, ...parts:unknown[]) {
  const full=searchable(parts.join(" "));
  return searchable(search).trim().split(/\s+/).every(term=>full.includes(term));
}
