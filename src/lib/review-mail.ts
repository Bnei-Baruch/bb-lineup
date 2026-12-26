/**
 * Mail to the approvers when a replaced (or added) lesson resets approvals on /review.
 * Changes wait in the ReviewMail table and go out as one mail: 10 minutes after the last change,
 * at most 60 minutes after the first. Off unless review-mail-to.txt has addresses and
 * GMAIL_USER, GMAIL_APP_PASSWORD and MAIL_FROM are all set.
 */
import { spawn } from "child_process";
import { randomUUID } from "crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "fs";
import { tmpdir } from "os";
import path from "path";
import { prisma } from "@/lib/prisma";
import { DAY_NAMES, dayDate } from "@/lib/dates";

const QUIET_MS = 10 * 60_000;
const MAX_WAIT_MS = 60 * 60_000;
const RETRY_MS = 10 * 60_000;
/** A claim older than this belongs to a process that died mid-send (curl gives up after 60s). */
const LEASE_MS = 10 * 60_000;
const TICK_MS = 30_000;
const SITE = "https://lineup.kab.info";

function config() {
  const env = (k: string) => (process.env[k] ?? "").replace(/[\r\n]/g, "").trim();
  const user = env("GMAIL_USER");
  const pass = env("GMAIL_APP_PASSWORD");
  const from = env("MAIL_FROM");
  let to: string[] = [];
  try {
    to = readFileSync(path.join(process.cwd(), "review-mail-to.txt"), "utf8")
      .split("\n")
      .map((l) => l.replace(/#.*/, "").trim())
      .filter((l) => l.includes("@"));
  } catch {
    // no file: mail off
  }
  return user && pass && from && to.length ? { user, pass, from, to } : null;
}

/** "YYYY-MM-DD HH:MM" in Israel — comparable as a string. */
function israelStamp(d: Date): string {
  return new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Jerusalem", dateStyle: "short", timeStyle: "short" }).format(d);
}

async function isPastBroadcast(dayId: string, now: Date): Promise<boolean> {
  const day = await prisma.lineupDay.findUnique({ where: { id: dayId }, include: { lineup: { select: { weekStart: true } } } });
  if (!day) return true;
  const date = dayDate(day.lineup.weekStart, day.dayOfWeek).toISOString().slice(0, 10);
  // Without an end time: the morning lesson ends 05:20; a later session counts until the day is over.
  const end = day.broadcastEndTime ?? (day.sessionIndex === 0 ? "05:20" : "23:59");
  return israelStamp(now) > `${date} ${end.padStart(5, "0").slice(0, 5)}`;
}

export interface QueuedChange {
  part: number;
  previous: string | null;
  current: string | null;
}

/** Called by syncDayReview after it reset approvals. `hadMarks`: the day had ReviewMark rows before. */
export async function queueReviewMail(dayId: string, changes: QueuedChange[], hadMarks: boolean, now = new Date()): Promise<void> {
  if (!config()) return;
  // A second replacement in a row may find no marks left (the first one removed them).
  if (!hadMarks && !(await prisma.reviewMail.count({ where: { dayId } }))) return;
  if (await isPastBroadcast(dayId, now)) return;
  await prisma.reviewMail.createMany({ data: changes.map((c) => ({ dayId, ...c, createdAt: now })) });
}

/** Sends what is due. Safe to call from overlapping places: rows are claimed before sending. */
export async function flushReviewMail(now = new Date()): Promise<"sent" | "failed" | "waiting" | "off" | "idle"> {
  const free = { OR: [{ claim: null }, { claimedAt: { lt: new Date(now.getTime() - LEASE_MS) } }] };
  const rows = await prisma.reviewMail.findMany({ where: free, orderBy: { createdAt: "asc" } });
  if (!rows.length) return "idle";
  const first = rows[0].createdAt.getTime();
  const last = rows[rows.length - 1].createdAt.getTime();
  const due = Math.min(last + QUIET_MS, first + MAX_WAIT_MS);
  if (now.getTime() < due || rows.some((r) => r.sendAfter && r.sendAfter > now)) return "waiting";

  const claim = randomUUID();
  const ids = rows.map((r) => r.id);
  const claimed = await prisma.reviewMail.updateMany({ where: { id: { in: ids }, ...free }, data: { claim, claimedAt: now } });
  if (claimed.count !== ids.length) {
    await prisma.reviewMail.updateMany({ where: { claim }, data: { claim: null, claimedAt: null } });
    return "waiting";
  }

  try {
    const cfg = config();
    const mail = cfg && (await buildMail(rows));
    if (cfg && mail) await sendMail(cfg, mail);
    await prisma.reviewMail.deleteMany({ where: { claim } });
    return cfg && mail ? "sent" : "off";
  } catch (e) {
    console.error("[review-mail] send failed, retrying in 10 minutes:", e instanceof Error ? e.message : e);
    await prisma.reviewMail.updateMany({ where: { claim }, data: { claim: null, claimedAt: null, sendAfter: new Date(now.getTime() + RETRY_MS) } });
    return "failed";
  }
}

// ─── The message ─────────────────────────────────────────────────────────────

interface Mail {
  subject: string;
  text: string;
  html: string;
}

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

async function buildMail(rows: (QueuedChange & { dayId: string })[]): Promise<Mail | null> {
  const days = await prisma.lineupDay.findMany({
    where: { id: { in: Array.from(new Set(rows.map((r) => r.dayId))) } },
    include: { lineup: { select: { weekStart: true } } },
  });
  if (!days.length) return null;
  const dated = days
    .map((d) => ({ ...d, date: dayDate(d.lineup.weekStart, d.dayOfWeek) }))
    .sort((a, b) => a.date.getTime() - b.date.getTime() || a.sessionIndex - b.sessionIndex);

  const sections = dated.map((d) => {
    const name = d.dayOfWeek === 6 ? (d.sessionIndex === 0 ? "שבת בוקר" : "שבת צהריים") : DAY_NAMES[d.dayOfWeek];
    const [y, m, day] = d.date.toISOString().slice(0, 10).split("-");
    const mine = rows.filter((r) => r.dayId === d.id);
    // one entry per part: what was there before the first change, and what is there after the last
    const parts = Array.from(new Set(mine.map((r) => r.part)))
      .sort((a, b) => a - b)
      .map((part) => {
        const list = mine.filter((r) => r.part === part);
        return { part, previous: list[0].previous || "—", current: list[list.length - 1].current || "—" };
      });
    return { title: `${name}, ${day}.${m}.${y}`, parts, week: d.lineup.weekStart.toISOString().slice(0, 10) };
  });

  const intro = "הוחלף שיעור בליינאפ, ביום שכבר התחילו לבדוק. צריך לבדוק ולאשר שוב.";
  const footer = "הודעה זו אוטומטית, ונשלחת רק כשמחליפים שיעור.";
  const links = Array.from(new Set(sections.map((s) => s.week))).map((w) => `${SITE}/review/${w}`);

  const text = [
    intro,
    "",
    ...sections.flatMap((s) => [s.title, ...s.parts.flatMap((p) => [`חלק ${p.part}`, `היה: ${p.previous}`, `עכשיו: ${p.current}`]), ""]),
    ...links,
    "",
    footer,
  ].join("\n");

  const html = [
    `<div dir="rtl" style="text-align:right;font-family:Arial,sans-serif">`,
    `<p>${intro}</p>`,
    ...sections.map(
      (s) =>
        `<h3>${esc(s.title)}</h3>` +
        s.parts.map((p) => `<p><b>חלק ${p.part}</b><br>היה: <bdi>${esc(p.previous)}</bdi><br>עכשיו: <bdi>${esc(p.current)}</bdi></p>`).join(""),
    ),
    ...links.map((l) => `<p><a href="${l}">${l}</a></p>`),
    `<p style="color:#666;font-size:12px">${footer}</p>`,
    `</div>`,
  ].join("\n");

  return { subject: `הוחלף שיעור, צריך לבדוק שוב: ${sections.map((s) => s.title).join("; ")}`, text, html };
}

// ─── Sending (system curl → Gmail SMTP) ──────────────────────────────────────

const b64 = (s: string) => Buffer.from(s, "utf8").toString("base64");

/** RFC 2047 encoded words, split so each stays under the header line limit. */
function encodeHeader(s: string): string {
  if (/^[\x20-\x7e]*$/.test(s)) return s;
  const chars = Array.from(s); // by code point, so no character is cut in half
  const words: string[] = [];
  for (let i = 0; i < chars.length; i += 20) words.push(`=?UTF-8?B?${b64(chars.slice(i, i + 20).join(""))}?=`);
  return words.join("\r\n ");
}

/** "Name <a@b>" with a non-ASCII name needs the name encoded. */
function encodeAddress(s: string): string {
  const m = s.match(/^(.*?)\s*<([^>]+)>$/);
  return m && m[1] ? `${encodeHeader(m[1].replace(/^"|"$/g, ""))} <${m[2]}>` : s;
}

// curl config values are double-quoted
const quote = (s: string) => `"${s.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;

async function sendMail(cfg: { user: string; pass: string; from: string; to: string[] }, mail: Mail): Promise<void> {
  const boundary = `b-${randomUUID()}`;
  const part = (type: string, body: string) =>
    [`--${boundary}`, `Content-Type: ${type}; charset=UTF-8`, "Content-Transfer-Encoding: base64", "", b64(body).replace(/.{1,76}/g, "$&\r\n")].join("\r\n");
  const message = [
    `From: ${encodeAddress(cfg.from)}`,
    `Reply-To: ${encodeAddress(cfg.from)}`,
    `To: ${cfg.to.join(", ")}`,
    `Subject: ${encodeHeader(mail.subject)}`,
    `Date: ${new Date().toUTCString()}`,
    "MIME-Version: 1.0",
    `Content-Type: multipart/alternative; boundary="${boundary}"`,
    "",
    part("text/plain", mail.text),
    part("text/html", mail.html),
    `--${boundary}--`,
    "",
  ].join("\r\n");

  // MAIL_SMTP_URL exists for testing against a local server
  const url = process.env.MAIL_SMTP_URL || "smtps://smtp.gmail.com:465";
  const dir = mkdtempSync(path.join(tmpdir(), "lineup-mail-"));
  try {
    const msgFile = path.join(dir, "message.eml");
    const cfgFile = path.join(dir, "curl.cfg");
    writeFileSync(msgFile, message, { mode: 0o600 });
    writeFileSync(
      cfgFile,
      [
        `url = ${quote(url)}`,
        `user = ${quote(`${cfg.user}:${cfg.pass}`)}`,
        `mail-from = ${quote(cfg.user)}`,
        ...cfg.to.map((r) => `mail-rcpt = ${quote(r)}`),
        `upload-file = ${quote(msgFile)}`,
        ...(url.startsWith("smtp://127.0.0.1") ? [] : ["ssl-reqd"]),
        "silent",
        "show-error",
        "max-time = 60",
      ].join("\n") + "\n",
      { mode: 0o600 },
    );
    await new Promise<void>((resolve, reject) => {
      const child = spawn("curl", ["--config", cfgFile], { stdio: ["ignore", "ignore", "pipe"] });
      let stderr = "";
      child.stderr.on("data", (d) => (stderr += d));
      child.on("error", reject);
      child.on("close", (code) => (code === 0 ? resolve() : reject(new Error(`curl exited ${code}: ${stderr.trim()}`))));
    });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ─── Timer ───────────────────────────────────────────────────────────────────

const g = globalThis as unknown as { reviewMailTimer?: NodeJS.Timeout };

/** Started once per server process (src/instrumentation.ts), so waiting mail survives restarts. */
export function startReviewMail(): void {
  g.reviewMailTimer ??= setInterval(() => {
    flushReviewMail().catch((e) => console.error("[review-mail]", e instanceof Error ? e.message : e));
  }, TICK_MS);
}
