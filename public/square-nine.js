// @ts-check
/** Square Nine's side of the table, and the pictures for its rules. */
import { $, an, card, fullName, gridOf, h, lessons, mini, num, rank, say, value, word } from "./dom.js";
import { ask, beat, box, fly, myMove, name, render, t } from "./table.js";

/** @typedef {import("../src/square-nine/protocol.ts").View} View */
/** @typedef {import("../src/square-nine/protocol.ts").Event} Event */

/** Throwing away the drawn card: the next tap picks which card to turn over. */
let tossing = false;

/** @param {View} v @param {number} p */
function matched(v, p) {
  const g = v.players[p]?.g ?? [];
  return [0, 1, 2].filter((c) => {
    const [a, b, d] = [g[c], g[c + 3], g[c + 6]];
    return a && b && d && rank(a) === rank(b) && rank(b) === rank(d);
  });
}

/** Show one step and wait until it has been seen. @param {Event} e @param {View} v */
async function play(e, v) {
  const late = "auto" in e && e.auto ? "Time ran out: " : "";
  switch (e.t) {
    case "flip": {
      t.game = v;
      t.flipping.add(`${e.p}-${e.i}`);
      const up = /** @type {string[]} */ ((v.players[e.p]?.g ?? []).filter(Boolean));
      t.log = up.length > 1 ? `${late}${name(e.p)} turned over ${up.map(an).join(" and ")}.` : "";
      render();
      return up.length > 1 ? beat(1250, 650) : beat(e.p === t.you ? 0 : 300, e.p === t.you ? 0 : 650);
    }
    case "take": {
      const from = box(e.src);
      t.game = v;
      const c = v.held?.c ?? "";
      t.log = `${late}${name(e.p)} ${e.p === t.you ? (e.src === "disc" ? "took" : "drew") : e.src === "disc" ? "takes" : "draws"} ${an(c)}.`;
      render();
      fly("held", from);
      return e.p === t.you && !late ? undefined : beat(780, 520);
    }
    case "back": {
      const from = box("held");
      t.game = v;
      t.log = "";
      render();
      fly("disc", from);
      return e.p === t.you ? undefined : beat(200, 520);
    }
    case "swap": {
      const held = box("held");
      const slot = box(`${e.p}-${e.i}`);
      t.game = v;
      t.marks.set(e.p, e.i);
      t.log = `${name(e.p)} ${e.src === "disc" ? "took" : "drew"} ${an(e.c)} and swapped out ${an(e.old)}.`;
      render();
      fly(`${e.p}-${e.i}`, held);
      fly("disc", slot);
      return matched(v, e.p).length ? beat(800, 1200) : beat(680, 520);
    }
    case "refuse": {
      const held = box("held");
      t.game = v;
      if (e.i === null) t.marks.delete(e.p);
      else {
        t.marks.set(e.p, e.i);
        t.flipping.add(`${e.p}-${e.i}`);
      }
      t.log = `${name(e.p)} threw away ${an(e.c)}${e.up ? ` and turned over ${an(e.up)}` : ""}.`;
      render();
      fly("disc", held);
      return matched(v, e.p).length ? beat(800, 1850) : beat(850, 650);
    }
    case "next":
      t.game = v;
      if (e.cleared) t.log = `${name(e.p)} cleared a column.`;
      render();
      return v.phase === "over" || v.turn === t.you ? undefined : beat(700);
  }
}

// ---- Drawing ----

/** @param {View} g @param {number} p */
const downs = (g, p) => (g.players[p]?.g ?? []).filter((c) => c === 0).length;

/** @param {View} g @param {number} i */
function status(g, i) {
  const p = g.players[i];
  if (!p) return "";
  if (g.phase === "over") return `${num(p.score)} ${p.score === 1 ? "point" : "points"}`;
  return `${num(p.g.reduce((/** @type {number} */ sum, c) => sum + (c ? value(c) : 0), 0))} showing`;
}

/** @param {View} g @param {number} i @param {boolean} big */
function grid(g, i, big) {
  const glow = g.phase === "settle" && i === g.turn ? matched(g, i) : [];
  const active = big && myMove();
  return gridOf(3, ...(g.players[i]?.g ?? []).map((c, k) => {
    const key = `${i}-${k}`;
    const match = glow.includes(k % 3);
    const cls = [t.marks.get(i) === k && g.phase !== "over" && !match && "new", match && "match"].filter(Boolean).join(" ");
    const place = `Row ${Math.floor(k / 3) + 1}, column ${(k % 3) + 1}: ${c ? fullName(c) : "face down"}`;
    return card(c, {
      key, cls, mini: !big, flip: t.flipping.has(key),
      ...(big && { button: place, on: active && (g.phase === "setup" || tossing ? c === 0 : g.phase === "place") }),
    });
  }));
}

/** @param {View} g @returns {[string, string]} */
function text(g) {
  const out = g.out === null ? "" : `${name(g.out)} ${g.out === t.you ? "are" : "is"} done. `;
  if (g.turn !== t.you) return ["", out || t.log];
  if (g.phase === "setup") return [downs(g, t.you) === 9 ? "Turn over two of your cards." : "Turn over one more.", ""];
  if (g.phase === "choose") return ["Draw a card, or take the discard.", out ? out + "This is your last turn." : t.log];
  if (tossing) return ["Turn over any face-down card.", ""];
  return [g.held ? `Tap a card to swap for the ${say(g.held.c)}.` : "", ""];
}

/** @param {View} g */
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

/** @param {View} g */
function buttons(g) {
  if (!myMove() || g.phase !== "place") return [];
  const b = (/** @type {string} */ k, /** @type {string} */ label, quiet = true) =>
    h("button", { type: "button", class: quiet ? "btn quiet" : "btn", "data-k": k }, label);
  if (g.held?.src === "disc") return [b("back", "Put it back")];
  if (tossing) return [b("keep", "Keep it instead")];
  return [b("toss", downs(g, t.you) ? "Discard it and turn one over" : "Discard it", false)];
}

/** @param {View} g */
function results(g) {
  const rows = g.players.map((p, i) => ({ ...p, i })).sort((a, b) => a.score - b.score);
  const best = rows[0]?.score;
  const winners = rows.filter((p) => p.score === best);
  const title = winners.length > 1 ? `${winners.map((p) => name(p.i)).join(" and ")} tie` : winners[0]?.i === t.you ? "You win" : `${name(winners[0]?.i ?? 0)} wins`;
  return {
    title,
    table: h("table", {},
      h("thead", {}, h("tr", {}, h("th", {}, "Player"), h("th", {}, `Round ${g.round}`), h("th", {}, "Total"))),
      h("tbody", {}, ...rows.map((p) => h("tr", { class: p.score === best ? "win" : "" },
        h("td", {}, name(p.i), p.pen > 0 && h("small", {}, `${num(p.score - p.pen)} + ${p.pen} penalty for going out`)),
        h("td", {}, num(p.score)), h("td", {}, num(p.total)))))),
    again: "Play another round",
    lobby: "Change players",
  };
}

// ---- Input ----

/** @param {View} g @param {string} k */
function tap(g, k) {
  if (g.phase === "choose" && (k === "draw" || k === "disc")) return ask({ t: "take", src: k });
  if (g.phase === "place") {
    if (k === "back" || (k === "disc" && g.held?.src === "disc")) return ask({ t: "back" });
    if (k === "keep") { tossing = false; return render(); }
    if (k === "toss" || k === "disc") {
      if (!downs(g, t.you)) return ask({ t: "refuse", i: null });
      tossing = true;
      return render();
    }
  }
  const [p, i] = k.split("-").map(Number);
  if (p !== t.you || i === undefined) return;
  if (g.phase === "setup") return ask({ t: "flip", i });
  if (g.phase === "place") ask({ t: tossing ? "refuse" : "swap", i });
}

/** @type {import("./table.js").TableUI} */
export const ui = {
  phases: ["setup", "choose", "place"],
  idle() { tossing = false; },
  play, status, grid, piles, buttons, text, results, tap,
};

// ---- Pictures for the rules, drawn with the same cards ----

lessons("nine-steps", [
  [[mini([0, "4H", 0, 0, 0, 0, "QS", 0, 0])], "Set up", "Everyone gets nine cards face down in a 3×3 grid and turns over two. Then the top card of the draw pile starts the discard pile."],
  [[card(0), word("or"), card("3D")], "Pick a card", "On your turn, draw from the pile or take the top discard."],
  [[card("3D"), word("→"), card("QH")], "Swap it in", "Put your card in place of any of your nine, face up or face down. The old card goes on the discard pile."],
  [[card("9C"), word("→"), card(0)], "Or turn one over", "Drew a card you don’t want? Discard it and turn over any of your face-down cards."],
  [[mini(["7S", 0, "2H", "7D", "KC", 0, "7H", 0, "JS"]), word("→"), h("span", { class: "zero" }, "0")], "Clear a column", "Three matching cards in a column count as zero. The whole column is discarded."],
  [[mini([null, "KC", "2H", null, "3S", "AD", null, "XH", "4C"])], "Finish", "When a player’s cards are all face up, every other player gets one more turn. Then add up. Lowest score wins. If you went out and someone beats you, add 5 to your score."],
]);

$("nine-values").replaceChildren(...[["XH", "−5", "Joker"], ["KS", "0", "King"], ["AD", "1", "Ace"], ["7C", "2–10", "Face value"], ["JH", "10", "Jack"], ["QS", "20", "Queen"]]
  .map(([c = "", v = "", n = ""]) => h("div", {}, card(c), v, h("small", {}, n))));
