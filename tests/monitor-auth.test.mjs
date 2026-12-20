import test from "node:test";
import assert from "node:assert/strict";
import { openMonitorAuth } from "../lib/monitor/auth.ts";
import { endpoint } from "../lib/monitor/config.ts";

function storage() {
  const items = new Map();
  return {
    getItem: key => items.get(key) ?? null,
    setItem: (key, value) => items.set(key, value),
    removeItem: key => items.delete(key),
  };
}

for (const remember of [false, true]) {
  test(`monitor renews and removes a ${remember ? "remembered" : "tab"} session`, async t => {
    const previous = globalThis.window;
    const localStorage = storage();
    const sessionStorage = storage();
    globalThis.window = { localStorage, sessionStorage };
    t.after(() => { globalThis.window = previous; });
    const requests = [];
    t.mock.method(globalThis, "fetch", async (input, init) => {
      const url = new URL(input);
      assert.equal(url.origin, endpoint);
      assert.equal(init.method, "POST");
      if (url.pathname.endsWith("/logout")) {
        requests.push(url.searchParams.get("scope"));
        return new Response(null, { status: 204 });
      }
      const grant = url.searchParams.get("grant_type");
      requests.push(grant);
      if (grant === "refresh_token") assert.equal(JSON.parse(init.body).refresh_token, "refresh1");
      return Response.json({
        access_token: "access" + requests.length, refresh_token: "refresh" + requests.length,
        expires_in: 3600, token_type: "bearer", user: { id: "test" },
      });
    });
    let client = openMonitorAuth(remember);
    try {
      const result = await client.auth.signInWithPassword({
        email: "test@example.invalid", password: "fake-password",
      });
      assert.equal(result.error, null);
      const key = remember ? "token-burn-auth" : "token-burn-auth-tab";
      const saved = remember ? localStorage : sessionStorage;
      assert.equal((remember ? sessionStorage : localStorage).getItem(key), null);
      const session = saved.getItem(key);
      assert.ok(session && !session.includes("fake-password"));
      await client.auth.dispose();
      saved.setItem(key, JSON.stringify({ ...JSON.parse(session), expires_at: 1 }));
      client = openMonitorAuth();
      assert.equal(client.shared, remember);
      assert.equal((await client.auth.getSession()).data.session?.access_token, "access2");
      assert.equal((await client.auth.signOut({ scope: "local" })).error, null);
      assert.equal(saved.getItem(key), null);
      assert.deepEqual(requests, ["password", "refresh_token", "local"]);
    } finally {
      await client.auth.dispose();
    }
  });
}
