import { isGameId } from "./protocol.ts";
import { cleanName, isCode, newCode, readJson, readToken, sameOrigin, tokenCookie } from "./security.ts";

export { Room } from "./room.ts";

type Rooms = ExecutionContext["exports"]["Room"];

const COOKIE_AGE = 7 * 24 * 60 * 60;

/** Static pages get their headers from public/_headers. These cover everything sent from here. */
const HEADERS = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "no-referrer",
  "Strict-Transport-Security": "max-age=31536000; includeSubDomains",
  "X-Content-Type-Options": "nosniff",
};

function json(body: unknown, status = 200, cookie?: string): Response {
  const r = Response.json(body, { status, headers: HEADERS });
  if (cookie) r.headers.append("Set-Cookie", cookie);
  return r;
}
const fail = (status: number, error: string) => json({ error }, status);

const TOO_MANY = "Too many tries. Wait a minute and try again.";
const NOT_FOUND = "That game doesn't exist or has ended.";
const BAD_NAME = "Enter a name with at least one letter or number.";

async function route(request: Request, env: Env, rooms: Rooms): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.split("/").slice(1);
  if (path[0] !== "api" || path[1] !== "rooms" || path.length > 4) return fail(404, "Not found.");

  // There are no accounts, so the address is the only thing to count by. People can share
  // one, which is why these limits are generous.
  const ip = request.headers.get("CF-Connecting-IP") ?? "local";

  if (path.length === 2) {
    if (request.method !== "POST") return fail(405, "Not allowed.");
    if (!sameOrigin(request)) return fail(403, "Not allowed.");
    if (!(await env.CREATE_LIMIT.limit({ key: ip })).success) return fail(429, TOO_MANY);
    const body = await readJson(request);
    const name = cleanName(body?.name);
    if (!name) return fail(400, BAD_NAME);
    const kind = body?.kind;
    if (!isGameId(kind)) return fail(400, "Pick a game first.");
    for (let tries = 0; tries < 3; tries++) {
      const code = newCode();
      const token = await rooms.getByName(code).create(code, kind, name);
      if (token) return json({ code }, 201, tokenCookie(code, token, COOKIE_AGE));
    }
    return fail(503, "Couldn't create a game. Try again.");
  }

  // Everything below needs a code. Limiting it also makes guessing codes hopeless.
  if (!(await env.ROOM_LIMIT.limit({ key: ip })).success) return fail(429, TOO_MANY);
  const code = path[2] ?? "";
  if (!isCode(code)) return fail(404, NOT_FOUND);
  const room = rooms.getByName(code);

  switch (path[3]) {
    case undefined: {
      if (request.method !== "GET") return fail(405, "Not allowed.");
      const info = await room.info(readToken(request, code));
      return info ? json(info) : fail(404, NOT_FOUND);
    }
    case "join": {
      if (request.method !== "POST") return fail(405, "Not allowed.");
      if (!sameOrigin(request)) return fail(403, "Not allowed.");
      const name = cleanName((await readJson(request))?.name);
      if (!name) return fail(400, BAD_NAME);
      const token = readToken(request, code);
      if (token && (await room.info(token))?.you) return json({ code });
      const r = await room.join(name);
      if (r.ok) return json({ code }, 201, tokenCookie(code, r.token, COOKIE_AGE));
      if (r.why === "missing") return fail(404, NOT_FOUND);
      return fail(409, r.why === "full" ? "That game is full." : "That game has already started.");
    }
    case "ws": {
      if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") return fail(426, "WebSocket only.");
      // Browsers let any site open a WebSocket here with cookies attached, so check who's asking.
      if (!sameOrigin(request)) return fail(403, "Not allowed.");
      if (!readToken(request, code)) return fail(401, "Join the game first.");
      return room.fetch(request);
    }
    default:
      return fail(404, "Not found.");
  }
}

export default {
  async fetch(request, env, ctx): Promise<Response> {
    try {
      return await route(request, env, ctx.exports.Room);
    } catch (e) {
      // Log the kind of error only: messages could carry a room code or a name.
      console.error("request failed", e instanceof Error ? e.name : typeof e);
      return fail(500, "Something went wrong. Try again.");
    }
  },
} satisfies ExportedHandler<Env>;
