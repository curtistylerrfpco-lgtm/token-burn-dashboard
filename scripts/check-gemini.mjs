// Offline contract check against the installed SDK. No profile or Google key is read.
import assert from "node:assert/strict";
import {createServer} from "node:http";
import {join, dirname} from "node:path";
import {pathToFileURL} from "node:url";
import {extract} from "./gemini-provider.mjs";
import {modelId, promptFor, sample, outputLimit} from "../lib/genealogy/gemini.ts";
const sdk = await import(pathToFileURL(join(dirname(process.execPath),
  "node_modules/openclaw/dist/plugin-sdk/simple-completion-runtime.js")).href);
const requests = [];
const mock = createServer(async(req,res)=>{
  let body="";
  for await (const chunk of req) body+=chunk;
  requests.push({body:JSON.parse(body),url:req.url});
  res.writeHead(200,{"Content-Type":"text/event-stream"});
  res.end("data: "+JSON.stringify({modelVersion:modelId,
    candidates:[{content:{role:"model",parts:[{text:"fictional"}]},finishReason:"STOP",index:0}],
    usageMetadata:{promptTokenCount:142,cachedContentTokenCount:20,candidatesTokenCount:32,
      thoughtsTokenCount:6,totalTokenCount:180}})+"\n\n");
});
await new Promise(resolve=>mock.listen(0,"127.0.0.1",resolve));
try {
  const result=await extract(sdk,"dummy",sample,"http://127.0.0.1:"+mock.address().port+"/v1beta");
  assert.deepEqual(result,{text:"fictional",input:142,output:38,total:180});
  assert.equal(requests.length,1);
  const {body,url}=requests[0];
  assert.ok(url.includes("/models/"+modelId+":streamGenerateContent"));
  assert.deepEqual(Object.keys(body).sort(),["contents","generationConfig"]);
  assert.deepEqual(body.contents,[{role:"user",parts:[{text:promptFor(sample)}]}]);
  assert.equal(body.generationConfig.maxOutputTokens,outputLimit);
  console.log("OpenClaw verified single prompt, output limit and usage including cached and thinking tokens");
} finally {mock.close();}
