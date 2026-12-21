import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { modelId, outputLimit, promptFor } from "../lib/genealogy/gemini.ts";

// Use the same OpenClaw completion runtime as infer model run, retaining usage
// metadata the CLI drops. No agent, shell, session history, tools or fallback.
export async function loadProvider() {
  const root = join(dirname(process.execPath), "node_modules", "openclaw");
  const sdk = await import(pathToFileURL(join(root, "dist/plugin-sdk/simple-completion-runtime.js")).href);
  const profiles = JSON.parse(readFileSync(join(homedir(),".openclaw/agents/main/agent/auth-profiles.json"),"utf8"));
  const google = profiles.profiles["google:default"];
  if (google?.provider !== "google" || google?.type !== "api_key" || !google.key) throw Error("Missing Google profile");
  return excerpt => extract(sdk, google.key, excerpt);
}

export async function extract(sdk, key, excerpt, testUrl) {
  if (testUrl && (key !== "dummy" || !/^http:\/\/127\.0\.0\.1:\d+\/v1beta$/.test(testUrl))) throw Error("Invalid test");
  const reply = await sdk.completeWithPreparedSimpleCompletionModel({
    model: { id:modelId, name:modelId, api:"google-generative-ai", provider:"google",
      baseUrl:testUrl || "https://generativelanguage.googleapis.com/v1beta",
      input:["text"], reasoning:false, contextWindow:8192, maxTokens:outputLimit,
      cost:{input:0.30, output:2.50, cacheRead:0.30, cacheWrite:0} },
    auth: {apiKey:key,mode:"api-key"}, cfg:{},
    context:{messages:[{role:"user",content:promptFor(excerpt),timestamp:Date.now()}]},
    options:{maxTokens:outputLimit, temperature:0, reasoning:"off", signal:AbortSignal.timeout(60000)}
  });
  const u = reply.usage;
  return { text: reply.stopReason==="stop" ? sdk.extractAssistantText(reply) : "",
    input:u.input + u.cacheRead, output:u.output, total:u.totalTokens };
}
