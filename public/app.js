// @ts-check
/** Screens, forms and the connection to the room. */
import { $, AVATARS, card, h, icon } from "./dom.js";
import { GAMES } from "./games.js";
import * as table from "./table.js";

/** @typedef {import("../src/protocol.ts").ServerMessage} ServerMessage */
/** @typedef {import("../src/protocol.ts").RoomView} RoomView */
/** @typedef {import("../src/protocol.ts").GameId} GameId */

const NAME_KEY = "square-nine-name";
const SCREENS = ["pick", "home", "join", "lobby", "play"];

/** @param {string} name */
function show(name) {
  if ($(name).hidden) scrollTo({ top: 0, behavior: "instant" });
  for (const s of SCREENS) $(s).hidden = s !== name;
  const inRoom = name === "lobby" || name === "play";
  $("leave").hidden = !inRoom;
  $("all").hidden = inRoom || name === "pick";
}

/** @param {string} [text] */
function notice(text = "") {
  $("notice").textContent = text;
  $("notice").hidden = !text;
}

/** The game on screen, or null on the page that lists them. @type {GameId | null} */
let kind = null;

/** Dress the page for a game: its name, colours, rules and table. @param {GameId | null} to */
function setGame(to) {
  kind = to;
  const g = to && GAMES[to];
  document.body.dataset.game = to ?? "";
  for (const el of document.querySelectorAll("[data-for]")) {
    if (el instanceof HTMLElement) el.hidden = el.dataset.for !== to;
  }
  document.title = $("brand").textContent = g ? g.name : "Card Games";
  $("brand").setAttribute("href", to ? `/${to}` : "/");
  $("to-rules").hidden = !g;
  $("theme").setAttribute("content", getComputedStyle($("top")).backgroundColor);
  if (!g) return;
  $("to-rules").setAttribute("href", `#${to}-rules`);
  $("fan").replaceChildren(...g.fan.map((c) => card(c)));
  $("tagline").textContent = g.tagline;
  $("lead").textContent = g.lead;
  table.use(g.ui);
}

/** The game in the address, such as /garbage. @returns {GameId | null} */
function gameInPath() {
  const name = location.pathname.slice(1);
  return Object.hasOwn(GAMES, name) ? /** @type {GameId} */ (name) : null;
}

/** The room code in the address, if there is one. */
const codeInPath = () => /^\/r\/([2-9A-Z]{8})$/.exec(location.pathname)?.[1] ?? null;

/** Back to the start page of the game on screen, or to the list of games. @param {string} [why] */
function goHome(why) {
  disconnect();
  const path = kind ? `/${kind}` : "/";
  if (location.pathname !== path) history.replaceState(null, "", path);
  show(kind ? "home" : "pick");
  notice(why);
}

/**
 * @param {string} path @param {object} [body]
 * @returns {Promise<{ status: number, data: any }>} status 0 when the server can't be reached
 */
async function api(path, body) {
  try {
    const r = await fetch("/api/rooms" + path, body && {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return { status: r.status, data: await r.json() };
  } catch {
    return { status: 0, data: { error: "Can’t reach the server. Check your connection and try again." } };
  }
}

// ---- Forms ----

/** @param {string} id @param {(data: FormData) => Promise<string | void>} run returns an error to show */
function form(id, run) {
  /** @type {HTMLFormElement} */
  const f = $(id);
  const error = /** @type {HTMLElement} */ (f.querySelector(".error"));
  f.addEventListener("submit", async (e) => {
    e.preventDefault();
    const b = f.querySelector("button");
    if (!b || b.disabled) return;
    b.disabled = true;
    error.textContent = "";
    error.textContent = (await run(new FormData(f))) ?? "";
    b.disabled = false;
  });
}

/** @param {FormData} data */
function rememberName(data) {
  const name = String(data.get("name") ?? "").trim();
  try { localStorage.setItem(NAME_KEY, name); } catch {}
  return name;
}

form("create", async (data) => {
  const r = await api("", { kind, name: rememberName(data) });
  if (r.status !== 201) return r.data.error;
  history.pushState(null, "", `/r/${r.data.code}`);
  notice();
  connect(r.data.code);
});

/** A code works from any page: the room knows which game it is. */
for (const id of ["find", "pick-find"]) form(id, async (data) => {
  const typed = String(data.get("code") ?? "").toUpperCase();
  const code = (/\/R\/([^/?#]+)/.exec(typed)?.[1] ?? typed).replace(/[^0-9A-Z]/g, "");
  if (!/^[2-9A-Z]{8}$/.test(code)) return "Codes have 8 letters and numbers, like K7QP 4MXT.";
  const r = await api(`/${code}`);
  if (r.status !== 200) return r.data.error;
  history.pushState(null, "", `/r/${code}`);
  await open(code, r);
});

form("enter", async (data) => {
  const code = codeInPath();
  if (!code) return goHome();
  const r = await api(`/${code}/join`, { name: rememberName(data) });
  if (r.status !== 200 && r.status !== 201) return r.data.error;
  connect(code);
});

/** Decide what to show for a room link. @param {string} code @param {{ status: number, data: any }} [known] */
async function open(code, known) {
  const r = known ?? (await api(`/${code}`));
  if (r.status !== 200) return goHome(r.data.error);
  notice();
  setGame(r.data.kind);
  if (r.data.you) return connect(code);
  const names = /** @type {string[]} */ (r.data.names);
  const list = names.length > 1 ? `${names.slice(0, -1).join(", ")} and ${names.at(-1)}` : names[0];
  $("join-title").textContent = r.data.open ? `Join a game of ${kind && GAMES[kind].name}` : r.data.playing ? "This game has started" : "This game is full";
  $("join-who").textContent = r.data.open ? `${list} ${names.length > 1 ? "are" : "is"} waiting.` : `${list} ${names.length > 1 ? "are" : "is"} playing. Ask them to add you next time.`;
  $("join-open").hidden = !r.data.open;
  show("join");
}

// ---- Connection ----

/** @type {WebSocket | null} */
let ws = null;
let code = "";
let tries = 0;
let heard = 0;
let leaving = false;
/** @type {ReturnType<typeof setTimeout> | undefined} */
let retry;

function disconnect() {
  clearTimeout(retry);
  const old = ws;
  ws = null;
  code = "";
  leaving = false;
  old?.close();
  table.clear();
}

/** @param {string} to */
function connect(to) {
  clearTimeout(retry);
  ws?.close();
  code = to;
  const s = new WebSocket(`${location.protocol === "https:" ? "wss" : "ws"}://${location.host}/api/rooms/${to}/ws`);
  ws = s;
  heard = Date.now();
  s.addEventListener("message", (e) => {
    if (ws !== s) return;
    heard = Date.now();
    if (e.data !== "pong") receive(JSON.parse(e.data));
  });
  s.addEventListener("close", (e) => { if (ws === s) closed(e.code); });
}

/** @param {number} why matches CLOSE in src/room.ts */
function closed(why) {
  if (why === 4001) return goHome(leaving ? "" : "The host removed you from that game.");
  if (why === 4004) return goHome(leaving ? "" : "That game has ended.");
  table.offline();
  if (why === 4009) return notice("This game is open in another tab. Reload this page to play here.");
  notice("Connection lost. Reconnecting…");
  // Back off, with some randomness so everyone doesn't return at the same instant.
  const wait = Math.min(8000, 400 * 2 ** tries++) * (0.7 + Math.random() * 0.6);
  retry = setTimeout(reconnect, wait);
}

async function reconnect() {
  const to = code;
  if (!to) return;
  const r = await api(`/${to}`);
  if (to !== code) return;
  if (r.status === 404) return goHome("That game has ended.");
  if (r.status === 200 && !r.data.you) return goHome("You’re no longer in that game.");
  if (r.status !== 200) return closed(0);
  connect(to);
}

// Phones drop sockets silently, so check for life and reconnect as soon as the page is back.
setInterval(() => {
  if (ws?.readyState !== WebSocket.OPEN) return;
  if (Date.now() - heard > 45_000) ws.close();
  else ws.send("ping");
}, 20_000);
document.addEventListener("visibilitychange", () => {
  if (document.hidden || !code) return;
  if (ws?.readyState === WebSocket.OPEN) return ws.send("ping");
  if (ws?.readyState === WebSocket.CONNECTING) return;
  clearTimeout(retry);
  void reconnect();
});

/** @param {object} m */
const send = (m) => { if (ws?.readyState === WebSocket.OPEN) ws.send(JSON.stringify(m)); };
table.onSend(send);

/** @param {ServerMessage} m */
function receive(m) {
  switch (m.t) {
    case "sync":
      tries = 0;
      notice();
      if (m.room.kind !== kind) setGame(m.room.kind);
      lobby(m.room, m.you);
      if (m.game) {
        show("play");
        table.sync(m.game, m.room, m.you, m.left);
      } else {
        table.clear();
        show("lobby");
      }
      return;
    case "room":
      lobby(m.room, m.you);
      return table.setRoom(m.room, m.you, m.left);
    case "steps":
      return table.addSteps(m.steps, m.left);
    case "no":
      return table.refused();
  }
}

// ---- Lobby ----

let playing = false;

/** @param {RoomView} r @param {number} you */
function lobby(r, you) {
  playing = r.playing;
  const host = r.host === you;
  $("code").textContent = `${r.code.slice(0, 4)} ${r.code.slice(4)}`;
  const rows = r.seats.map((s, i) => h("li", {},
    icon(AVATARS[i] ?? "J"),
    h("span", {}, s.name, h("small", {}, s.bot ? "Computer" : [i === you && "You", i === r.host && "Host", !s.online && "Away"].filter(Boolean).join(", ") || "Ready")),
    host && i !== you && h("button", { type: "button", class: "btn", "data-seat": String(i), "aria-label": `Remove ${s.name}` }, "Remove")));
  while (rows.length < 4) rows.push(h("li", { class: "empty" }, "Open seat"));
  $("seats").replaceChildren(...rows);
  $("host-tools").hidden = !host;
  $("add-bot").disabled = r.seats.length >= 4;
  $("start").disabled = r.seats.length < 2;
  $(`skill-${r.skill}`).checked = $(`wild-${r.wild}`).checked = true;
  $("lobby-note").textContent = host
    ? r.seats.length < 2 ? "You need at least two players." : ""
    : `Waiting for ${r.seats[r.host]?.name ?? "the host"} to start.`;
}

$("seats").addEventListener("click", (/** @type {MouseEvent} */ e) => {
  const b = e.target instanceof Element ? e.target.closest("[data-seat]") : null;
  if (b instanceof HTMLElement) send({ t: "remove", seat: Number(b.dataset.seat) });
});
$("add-bot").addEventListener("click", () => send({ t: "addBot" }));
$("start").addEventListener("click", () => send({ t: "start" }));
for (const skill of ["relaxed", "sharp"]) $(`skill-${skill}`).addEventListener("change", () => send({ t: "skill", skill }));
for (const wild of ["J", "K", "none"]) $(`wild-${wild}`).addEventListener("change", () => send({ t: "wild", wild }));

const canShare = typeof navigator.share === "function";
$("share").textContent = canShare ? "Share link" : "Copy link";
$("share").addEventListener("click", async () => {
  const url = location.origin + location.pathname;
  try {
    if (canShare) return await navigator.share({ title: document.title, url });
    await navigator.clipboard.writeText(url);
    $("share").textContent = "Copied";
    setTimeout(() => { $("share").textContent = "Copy link"; }, 1500);
  } catch (e) {
    // Closing the share sheet isn't a failure.
    if (!(e instanceof DOMException && e.name === "AbortError")) notice(`Copy this link: ${url}`);
  }
});

$("leave").addEventListener("click", () => {
  $("confirm-text").textContent = playing ? "A computer player will take over your cards. You can’t come back to this game." : "Your seat will open up for someone else.";
  $("confirm").showModal();
});
$("stay").addEventListener("click", () => $("confirm").close());
$("go").addEventListener("click", () => {
  $("confirm").close();
  if (ws?.readyState !== WebSocket.OPEN) return goHome();
  leaving = true;
  send({ t: "leave" });
});

// ---- Start ----

function start() {
  const to = codeInPath();
  setGame(gameInPath());
  if (to) void open(to);
  else goHome();
}
try {
  const name = localStorage.getItem(NAME_KEY) ?? "";
  $("create-name").value = $("enter-name").value = name;
} catch {}
window.addEventListener("popstate", () => { disconnect(); start(); });
start();
