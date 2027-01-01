// @ts-check
/** What each game looks like in the browser. The server's list is in src/games.ts. */
import { $, card, h } from "./dom.js";
import { ui as garbage } from "./garbage.js";
import { ui as squareNine } from "./square-nine.js";

/**
 * @typedef {object} Game
 * @property {string} name
 * @property {string} blurb for the page that lists the games
 * @property {string} tagline
 * @property {string} lead
 * @property {(string | 0)[]} fan five cards to show off
 * @property {import("./table.js").TableUI} ui
 */

/** @type {Record<import("../src/protocol.ts").GameId, Game>} */
export const GAMES = {
  "square-nine": {
    name: "Square Nine",
    blurb: "Swap your nine cards, clear matching columns and finish with the lowest score.",
    tagline: "Lowest score wins",
    lead: "A card game for two to four. Start a game, send friends the link, and fill empty seats with computer players.",
    fan: [0, "KS", "XH", "QH", 0],
    ui: squareNine,
  },
  garbage: {
    name: "Garbage",
    blurb: "Race to line up ace to 10. Also known as Trash. Easy to learn, and good with kids.",
    tagline: "Fill your spots first",
    lead: "The card game also known as Trash, for two to four. Start a game, send friends the link, and fill empty seats with computer players.",
    fan: ["AH", "2C", "JD", "4S", 0],
    ui: garbage,
  },
};

$("games").replaceChildren(...Object.entries(GAMES).map(([id, g]) =>
  h("li", {}, h("a", { href: `/${id}`, "data-look": id },
    h("span", { class: "fan", "aria-hidden": "true" }, ...g.fan.map((c) => card(c))),
    h("strong", {}, g.name),
    h("span", {}, g.blurb),
    h("small", {}, "2 to 4 players")))));
