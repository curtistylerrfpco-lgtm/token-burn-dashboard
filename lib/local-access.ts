export function isLocalHost(host: string | null) {
  const port = process.env.TOKEN_BURN_LOCAL_PORT;
  return !process.env.VERCEL && !!port &&
    (host === "127.0.0.1:" + port || host === "localhost:" + port);
}

export function allowed(request: Request) {
  const host = request.headers.get("host");
  const origin = request.headers.get("origin");
  return isLocalHost(host) &&
    (!origin || origin === "http://" + host) &&
    (request.headers.get("sec-fetch-site") ?? "same-origin") === "same-origin" &&
    request.headers.get("x-token-burn") === "dashboard";
}

export const headers = { "Cache-Control": "private, no-store" };
export const unavailable = () => new Response(null, { status: 503, headers });
export const hidden = () => new Response(null, { status: 404, headers });
