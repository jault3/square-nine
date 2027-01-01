// @ts-check
/** Garbage's side of the table, and the pictures for its rules. */
import { an, card, fullName, gridOf, h, lessons, mini, rank, say, word } from "./dom.js";
import { ask, beat, box, fly, myMove, name, render, t } from "./table.js";

/** @typedef {import("../src/garbage/protocol.ts").View} View */
/** @typedef {import("../src/garbage/protocol.ts").Event} Event */

/** What belongs in each spot. */
const SPOTS = ["A", "2", "3", "4", "5", "6", "7", "8", "9", "10"];
const WILDS = { J: "Jacks are wild", K: "Kings are wild", none: "No wild cards" };

/** @param {number} n */
const cards = (n) => `${n} ${n === 1 ? "card" : "cards"}`;
/** A word that fits "You" or a name. @param {number} p @param {string} mine @param {string} theirs */
const verb = (p, mine, theirs) => (p === t.you ? mine : theirs);

// ---- Playing steps ----

/** Show one step and wait until it has been seen. @param {Event} e @param {View} v */
async function play(e, v) {
  const late = "auto" in e && e.auto ? "Time ran out: " : "";
  // The player's own cards need no reading time, unless the next one ends the turn.
  const quick = "p" in e && e.p === t.you && !late && v.spots.length > 0;
  switch (e.t) {
    case "take": {
      const from = box(e.src);
      t.game = v;
      t.log = `${late}${name(e.p)} ${e.src === "disc" ? verb(e.p, "take", "takes") : verb(e.p, "draw", "draws")} ${an(e.c)}.`;
      if (e.src === "draw") t.flipping.add("held");
      render();
      fly("held", from);
      return quick ? beat(0, 650) : beat(700, 650);
    }
    case "place": {
      const held = box("held");
      const key = `${e.p}-${e.i}`;
      const slot = box(key);
      // A wild that comes back was face up already.
      const wasUp = t.game?.players[e.p]?.g[e.i] !== 0;
      t.game = v;
      t.marks.set(e.p, e.i);
      const done = v.phase === "over";
      t.log = done ? `${name(e.p)} filled the last spot!`
        : `${late}${name(e.p)} ${wasUp ? verb(e.p, "get", "gets") + " back" : verb(e.p, "turn", "turns") + " up"} ${an(e.up)}.`;
      if (!wasUp && v.held) t.flipping.add("held");
      render();
      fly(key, held);
      fly(v.held ? "held" : "disc", slot);
      if (done) return beat(1100, 1200);
      return quick ? beat(0, 650) : beat(600, 650);
    }
    case "toss": {
      const held = box("held");
      t.game = v;
      t.log = `${name(e.p)} can’t use ${an(e.c)}.`;
      render();
      fly("disc", held);
      return beat(600, 520);
    }
  }
}

// ---- Drawing ----

/** @param {View} g @param {number} i */
function status(g, i) {
  const left = (g.players[i]?.g ?? []).filter((c) => c === 0).length;
  return left ? `${left} to go` : "Done";
}

/** @param {View} g @param {number} i @param {boolean} big */
function grid(g, i, big) {
  const cells = g.players[i]?.g ?? [];
  const open = big && myMove() && g.phase === "place" ? g.spots : [];
  return gridOf(Math.min(cells.length, 5), ...cells.map((c, k) => {
    const spot = SPOTS[k] ?? "";
    const wild = c !== 0 && rank(c) !== spot;
    const won = g.phase === "over" && g.won === i;
    const cls = [won ? t.busy && "match" : t.marks.get(i) === k && "new", wild && "wild"].filter(Boolean).join(" ");
    const label = `${say(spot + "H")} spot: ${c ? fullName(c) + (wild ? ", wild" : "") : "face down"}`;
    return card(c, {
      key: `${i}-${k}`, cls, mini: !big, tag: big && (c === 0 || wild) && spot,
      ...(big && { button: label[0]?.toUpperCase() + label.slice(1), on: open.includes(k) }),
    });
  }));
}

/** @param {View} g @returns {[string, string]} */
function text(g) {
  if (g.turn !== t.you) return ["", t.log];
  if (g.phase === "choose") return [g.usable && g.disc ? `Draw a card, or take the ${say(g.disc)}.` : "Draw a card.", t.log];
  if (!g.held) return ["", ""];
  return rank(g.held) === g.wild
    ? [`The ${say(g.held)} is wild. Put it in any open spot.`, ""]
    : [`Put the ${say(g.held)} in its spot.`, ""];
}

/** @param {View} g */
function piles(g) {
  const choose = myMove() && g.phase === "choose";
  return [
    h("div", { class: "pile stack" }, card(0, { key: "draw", button: `Draw pile, ${cards(g.draw)}`, on: choose }), "Draw"),
    h("div", { class: "pile" }, card(g.held, { key: "held", flip: t.flipping.has("held") }), WILDS[g.wild]),
    h("div", { class: "pile" },
      card(g.disc, { key: "disc", ...(g.disc && { button: `Discard pile, ${fullName(g.disc)} on top`, on: choose && g.usable }) }), "Discard"),
  ];
}

/** @param {View} g */
function results(g) {
  const won = g.won ?? 0;
  const rows = g.players.map((p, i) => ({ ...p, i })).sort((a, b) => a.size - b.size);
  return {
    title: `${name(won)} ${verb(won, "win", "wins")} the ${g.champion ? "game" : "round"}`,
    table: h("table", {},
      h("thead", {}, h("tr", {}, h("th", {}, "Player"), h("th", {}, `Round ${g.round}`), h("th", {}, g.champion ? "Finished on" : "Next round"))),
      h("tbody", {}, ...rows.map((p) => h("tr", { class: p.i === won ? "win" : "" },
        h("td", {}, name(p.i)),
        h("td", {}, `${p.g.filter(Boolean).length} of ${p.g.length}`),
        h("td", {}, p.size ? cards(p.size) : "All done"))))),
    again: g.champion ? "Play a new game" : "Next round",
    lobby: g.champion ? "Change players" : "End game and change players",
  };
}

// ---- Input ----

/** @param {View} g @param {string} k */
function tap(g, k) {
  if (g.phase === "choose" && (k === "draw" || k === "disc")) return ask({ t: "take", src: k });
  const [p, i] = k.split("-").map(Number);
  if (g.phase === "place" && p === t.you && i !== undefined) ask({ t: "place", i });
}

/** @type {import("./table.js").TableUI} */
export const ui = { phases: ["choose", "place"], play, status, grid, piles, buttons: () => [], text, results, tap };

// ---- Pictures for the rules ----

lessons("garbage-steps", [
  [[mini(Array(10).fill(0), 5)], "Set up", "Everyone gets ten cards face down in two rows of five. The spots count up from ace to 10."],
  [[card(0), word("or"), card("4D")], "Pick a card", "On your turn, draw from the pile. You can take the top discard instead if it fits one of your open spots."],
  [[mini(["AH", 0, 0, "4D", 0, 0, 0, 0, "9C", 0], 5)], "Put it in its spot", "Aces go first, then 2s, up to 10. Pick up the card that was hidden there, and play that too if it fits."],
  [[card("QS"), word("or"), card("4H")], "Stop at garbage", "Keep going until you turn up a card you can’t use, such as a queen or a number you already have. Discard it, and your turn is over."],
  [[card("JD"), word("→"), card(0, { tag: "7" })], "Use wild cards", "Jacks are usually wild and fit any open spot. Find the real card for that spot later, and you get the jack back to use again."],
  [[mini(["AD", "2S", "3H"], 3), word("→"), mini([0, 0], 2)], "Get down to one", "Fill every spot first to win the round. You get one card fewer in the next. Win a round with only one card, and you win the game."],
]);
