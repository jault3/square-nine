// @ts-check
/**
 * Everything on screen is built from nodes and text, never from HTML strings. Player names can
 * therefore hold any characters, and the content security policy can forbid innerHTML outright.
 */

/** @typedef {Node | string | number | null | false | undefined} Child */

/** @param {string} id @returns {any} */
export const $ = (id) => document.getElementById(id);

/**
 * @param {string} tag
 * @param {Record<string, string | boolean | undefined>} [attrs]
 * @param {...Child} children
 * @returns {HTMLElement}
 */
export function h(tag, attrs = {}, ...children) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === true) el.setAttribute(k, "");
    else if (v !== false && v !== undefined) el.setAttribute(k, v);
  }
  el.append(...children.filter((c) => c !== null && c !== undefined && c !== false).map((c) => (c instanceof Node ? c : String(c))));
  return el;
}

const SVG = "http://www.w3.org/2000/svg";
/** Draw one of the symbols defined in index.html. @param {string} id @param {string} [cls] */
export function icon(id, cls = "") {
  const svg = document.createElementNS(SVG, "svg");
  const use = document.createElementNS(SVG, "use");
  if (cls) svg.setAttribute("class", cls);
  svg.setAttribute("aria-hidden", "true");
  use.setAttribute("href", "#" + id);
  svg.append(use);
  return svg;
}

/** Lay cards out in rows. @param {number} cols @param {...Child} cards */
export function gridOf(cols, ...cards) {
  const el = h("div", { class: "grid" }, ...cards);
  el.style.setProperty("--cols", String(cols));
  return el;
}

/** Player pictures, in seat order. */
export const AVATARS = ["J", "Q", "K", "X"];

/** @param {string} c */
export const rank = (c) => c.slice(0, -1);
/** @param {string} c */
export const value = (c) => /** @type {Record<string, number>} */ ({ X: -5, K: 0, A: 1, J: 10, Q: 20 })[rank(c)] ?? Number(rank(c));
/** Proper minus sign. @param {number} n */
export const num = (n) => String(n).replace("-", "−");

const NAMES = /** @type {Record<string, string>} */ ({ A: "ace", J: "jack", Q: "queen", K: "king", X: "joker" });
const SUITS = /** @type {Record<string, string>} */ ({ H: "hearts", D: "diamonds", S: "spades", C: "clubs" });
/** @param {string} c */
export const say = (c) => NAMES[rank(c)] ?? rank(c);
/** @param {string} c */
export const an = (c) => (/^(A|8)/.test(c) ? "an " : "a ") + say(c);
/** @param {string} c */
export const fullName = (c) => (rank(c) === "X" ? "joker" : `${say(c)} of ${SUITS[c.slice(-1)]}`);

/** @param {string} c @param {boolean} mini */
function face(c, mini) {
  const r = rank(c);
  const suit = c.slice(-1);
  if (r === "X") return [h("b", {}, mini ? icon("X") : "★"), icon("X", "art")];
  const court = "JQK".includes(r);
  return [h("b", {}, r), icon(suit, "s"), icon(court ? r : suit, court ? "art" : "big")];
}

/**
 * A card, or an empty outline for a cleared slot.
 * @param {string | 0 | null} c a card, 0 for face down, null for cleared
 * @param {{ key?: string, cls?: string, mini?: boolean, flip?: boolean, button?: string, on?: boolean, tag?: string | false }} [o]
 *   `button` is a label, and makes the card a button that works when `on`. `tag` is a small
 *   label on the card itself.
 */
export function card(c, o = {}) {
  if (c === null) return h("span", { class: "gap", "data-k": o.key });
  const red = c !== 0 && "HD".includes(c.slice(-1));
  const cls = ["card", red && "r", o.cls, o.flip && "flip", o.button && o.on && "can"].filter(Boolean).join(" ");
  const inside = c === 0 ? [icon("back", "bk")] : face(c, o.mini ?? false);
  if (o.flip) inside.push(icon("back", "bk cover"));
  if (o.tag) inside.push(h("span", { class: "tag" }, o.tag));
  return o.button
    ? h("button", { type: "button", class: cls, "data-k": o.key, "aria-label": o.button, disabled: !o.on }, ...inside)
    : h("span", { class: cls, "data-k": o.key }, ...inside);
}

// ---- Pictures for the rules, drawn with the same cards ----

/** @param {(string | 0 | null)[]} cells @param {number} [cols] */
export const mini = (cells, cols = 3) => h("div", { class: "mini" }, gridOf(cols, ...cells.map((c) => card(c, { mini: true }))));
/** @param {string} s */
export const word = (s) => h("i", {}, s);

/** Fill a rules section. @param {string} id @param {[pic: Node[], title: string, body: string][]} list */
export const lessons = (id, list) => $(id).replaceChildren(...list.map(([pic, title, body]) =>
  h("div", {}, h("div", { class: "pic", "aria-hidden": "true" }, ...pic), h("h3", {}, title), h("p", {}, body))));
