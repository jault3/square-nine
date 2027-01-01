// @ts-check
/**
 * The game table, shared by every game: plays what the server sends, one step at a time, at the
 * player's own speed. Each game's own module says how its steps and cards look.
 */
import { $, AVATARS, h, icon } from "./dom.js";

/** @typedef {import("../src/protocol.ts").GameStep} GameStep */
/** @typedef {import("../src/protocol.ts").RoomView} RoomView */

/**
 * What a game's module provides. `g` is always that game's own view.
 * @typedef {object} TableUI
 * @property {string[]} phases when the player whose turn it is can act
 * @property {() => void} [idle] it isn't this player's move, so forget any half-made choice
 * @property {(e: any, g: any) => Promise<void> | undefined} play show one step, and wait until it has been seen
 * @property {(g: any, i: number) => string} status the line under a player's name
 * @property {(g: any, i: number, big: boolean) => HTMLElement} grid
 * @property {(g: any) => HTMLElement[]} piles
 * @property {(g: any) => HTMLElement[]} buttons
 * @property {(g: any) => [string, string]} text main line and note, when nothing is moving
 * @property {(g: any) => { title: string, table: HTMLElement, again: string, lobby: string }} results
 * @property {(g: any, key: string) => void} tap something on the table, when it's the player's move
 */

/** Everything a game's module needs to draw. Only this module and the games' modules change it. */
export const t = {
  /** @type {any} */
  game: null,
  /** @type {RoomView | null} */
  room: null,
  you: -1,
  busy: false,
  log: "",
  /** Slots each player changed last, and slots turning over right now. @type {Map<number, number>} */
  marks: new Map(),
  /** @type {Set<string>} */
  flipping: new Set(),
};

/** @type {TableUI | null} */
let ui = null;
/** @type {GameStep[]} */
let queue = [];
/** Goes up on every sync, so an animation in progress knows to stop. */
let epoch = 0;
/** A move is on its way to the server. */
let sent = false;
let online = false;
/** @type {number | null} */
let deadline = null;
/** @type {(m: object) => void} */
let send = () => {};

/** @param {TableUI} next */
export const use = (next) => { ui = next; };
/** @param {(m: object) => void} f */
export const onSend = (f) => { send = f; };

// ---- Speed ----

/** Speed scales movement only. The rest after each movement is the same at every speed. */
const PACE = /** @type {const} */ ([["Slow", 1], ["Normal", 0.45], ["Fast", 0.3]]);
const PACE_KEY = "square-nine-pace";
const motion = matchMedia("(prefers-reduced-motion:reduce)");

let pace = 1;
try {
  const n = Number(localStorage.getItem(PACE_KEY) ?? 1);
  if (n in PACE) pace = n;
} catch {}
const scale = () => PACE[pace]?.[1] ?? 1;

function showPace() {
  const name = PACE[pace]?.[0] ?? "Normal";
  $("speed-name").textContent = name;
  $("speed").setAttribute("aria-label", `Animation speed: ${name}. Tap to change`);
  $("play").style.setProperty("--sp", scale());
}
$("speed").addEventListener("click", () => {
  pace = (pace + 1) % PACE.length;
  showPace();
  try { localStorage.setItem(PACE_KEY, String(pace)); } catch {}
});
showPace();

// ---- From the server ----

/** @param {number | null} left */
const setClock = (left) => { deadline = left === null ? null : Date.now() + left; };

function reset() {
  t.log = "";
  t.marks.clear();
}

/** Replace everything, dropping any animation. @param {any} g @param {RoomView} r @param {number} me @param {number | null} left */
export function sync(g, r, me, left) {
  epoch++;
  queue = [];
  t.busy = sent = false;
  online = true;
  ui?.idle?.();
  if (!t.game || t.game.round !== g.round) reset();
  t.game = g;
  t.room = r;
  t.you = me;
  setClock(left);
  render();
}

/** @param {RoomView} r @param {number} me @param {number | null} left */
export function setRoom(r, me, left) {
  t.room = r;
  t.you = me;
  setClock(left);
  if (!t.busy) render();
}

/** @param {GameStep[]} steps @param {number | null} left */
export function addSteps(steps, left) {
  sent = false;
  setClock(left);
  queue.push(...steps);
  void pump();
}

/** The server turned a move down. */
export function refused() {
  sent = false;
  render();
}

export function offline() {
  online = false;
  render();
}

export function clear() {
  epoch++;
  t.game = null;
  queue = [];
  t.busy = false;
}

// ---- Playing steps ----

/** @param {number} rest @param {number} [move] @returns {Promise<void>} */
export function beat(rest, move = 0) {
  if (document.hidden) return Promise.resolve();
  return new Promise((done) => setTimeout(done, rest + (motion.matches ? 0 : move * scale())));
}

async function pump() {
  if (t.busy) return;
  const mine = epoch;
  t.busy = true;
  while (queue.length) {
    const { e, v } = /** @type {GameStep} */ (queue.shift());
    if (e.t === "deal") {
      t.game = v;
      reset();
      render();
      await beat(500);
    } else await ui?.play(e, v);
    if (mine !== epoch) return;
  }
  t.busy = false;
  render();
}

/** @param {string} key @returns {HTMLElement | null} */
const at = (key) => $("play").querySelector(`[data-k="${key}"]`);
/** Where something is now, to slide from later. @param {string} key */
export const box = (key) => at(key)?.getBoundingClientRect();

/** Slide a card to where it now is from where it came from. @param {string} key @param {DOMRect | undefined} from */
export function fly(key, from) {
  const el = at(key);
  if (!el || !from || motion.matches) return;
  const to = el.getBoundingClientRect();
  el.style.zIndex = "5";
  const dx = from.left + from.width / 2 - to.left - to.width / 2;
  const dy = from.top + from.height / 2 - to.top - to.height / 2;
  el.animate(
    [{ transform: `translate(${dx}px,${dy}px) scale(${from.width / to.width})` }, { transform: "none" }],
    { duration: 520 * scale(), easing: "cubic-bezier(.2,.8,.3,1)" },
  ).onfinish = () => { el.style.zIndex = ""; };
}

/** @param {number} p */
export const name = (p) => (p === t.you ? "You" : t.game?.players[p]?.name ?? "");

// ---- Drawing ----

export function myMove() {
  return online && !t.busy && !sent && t.game !== null && t.you >= 0 && t.game.turn === t.you && !!ui?.phases.includes(t.game.phase);
}

/** @param {any} g @param {number} i */
function who(g, i) {
  const over = g.phase === "over";
  const away = !over && t.room && !t.room.seats[i]?.online;
  return h("div", { class: `who${i === g.turn && !over ? " now" : ""}` },
    icon(AVATARS[i] ?? "J"), h("span", {}, name(i), h("small", {}, away ? "Away" : ui?.status(g, i))));
}

/** @returns {[string, string]} main line and note */
function text() {
  const g = t.game;
  if (!online || !ui) return ["Reconnecting…", ""];
  const turn = `${name(g.turn)}’s turn.`;
  if (t.busy) return [t.log || (g.turn === t.you ? "" : turn), ""];
  const [main, note] = ui.text(g);
  return [main || turn, note];
}

/** @param {any} g */
function results(g) {
  const r = /** @type {TableUI} */ (ui).results(g);
  const disabled = sent || !online;
  return [
    h("h2", {}, r.title),
    r.table,
    h("button", { type: "button", class: "btn", "data-k": "again", disabled }, r.again),
    ...(t.room?.host === t.you ? [h("button", { type: "button", class: "btn quiet", "data-k": "lobby", disabled }, r.lobby)] : []),
  ];
}

export function render() {
  const { game: g, you } = t;
  if (!g || !ui || you < 0) return;
  const { grid, piles, buttons } = ui;
  if (!myMove()) ui.idle?.();
  const focus = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.k : undefined;
  const n = g.players.length;
  $("play").classList.toggle("many", n > 2);
  $("opps").replaceChildren(...Array.from({ length: n - 1 }, (_, k) => {
    const i = (you + k + 1) % n;
    return h("div", { class: `opp mini${n === 2 ? " one" : ""}` }, who(g, i), grid(g, i, false));
  }));
  $("me").replaceChildren(who(g, you), grid(g, you, true));

  const over = g.phase === "over" && !t.busy;
  const wasHidden = $("over").hidden;
  $("piles").hidden = $("ask").hidden = over;
  $("over").hidden = !over;
  $("piles").replaceChildren(...piles(g));
  $("acts").replaceChildren(...buttons(g));
  if (over) $("over").replaceChildren(...results(g));
  if (over && wasHidden) $("over").scrollIntoView({ block: "nearest" });
  showText();
  t.flipping.clear();
  if (focus) at(focus)?.focus({ preventScroll: true });
}

let shown = "";
/** Only touches the page when the words change, so screen readers aren't told twice. */
function showText() {
  if (!t.game) return;
  const [main, note] = text();
  const secs = deadline !== null && myMove() ? Math.ceil((deadline - Date.now()) / 1000) : Infinity;
  const hurry = secs <= 20 ? `${Math.max(0, secs)} seconds left` : "";
  const all = [main, note, hurry].join("|");
  if (all === shown) return;
  shown = all;
  $("say").replaceChildren(h("b", {}, main), ...[note, hurry].filter(Boolean).map((s) => h("small", {}, s)));
}
setInterval(showText, 1000);

// ---- Input ----

/** Send a move, and ignore taps until the server answers. @param {object} m */
export function ask(m) {
  sent = true;
  send(m);
  render();
}

$("play").addEventListener("click", (/** @type {MouseEvent} */ ev) => {
  const el = ev.target instanceof Element ? ev.target.closest("[data-k]") : null;
  const k = el instanceof HTMLElement ? el.dataset.k : undefined;
  if (!k || !t.game) return;
  if (k === "again" || k === "lobby") return ask({ t: k });
  if (myMove()) ui?.tap(t.game, k);
});
