/** Small, dependency-free checks for everything that arrives from the internet. */

/** No 0/O, 1/I/L or U, so codes are easy to read aloud. 30^8 is about 6.5e11. */
const ALPHABET = "23456789ABCDEFGHJKMNPQRSTVWXYZ";
const CODE = new RegExp(`^[${ALPHABET}]{8}$`);
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const MAX_BODY = 512;
export const MAX_NAME = 14;

export const isCode = (s: string): boolean => CODE.test(s);

export function newCode(): string {
  let s = "";
  while (s.length < 8) {
    // Rejection sampling keeps every letter equally likely.
    for (const b of crypto.getRandomValues(new Uint8Array(16))) {
      if (b < 240 && s.length < 8) s += ALPHABET[b % ALPHABET.length];
    }
  }
  return s;
}

/** 256 random bits. Only its hash is stored. */
export function newToken(): string {
  return btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))))
    .replaceAll("+", "-").replaceAll("/", "_").replaceAll("=", "");
}

export async function hashToken(token: string): Promise<string> {
  const d = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(token));
  return Array.from(new Uint8Array(d), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** __Host- pins the cookie to this exact host over HTTPS. One cookie per room. */
const cookieName = (code: string) => `__Host-sq9-${code}`;

export function readToken(request: Request, code: string): string | null {
  const want = cookieName(code) + "=";
  for (const part of (request.headers.get("Cookie") ?? "").split(";")) {
    const s = part.trim();
    if (s.startsWith(want)) {
      const v = s.slice(want.length);
      return TOKEN.test(v) ? v : null;
    }
  }
  return null;
}

export function tokenCookie(code: string, token: string, maxAge: number): string {
  return `${cookieName(code)}=${token}; Path=/; Max-Age=${maxAge}; Secure; HttpOnly; SameSite=Strict`;
}

/** Browsers always send Origin on POSTs and WebSocket upgrades, so a missing one is refused too. */
export function sameOrigin(request: Request): boolean {
  return request.headers.get("Origin") === new URL(request.url).origin;
}

/**
 * Visible text only: no control, formatting (bidi, zero-width) or private-use characters.
 * The page also renders names as text, never as HTML.
 */
export function cleanName(raw: unknown): string | null {
  if (typeof raw !== "string" || raw.length > 200) return null;
  const s = raw.normalize("NFC").replace(/\s+/gu, " ").replace(/[\p{C}\p{Zl}\p{Zp}]/gu, "").trim();
  // At most two combining marks in a row, so a name can't spill over the page.
  const cut = Array.from(s.replace(/(\p{M}{2})\p{M}+/gu, "$1")).slice(0, MAX_NAME).join("").trim();
  return /[\p{L}\p{N}\p{S}\p{P}]/u.test(cut) ? cut : null;
}

/** Read a small JSON object without buffering more than the limit. */
export async function readJson(request: Request): Promise<Record<string, unknown> | null> {
  const type = request.headers.get("Content-Type")?.split(";")[0]?.trim().toLowerCase();
  if (type !== "application/json" || !request.body) return null;
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY) {
      await reader.cancel();
      return null;
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  try {
    const v: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(all));
    return typeof v === "object" && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}
