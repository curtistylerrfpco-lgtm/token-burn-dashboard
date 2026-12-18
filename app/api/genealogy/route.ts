import { allowed, headers, hidden, unavailable } from "../../../lib/local-access";
import { change, family, InputError, workspace } from "../../../lib/genealogy/database";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: Request) {
  if (!allowed(request)) return hidden();
  try {
    return Response.json(family(workspace), { headers });
  } catch { return unavailable(); }
}

export async function POST(request: Request) {
  if (!allowed(request)) return hidden();
  if (request.headers.get("content-type") !== "application/json" ||
      Number(request.headers.get("content-length")) > 100000)
    return new Response(null, { status: 400, headers });
  const input = await request.json().catch(() => null);
  if (!input || typeof input !== "object" || Array.isArray(input))
    return new Response(null, { status: 400, headers });
  try {
    const data = family(db => {
      change(db, input);
      return workspace(db);
    });
    return Response.json(data, { headers });
  } catch (error) {
    if (error instanceof InputError) return Response.json({ error: error.message }, { status: 400, headers });
    return unavailable();
  }
}
