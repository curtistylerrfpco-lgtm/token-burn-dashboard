import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import "./codex-path.mjs";

// Opt in only from the local launcher. Hosted builds use the ordinary Next commands.
const next = createRequire(import.meta.url).resolve("next/dist/bin/next");
const port = Number(process.env.PORT || 3000);
if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("Invalid PORT");
const child = spawn(process.execPath, [
  next, process.argv[2], "--hostname", "127.0.0.1", "--port", String(port)
], {
  stdio: "inherit",
  env: { ...process.env, TOKEN_BURN_LOCAL_PORT: String(port) },
});
child.on("exit", code => process.exitCode = code ?? 1);
