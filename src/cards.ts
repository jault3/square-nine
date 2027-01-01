/**
 * Playing cards, shared by every game. A card is rank + suit, such as "10H".
 * No I/O and no Cloudflare APIs.
 */
export type Card = string;
export type Source = "draw" | "disc";

export const SUITS = "HDSC";
export const RANKS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10", "J", "Q", "K"];

export const rank = (c: Card): string => c.slice(0, -1);

/** One 52-card deck, in order. */
export const deck = (): Card[] => [...SUITS].flatMap((s) => RANKS.map((r) => r + s));

/** Unbiased integer in [0, max), from the platform's cryptographic generator. */
export function randomInt(max: number): number {
  const limit = 0x1_0000_0000 - (0x1_0000_0000 % max);
  const buf = new Uint32Array(1);
  do crypto.getRandomValues(buf);
  while (buf[0]! >= limit);
  return buf[0]! % max;
}

/** Fisher-Yates, in place. */
export function shuffle<T>(a: T[]): T[] {
  for (let i = a.length - 1; i > 0; i--) {
    const j = randomInt(i + 1);
    [a[i], a[j]] = [a[j]!, a[i]!];
  }
  return a;
}
