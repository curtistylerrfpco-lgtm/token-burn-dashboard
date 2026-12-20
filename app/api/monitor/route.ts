import { endpoint, apikey } from "../../../lib/monitor/config";
import { historyData } from "../../../lib/monitor/history";

export const dynamic = "force-dynamic";
const headers = { "Cache-Control": "private, no-store", Vary: "Authorization" };

export async function GET(request: Request) {
  const authorization = request.headers.get("authorization");
  const deny = (status: number) => new Response(null, { status, headers });
  if (!authorization || !/^Bearer [\w.-]+$/.test(authorization)) return deny(401);
  try {
    const get = (path: string) => fetch(endpoint + path, {
      headers: { apikey, authorization }, redirect: "error", cache: "no-store", signal: AbortSignal.timeout(8000),
    });
    // Supabase verifies the token. Pass it through to PostgREST so the database
    // independently checks ownership, even for other users of this project.
    const user = await get("/auth/v1/user");
    if (!user.ok) return deny([401, 403].includes(user.status) ? 401 : 503);
    const result = await get("/rest/v1/token_burn_monitor?select=snapshot");
    if (!result.ok) return deny([401, 403].includes(result.status) ? result.status : 503);
    const rows = await result.json();
    if (rows.length !== 1) return deny(403);
    const history = new URL(request.url).searchParams.has("history") ? historyData : undefined;
    return Response.json({ snapshot: rows[0].snapshot, history }, { headers });
  } catch { return deny(503); }
}
