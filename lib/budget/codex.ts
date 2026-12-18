import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { parseLimits, type Snapshot } from "./policy.ts";

// Use the signed-in CLI over private pipes. No model invocation, HTTP listener,
// token files, raw protocol logging or account identifiers.
export async function readLimits(): Promise<Snapshot> {
  const checked = Date.now();
  return new Promise((resolve, reject) => {
    const child = spawn(process.platform === "win32" ? "codex.exe" : "codex", ["app-server", "--stdio"], {
      stdio: ["pipe", "pipe", "ignore"], windowsHide: true,
    });
    const lines = createInterface({ input: child.stdout });
    const timeout = setTimeout(() => finish(), 15000);
    let done = false;
    function finish(snapshot?: Snapshot) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      lines.close();
      child.stdin.end();
      child.kill();
      if (snapshot) resolve(snapshot);
      else reject(Error("Cannot verify Codex Plus limits. Check your local CLI and sign-in."));
    }
    const send = (message: object) => child.stdin.write(JSON.stringify(message) + "\n");
    child.on("error", () => finish());
    child.on("exit", () => finish());
    child.stdin.on("error", () => finish());
    lines.on("line", line => {
      try {
        const msg = JSON.parse(line);
        if (msg.id === 1) {
          if (msg.error) return finish();
          send({ method: "initialized", params: {} });
          send({ id: 2, method: "account/rateLimits/read", params: {} });
        } else if (msg.id === 2) {
          const result = msg.result;
          finish(parseLimits(result.rateLimitsByLimitId?.codex ?? result.rateLimits, checked));
        }
      } catch { finish(); }
    });
    send({ id: 1, method: "initialize", params: {
      clientInfo: { name: "token_burn_dashboard", title: "Token Burn Dashboard", version: "1.0.0" },
      capabilities: { experimentalApi: true },
    } });
  });
}
