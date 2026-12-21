import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { readFileSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { family, workspace } from "../lib/genealogy/database.ts";
import { readingCopy } from "../lib/monitor/workspace.ts";
import { endpoint, apikey } from "../lib/monitor/config.ts";

export function packWorkspace(data) {
  const text=JSON.stringify({version:1,...readingCopy(data)});
  if (Buffer.byteLength(text)>12_000_000) throw Error("Workspace size limit");
  const packed=gzipSync(text).toString("base64");
  if (packed.length>2_000_000) throw Error("Workspace size limit");
  return packed;
}

export async function syncWorkspace(device) {
  const packed=packWorkspace(family(workspace));
  const digest=createHash("sha256").update(packed).digest("hex");
  const file=join(homedir(),".token-burn-dashboard","workspace-sync.json");
  let previous;
  try { previous=JSON.parse(readFileSync(file,"utf8")); } catch { /* Initial sync */ }
  if (previous?.digest===digest && Date.now()-previous.synced<86400000) return;
  const res=await fetch(endpoint+"/rest/v1/rpc/token_burn_publish_workspace",{
    method:"POST",redirect:"error",cache:"no-store",signal:AbortSignal.timeout(12000),
    headers:{apikey,"Content-Type":"application/json","x-monitor-device":device},
    body:JSON.stringify({packed})
  });
  if(!res.ok || await res.json()!==true) throw Error("Workspace sync refused ("+res.status+")");
  writeFileSync(file,JSON.stringify({digest,synced:Date.now()}),{mode:0o600});
}
