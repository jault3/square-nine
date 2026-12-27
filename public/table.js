// @ts-check
/** The game table: draws what the server sends, one step at a time, at the player's own speed. */
import { $, AVATARS, an, card, fullName, h, icon, num, rank, say, value } from "./dom.js";

/** @typedef {import("../src/protocol.ts").GameView} GameView */
/** @typedef {import("../src/protocol.ts").GameEvent} GameEvent */
/** @typedef {import("../src/protocol.ts").Step} Step */
/** @typedef {import("../src/protocol.ts").RoomView} RoomView */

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

/** @type {GameView | null} */
let game = null;
/** @type {RoomView | null} */
let room = null;
let you = -1;
/** @type {Step[]} */
let queue = [];
let busy = false;
/** Goes up on every sync, so an animation in progress knows to stop. */
let epoch = 0;
/** A move is on its way to the server. */
let sent = false;
let online = false;
/** Throwing away the drawn card: the next tap picks which card to turn over. */
let tossing = false;
let log = "";
/** @type {number | null} */
let deadline = null;
/** Slots each player changed last, and slots turning over right now. @type {Map<number, number>} */
const marks = new Map();
/** @type {Set<string>} */
const flipping = new Set();
/** @type {(m: object) => void} */
let send = () => {};

/** @param {(m: object) => void} f */
export const onSend = (f) => { send = f; };

/** @param {number | null} left */
const setClock = (left) => { deadline = left === null ? null : Date.now() + left; };

/** Replace everything, dropping any animation. @param {GameView} g @param {RoomView} r @param {number} me @param {number | null} left */
export function sync(g, r, me, left) {
  epoch++;
  queue = [];
  busy = sent = tossing = false;
  online = true;
  if (!game || game.round !== g.round) {
    log = "";
    marks.clear();
  }
  game = g;
  room = r;
  you = me;
  setClock(left);
  render();
}

/** @param {RoomView} r @param {number} me @param {number | null} left */
export function setRoom(r, me, left) {
  room = r;
  you = me;
  setClock(left);
  if (!busy) render();
}

/** @param {Step[]} steps @param {number | null} left */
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
  game = null;
  queue = [];
  busy = false;
}

// ---- Playing steps ----

/** @param {number} rest @param {number} [move] */
function beat(rest, move = 0) {
  if (document.hidden) return Promise.resolve();
  return new Promise((done) => setTimeout(done, rest + (motion.matches ? 0 : move * scale())));
}

async function pump() {
  if (busy) return;
  const mine = epoch;
  busy = true;
  while (queue.length) {
    const s = /** @type {Step} */ (queue.shift());
    await play(s.e, s.v);
    if (mine !== epoch) return;
  }
  busy = false;
  render();
}

/** @param {string} key @returns {HTMLElement | null} */
const at = (key) => $("play").querySelector(`[data-k="${key}"]`);
/** @param {string} key */
const box = (key) => at(key)?.getBoundingClientRect();

/** Slide a card to where it now is from where it came from. @param {string} key @param {DOMRect | undefined} from */
function fly(key, from) {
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
const name = (p) => (p === you ? "You" : game?.players[p]?.name ?? "");

/** @param {GameView} v @param {number} p */
function matched(v, p) {
  const g = v.players[p]?.g ?? [];
  return [0, 1, 2].filter((c) => {
    const [a, b, d] = [g[c], g[c + 3], g[c + 6]];
    return a && b && d && rank(a) === rank(b) && rank(b) === rank(d);
  });
}

/** Show one step and wait until it has been seen. @param {GameEvent} e @param {GameView} v */
async function play(e, v) {
  const late = "auto" in e && e.auto ? "Time ran out: " : "";
  switch (e.t) {
    case "deal":
      game = v;
      log = "";
      marks.clear();
      render();
      return beat(500);
    case "flip": {
      game = v;
      flipping.add(`${e.p}-${e.i}`);
      const up = /** @type {string[]} */ ((v.players[e.p]?.g ?? []).filter(Boolean));
      log = up.length > 1 ? `${late}${name(e.p)} turned over ${up.map(an).join(" and ")}.` : "";
      render();
      return up.length > 1 ? beat(1250, 650) : beat(e.p === you ? 0 : 300, e.p === you ? 0 : 650);
    }
    case "take": {
      const from = box(e.src);
      game = v;
      const c = v.held?.c ?? "";
      log = `${late}${name(e.p)} ${e.p === you ? (e.src === "disc" ? "took" : "drew") : e.src === "disc" ? "takes" : "draws"} ${an(c)}.`;
      render();
      fly("held", from);
      return e.p === you && !late ? undefined : beat(780, 520);
    }
    case "back": {
      const from = box("held");
      game = v;
      log = "";
      render();
      fly("disc", from);
      return e.p === you ? undefined : beat(200, 520);
    }
    case "swap": {
      const held = box("held");
      const slot = box(`${e.p}-${e.i}`);
      game = v;
      marks.set(e.p, e.i);
      log = `${name(e.p)} ${e.src === "disc" ? "took" : "drew"} ${an(e.c)} and swapped out ${an(e.old)}.`;
      render();
      fly(`${e.p}-${e.i}`, held);
      fly("disc", slot);
      return matched(v, e.p).length ? beat(800, 1200) : beat(680, 520);
    }
    case "refuse": {
      const held = box("held");
      game = v;
      if (e.i === null) marks.delete(e.p);
      else {
        marks.set(e.p, e.i);
        flipping.add(`${e.p}-${e.i}`);
      }
      log = `${name(e.p)} threw away ${an(e.c)}${e.up ? ` and turned over ${an(e.up)}` : ""}.`;
      render();
      fly("disc", held);
      return matched(v, e.p).length ? beat(800, 1850) : beat(850, 650);
    }
    case "next":
      game = v;
      if (e.cleared) log = `${name(e.p)} cleared a column.`;
      render();
      return v.phase === "over" || v.turn === you ? undefined : beat(700);
  }
}

// ---- Drawing ----

function myMove() {
  return online && !busy && !sent && game !== null && you >= 0 && game.turn === you && ["setup", "choose", "place"].includes(game.phase);
}

/** @param {GameView} g @param {number} p */
const downs = (g, p) => (g.players[p]?.g ?? []).filter((c) => c === 0).length;

/** @param {GameView} g @param {number} i */
function who(g, i) {
  const p = g.players[i];
  if (!p) return h("div");
  const total = p.g.reduce((/** @type {number} */ t, c) => t + (c ? value(c) : 0), 0);
  const away = room && !room.seats[i]?.online && g.phase !== "over";
  const line = g.phase === "over" ? `${num(p.score)} ${p.score === 1 ? "point" : "points"}` : away ? "Away" : `${num(total)} showing`;
  const now = i === g.turn && g.phase !== "over" ? " now" : "";
  return h("div", { class: "who" + now }, icon(AVATARS[i] ?? "J"), h("span", {}, name(i), h("small", {}, line)));
}

/** @param {GameView} g @param {number} i @param {boolean} big */
function grid(g, i, big) {
  const glow = g.phase === "settle" && i === g.turn ? matched(g, i) : [];
  const active = big && myMove();
  return h("div", { class: "grid" }, ...(g.players[i]?.g ?? []).map((c, k) => {
    const key = `${i}-${k}`;
    const match = glow.includes(k % 3);
    const cls = [marks.get(i) === k && g.phase !== "over" && !match && "new", match && "match"].filter(Boolean).join(" ");
    const place = `Row ${Math.floor(k / 3) + 1}, column ${(k % 3) + 1}: ${c ? fullName(c) : "face down"}`;
    return card(c, {
      key, cls, mini: !big, flip: flipping.has(key),
      ...(big && { button: place, on: active && (g.phase === "setup" || tossing ? c === 0 : g.phase === "place") }),
    });
  }));
}

/** @param {GameView} g @returns {[string, string]} main line and note */
function text(g) {
  if (!online) return ["Reconnecting…", ""];
  const turn = `${name(g.turn)}’s turn.`;
  if (busy) return [log || (g.turn === you ? "" : turn), ""];
  const out = g.out === null ? "" : `${name(g.out)} ${g.out === you ? "are" : "is"} done. `;
  if (g.turn !== you) return [turn, out || log];
  if (g.phase === "setup") return [downs(g, you) === 9 ? "Turn over two of your cards." : "Turn over one more.", ""];
  if (g.phase === "choose") return ["Draw a card, or take the discard.", out ? out + "This is your last turn." : log];
  if (tossing) return ["Turn over any face-down card.", ""];
  return [g.held ? `Tap a card to swap for the ${say(g.held.c)}.` : "", ""];
}

/** @param {GameView} g */
function piles(g) {
  const active = myMove();
  const choose = active && g.phase === "choose";
  const place = active && g.phase === "place" && !tossing;
  return [
    h("div", { class: "pile stack" }, card(0, { key: "draw", button: `Draw pile, ${g.draw} cards`, on: choose }), "Draw"),
    h("div", { class: "pile" }, card(g.held?.c ?? null, { key: "held" }), g.held ? `Worth ${num(value(g.held.c))}` : "\u00a0"),
    h("div", { class: "pile" },
      card(g.disc, { key: "disc", ...(g.disc && { button: `Discard pile, ${fullName(g.disc)} on top`, on: choose || place }) }), "Discard"),
  ];
}

/** @param {GameView} g */
function buttons(g) {
  if (!myMove() || g.phase !== "place") return [];
  const b = (/** @type {string} */ k, /** @type {string} */ label, quiet = true) =>
    h("button", { type: "button", class: quiet ? "btn quiet" : "btn", "data-k": k }, label);
  if (g.held?.src === "disc") return [b("back", "Put it back")];
  if (tossing) return [b("keep", "Keep it instead")];
  return [b("toss", downs(g, you) ? "Discard it and turn one over" : "Discard it", false)];
}

/** @param {GameView} g */
function results(g) {
  const rows = g.players.map((p, i) => ({ ...p, i })).sort((a, b) => a.score - b.score);
  const best = rows[0]?.score;
  const winners = rows.filter((p) => p.score === best);
  const title = winners.length > 1 ? `${winners.map((p) => name(p.i)).join(" and ")} tie` : winners[0]?.i === you ? "You win" : `${name(winners[0]?.i ?? 0)} wins`;
  return [
    h("h2", {}, title),
    h("table", {},
      h("thead", {}, h("tr", {}, h("th", {}, "Player"), h("th", {}, `Round ${g.round}`), h("th", {}, "Total"))),
      h("tbody", {}, ...rows.map((p) => h("tr", { class: p.score === best ? "win" : "" },
        h("td", {}, name(p.i), p.pen > 0 && h("small", {}, `${num(p.score - p.pen)} + ${p.pen} penalty for going out`)),
        h("td", {}, num(p.score)), h("td", {}, num(p.total)))))),
    h("button", { type: "button", class: "btn", "data-k": "again", disabled: sent || !online }, "Play another round"),
    room?.host === you && h("button", { type: "button", class: "btn quiet", "data-k": "lobby", disabled: sent || !online }, "Change players"),
  ].filter((x) => x !== false);
}

function render() {
  const g = game;
  if (!g || you < 0) return;
  const focus = document.activeElement instanceof HTMLElement ? document.activeElement.dataset.k : undefined;
  const n = g.players.length;
  if (!myMove() || g.phase !== "place") tossing = false;
  $("play").classList.toggle("many", n > 2);
  $("opps").replaceChildren(...Array.from({ length: n - 1 }, (_, k) => {
    const i = (you + k + 1) % n;
    return h("div", { class: `opp mini${n === 2 ? " one" : ""}` }, who(g, i), grid(g, i, false));
  }));
  $("me").replaceChildren(who(g, you), grid(g, you, true));

  const over = g.phase === "over" && !busy;
  const wasHidden = $("over").hidden;
  $("piles").hidden = $("ask").hidden = over;
  $("over").hidden = !over;
  $("piles").replaceChildren(...piles(g));
  $("acts").replaceChildren(...buttons(g));
  if (over) $("over").replaceChildren(...results(g));
  if (over && wasHidden) $("over").scrollIntoView({ block: "nearest" });
  showText();
  flipping.clear();
  if (focus) at(focus)?.focus({ preventScroll: true });
}

let shown = "";
/** Only touches the page when the words change, so screen readers aren't told twice. */
function showText() {
  if (!game) return;
  const [main, note] = text(game);
  const secs = deadline !== null && myMove() ? Math.ceil((deadline - Date.now()) / 1000) : Infinity;
  const hurry = secs <= 20 ? `${Math.max(0, secs)} seconds left` : "";
  const all = [main, note, hurry].join("|");
  if (all === shown) return;
  shown = all;
  $("say").replaceChildren(h("b", {}, main), ...[note, hurry].filter(Boolean).map((s) => h("small", {}, s)));
}
setInterval(showText, 1000);

// ---- Input ----

/** @param {object} m */
function ask(m) {
  sent = true;
  send(m);
  render();
}

$("play").addEventListener("click", (/** @type {MouseEvent} */ ev) => {
  const el = ev.target instanceof Element ? ev.target.closest("[data-k]") : null;
  const k = el instanceof HTMLElement ? el.dataset.k : undefined;
  const g = game;
  if (!k || !g) return;
  if (k === "again" || k === "lobby") return ask({ t: k });
  if (!myMove()) return;
  if (g.phase === "choose" && (k === "draw" || k === "disc")) return ask({ t: "take", src: k });
  if (g.phase === "place") {
    if (k === "back" || (k === "disc" && g.held?.src === "disc")) return ask({ t: "back" });
    if (k === "keep") { tossing = false; return render(); }
    if (k === "toss" || k === "disc") {
      if (!downs(g, you)) return ask({ t: "refuse", i: null });
      tossing = true;
      return render();
    }
  }
  const [p, i] = k.split("-").map(Number);
  if (p !== you || i === undefined) return;
  if (g.phase === "setup") return ask({ t: "flip", i });
  if (g.phase === "place") {
    ask({ t: tossing ? "refuse" : "swap", i });
  }
});

// ---- Pictures for the rules, drawn with the same cards ----

/** @param {(string | 0 | null)[]} cells */
const mini = (cells) => h("div", { class: "mini" }, h("div", { class: "grid" }, ...cells.map((c) => card(c, { mini: true }))));
const word = (/** @type {string} */ s) => h("i", {}, s);

$("steps").replaceChildren(.../** @type {[Node[], string, string][]} */ ([
  [[mini([0, "4H", 0, 0, 0, 0, "QS", 0, 0])], "Set up", "Everyone gets nine cards face down in a 3×3 grid and turns over two. Then the top card of the draw pile starts the discard pile."],
  [[card(0), word("or"), card("3D")], "Pick a card", "On your turn, draw from the pile or take the top discard."],
  [[card("3D"), word("→"), card("QH")], "Swap it in", "Put your card in place of any of your nine, face up or face down. The old card goes on the discard pile."],
  [[card("9C"), word("→"), card(0)], "Or turn one over", "Drew a card you don’t want? Discard it and turn over any of your face-down cards."],
  [[mini(["7S", 0, "2H", "7D", "KC", 0, "7H", 0, "JS"]), word("→"), h("span", { class: "zero" }, "0")], "Clear a column", "Three matching cards in a column count as zero. The whole column is discarded."],
  [[mini([null, "KC", "2H", null, "3S", "AD", null, "XH", "4C"])], "Finish", "When a player’s cards are all face up, every other player gets one more turn. Then add up. Lowest score wins. If you went out and someone beats you, add 5 to your score."],
]).map(([pic, title, body]) => h("div", {}, h("div", { class: "pic", "aria-hidden": "true" }, ...pic), h("h3", {}, title), h("p", {}, body))));

$("vals").replaceChildren(...[["XH", "−5", "Joker"], ["KS", "0", "King"], ["AD", "1", "Ace"], ["7C", "2–10", "Face value"], ["JH", "10", "Jack"], ["QS", "20", "Queen"]]
  .map(([c = "", v = "", n = ""]) => h("div", {}, card(c), v, h("small", {}, n))));
$("fan").replaceChildren(card(0), card("KS"), card("XH"), card("QH"), card(0));
