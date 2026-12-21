import { setTimeout as delay } from "node:timers/promises";

const nl="https://api.openarchieven.nl/1.1/records/";
const ns="https://archives.novascotia.ca/vital-statistics/";
const agent="TokenBurnGenealogy/1.0 (private family history)";
const tidy=s=>String(s??"").normalize("NFC").replace(/\s+/g," ").trim();
const folded=s=>tidy(s).normalize("NFKD").toLowerCase().replace(/[^\p{L}]/gu,"");
const letters=s=>/^[\p{L} '’.,()-]{1,150}$/u.test(s);
const validYear=(q,y)=>Number.isInteger(y) && y>=q.start && y<=q.end && y>=1800 && y<=1905;
function matches(q,name) {
  const index=folded(name);
  return index.includes(folded(q.first)) && index.includes(folded(q.last));
}

async function get(url) {
  const res=await fetch(url,{redirect:"error",signal:AbortSignal.timeout(9000),headers:{"User-Agent":agent}});
  if (!res.ok || !res.body) throw Error("Archive unavailable");
  const chunks=[];
  let n=0;
  for await (const bytes of res.body) {
    n+=bytes.length;
    if (n>1500000) throw Error("Archive response too large");
    chunks.push(bytes);
  }
  return Buffer.concat(chunks).toString("utf8");
}

function plain(field) {
  return tidy(field.replace(/<[^>]*>/g," ").replace(/&nbsp;/gi," ").replace(/&#0*39;|&apos;/gi,"'"));
}
export function parseNova(q,html) {
  if (/No records found - Please try another search/i.test(html))
    return {found:0,candidates:[],limited:false};
  const stats=/Results 1 to (\d+) of ([\d,]+)/i.exec(plain(html));
  if(!stats) throw Error("Unrecognized index");
  const found=Number(stats[2].replaceAll(",",""));
  const rows=html.match(/<tr\b[^>]*>[\s\S]*?<\/tr>/gi)??[];
  const candidates=[];
  let seen=0;
  for(const row of rows) {
    const ref=row.match(/href="\/vital-statistics\/(birth|marriage|death)\/\?ID=(\d+)"/i);
    if(!ref) continue;
    seen++;
    const fields=Object.fromEntries([...row.matchAll(/<td data-title="(Name|Place|Date)">([\s\S]*?)<\/td>/g)]
      .map(([,k,v])=>[k,plain(v)]));
    const {Name:name,Place:place,Date:date}=fields;
    if(ref[1]!==q.kind || !name || !place || !date || !letters(name) || !letters(place) ||
       !place.toLowerCase().includes(q.region.toLowerCase()) || !/^\d{4}(-\d\d-\d\d)?$/.test(date) ||
       !validYear(q,Number(date.slice(0,4))) || !name.split(/ and /i).some(n=>matches(q,n))) continue;
    candidates.push({source:ns+ref[1]+"/?ID="+ref[2],
      excerpt:"Nova Scotia Archives, "+q.kind+" index. Name: "+name+". Place: "+place+". Date: "+date+"."});
  }
  if (seen!==Number(stats[1])) throw Error("Incomplete archive page");
  return {found,candidates:candidates.slice(0,3),limited:found>seen || candidates.length>3};
}

function dutchBirth(q,doc,record) {
  const date=record.Event?.EventDate;
  if (record.Event?.EventType!=="Geboorte" || !validYear(q,Number(date?.Year)) ||
      Number(date.Year)!==doc.eventdate.year || !Array.isArray(record.RelationEP) || !Array.isArray(record.Person)) return;
  const roles={};
  for(const link of record.RelationEP) {
    if (!["Kind","Moeder","Vader"].includes(link.RelationType) ||
        link.EventKeyRef!==record.Event["@eid"]) continue;
    const p=record.Person.find(person=>person["@pid"]===link.PersonKeyRef);
    const n=p?.PersonName;
    if (!n || !n.PersonNameLastName || roles[link.RelationType] ||
        p.BirthDate?.Year && Number(p.BirthDate.Year)>Number(date.Year)) return;
    const name=tidy([n.PersonNameFirstName,n.PersonNamePrefixLastName,n.PersonNameLastName].filter(Boolean).join(" "));
    if(!letters(name)) return;
    roles[link.RelationType]=name;
  }
  const place=tidy([doc.eventplace].flat().join(", "));
  const archive=tidy(doc.archive_org);
  if(!roles.Kind || !matches(q,roles.Kind) || !letters(place) || !letters(archive)) return;
  const when=[date.Year,date.Month,date.Day].filter(Boolean).join("-");
  if(!/^\d{4}(-\d{1,2}){0,2}$/.test(when)) return;
  const source="https://www.openarchieven.nl/"+doc.archive_code+":"+doc.identifier+"/en";
  const excerpt=[archive+", civil birth index",when,place,"Child: "+roles.Kind,
    roles.Moeder && "Mother: "+roles.Moeder,roles.Vader && "Father: "+roles.Vader].filter(Boolean).join(". ")+".";
  return {source,excerpt};
}

export async function collect(q,authorize,read=get) {
  if (!Number.isInteger(q.start) || !Number.isInteger(q.end) || q.start<1800 || q.end>1905 ||
      q.start>q.end || q.end-q.start>9 || !letters(q.first) || !letters(q.last)) throw Error("Invalid historical scope");
  authorize();
  if(q.archive==="ns" && ["Victoria","Cape Breton"].includes(q.region) && ["birth","death","marriage"].includes(q.kind)) {
    const params=new URLSearchParams({First:q.first,FirstS:"",Last:q.last,LastS:"",County:q.region,
      sYear:String(q.start),eYear:String(q.end),[q.kind[0].toUpperCase()]:q.kind});
    return parseNova(q,await read(ns+"results/?"+params));
  }
  if(q.archive!=="nl" || q.kind!=="birth" || q.region!=="Netherlands") throw Error("Unsupported archive");
  const query=new URLSearchParams({name:[q.first,q.last,q.start+"-"+q.end].join(" "),
    number_show:"100",lang:"en",country_code:"nl"});
  const {response}=JSON.parse(await read(nl+"search.json?"+query));
  const found=Number(response?.number_found);
  if(!Number.isSafeInteger(found) || found<0 || !Array.isArray(response?.docs)) throw Error("Invalid index");
  const candidates=[];
  const docs=new Map();
  for(const d of response.docs) {
    if(d._eventtype!=="Geboorte" || d._relationtype!=="Kind" || !validYear(q,d.eventdate?.year) ||
       !matches(q,d.personname) || !/^[a-z0-9]{1,12}$/.test(d.archive_code) || !/^[0-9a-f-]{36}$/.test(d.identifier)) continue;
    docs.set(d.identifier,d);
  }
  for(const d of [...docs.values()].slice(0,3)) {
    await delay(400);
    authorize();
    const params=new URLSearchParams({archive_code:d.archive_code,identifier:d.identifier,lang:"en"});
    const record=JSON.parse(await read(nl+"show.json?"+params));
    const hit=dutchBirth(q,d,record);
    if(hit) candidates.push(hit);
  }
  return {found,candidates,limited:docs.size>3 || found>response.docs.length};
}
