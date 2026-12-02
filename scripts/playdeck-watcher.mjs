#!/usr/bin/env node
/**
 * PlayDeck watcher — listen-only.
 *
 * Connects to PlayDeck's WebSocket (default ws://10.66.23.180:11411), keeps the latest
 * `project|{json}` message (the full block/clip tree) and pushes a slim clip list to the
 * lineup app, which compares it with the day's lineup (pre-lesson media check).
 * It NEVER sends anything to PlayDeck.
 *
 * Env:
 *   PLAYDECK_WS        host:port of PlayDeck's WebSocket        (default 10.66.23.180:11411)
 *   LINEUP_URL         base URL of the lineup app               (default http://localhost:3000)
 *   NEXT_PUBLIC_API_TOKEN   token for the x-api-token header (required by the app's middleware)
 *   PUSH_INTERVAL_SEC  heartbeat push interval                  (default 10)
 *
 * Run under PM2:  pm2 start scripts/playdeck-watcher.mjs --name playdeck-watcher
 */
import WebSocket from "ws";
import { slimProject } from "./playdeck-slim.mjs";

const WS_URL = `ws://${process.env.PLAYDECK_WS || "10.66.23.180:11411"}`;
const APP = (process.env.LINEUP_URL || "http://localhost:3000").replace(/\/$/, "");
const TOKEN = process.env.NEXT_PUBLIC_API_TOKEN || "";
const PUSH_MS = Number(process.env.PUSH_INTERVAL_SEC || 10) * 1000;

let latest = null; // slim clip array
let dirty = false;
let lastPushAt = 0;
let backoff = 1000;
let outageLogged = false; // PlayDeck is only on during lives: log an outage once, not on every retry
let connected = false; // only push while the socket is open, so a dead link goes stale in the app

const log = (...a) => console.log(new Date().toISOString(), ...a);

async function push() {
  if (!latest || !connected) return;
  try {
    const res = await fetch(`${APP}/api/playout/project-snapshot`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-api-token": TOKEN },
      body: JSON.stringify({ clips: latest }),
    });
    if (!res.ok) log("push failed", res.status);
    else { lastPushAt = Date.now(); dirty = false; }
  } catch (e) {
    log("push error", e.message);
  }
}

function connect() {
  // Windows silently drops packets to a closed port, so without a handshake timeout each attempt
  // would hang for ~2 min — and we want to notice PlayDeck starting within seconds.
  const ws = new WebSocket(WS_URL, { handshakeTimeout: 5000 });
  ws.on("open", () => { connected = true; outageLogged = false; log("connected", WS_URL); backoff = 1000; });
  ws.on("message", (m) => {
    const s = m.toString();
    if (!s.startsWith("project|")) return;
    try {
      latest = slimProject(JSON.parse(s.slice("project|".length)));
      dirty = true;
      // Push promptly on change, but not more often than every 2s.
      if (Date.now() - lastPushAt > 2000) push();
    } catch (e) {
      log("bad project message", e.message);
    }
  });
  ws.on("error", (e) => { if (!outageLogged) { log("PlayDeck unreachable (", e.message, ") — retrying quietly"); outageLogged = true; } });
  ws.on("close", () => {
    connected = false;
    if (!outageLogged) { log("connection closed — retrying"); outageLogged = true; }
    setTimeout(connect, backoff);
    backoff = Math.min(backoff * 2, 10000);
  });
}

// Heartbeat: even if nothing changed, keep the snapshot fresh so the app can tell
// "PlayDeck connected, nothing changed" apart from "watcher/PlayDeck is down".
setInterval(() => { if (latest && (dirty || Date.now() - lastPushAt >= PUSH_MS)) push(); }, 2000);

log("playdeck-watcher starting →", WS_URL, "→", APP);
connect();
