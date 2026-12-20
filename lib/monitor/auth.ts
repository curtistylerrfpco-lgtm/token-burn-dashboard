import { AuthClient } from "@supabase/auth-js";
import { apikey, endpoint } from "./config.ts";

const key = "token-burn-auth";

function writable(name: "localStorage" | "sessionStorage") {
  try {
    const storage = window[name];
    storage.setItem(key + "-check", "1");
    storage.removeItem(key + "-check");
    return storage;
  } catch {
    return undefined;
  }
}

// Instantiate only in the browser. A tab session and a remembered session
// use separate keys so signing out of one doesn't sign out the other.
export function openMonitorAuth(remember?: boolean) {
  const local = writable("localStorage");
  const tab = writable("sessionStorage");
  const shared = remember ?? !!local?.getItem(key);
  const storage = shared ? local : tab;
  const storageKey = shared ? key : key + "-tab";
  const auth = new AuthClient({
    url: endpoint + "/auth/v1",
    headers: { apikey, Authorization: "Bearer " + apikey },
    detectSessionInUrl: false,
    autoRefreshToken: true,
    persistSession: !!storage,
    storage,
    storageKey,
    fetch: (input, init) => fetch(input, {
      ...init, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(15000),
    }),
  });
  return { auth, shared, canRemember: !!local, hasSession: () => !!storage?.getItem(storageKey) };
}
