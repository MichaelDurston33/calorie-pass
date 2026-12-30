// The notification sender: sends push notifications to the phones and
// computers that turned them on in Calorie Pass ("Turn on notifications").
//
// It runs on Supabase as an Edge Function called "notify" (JWT verification
// off, like group-photo). Every request carries the shared code, which is
// checked by asking the database for get_state. What's sent depends on `kind`:
//   test        - "Notifications are on!" to playerId (sent right after turning them on)
//   nudge       - an encouraging message from playerId to player `to` (a 💪 Motivate!
//                 button), about the timeline it was under: `about` is calories,
//                 study or workout, and `title` its name
//   hardcore    - playerId opted in to Bee Jim Hardcore Mode: tells the others, or
//                 that it has started (sent by set_hardcore_optin)
//   group-photo - playerId's group photo is ready (sent by finish_group_photo)
//   evening     - 21:00 UK reminders for anything not done yet today (sent by the
//                 database's schedule at 20:00 and 21:00 UTC; only 21:00 UK time acts)
//
// Push messages are encrypted for each device and signed with the VAPID keys:
// the public key is below (and in config.js), the private one is the Supabase
// secret VAPID_PRIVATE_KEY. This uses only the built-in Web Crypto API.

// ---------- Settings ----------

const SUPABASE_URL = "https://trgjhvsfeoidurgmrhai.supabase.co";
const PUBLISHABLE_KEY = "sb_publishable_7tQM6QXV7vu01lBVQnnD2Q_tSMJKecT";
const VAPID_PUBLIC_KEY = "BIKop6h9TAxOaPJ6SuTmAFoY1scou_JVnjc2UtEcZjggXdktsVfbmcpzfzhIpSqYtUIDMK7x_4St1Dd_mCzwtUc";
// Push services ask who's sending; the site's address says so without anyone's email.
const VAPID_SUBJECT = "https://michaeldurston33.github.io/calorie-pass/";
const SITE = "https://michaeldurston33.github.io/calorie-pass/";
const TIME_ZONE = "Europe/London";
const EVENING_HOUR = 21;

// The evening reminders: what each person's day still needs, checked against
// get_state. Keep in step with their passes in passes.js.
type Player = {
  id: number;
  name: string;
  logs?: { date: string; protein?: number | null }[];
  reading?: { date: string; source?: string; minutes: number }[];
  workouts?: { date: string }[];
  checkins?: { date: string; kind: string }[];
};
const pomodoro = (p: Player, day: string, source: string) =>
  (p.reading ?? []).some((r) => r.date === day && (r.source ?? "ereader") === source && r.minutes >= 25);

// Michael's Chinese pass needs one pomodoro a day, reading or HSK, picked by
// the date. A copy of dailyPick in rules.js: keep the two the same.
function dailyPick(tools: string[], date: string) {
  const sorted = [...tools].sort();
  let hash = 2166136261;
  for (const ch of `calorie-pass:${date}`) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
  return sorted[hash % sorted.length];
}

// From 29 Dec 2026 Michael's Protein pass needs at least 125 g of protein a day
// (145 g, less 20 g of leeway). Keep in step with `protein` in passes.js.
const PROTEIN_FROM = "2026-12-29";
const PROTEIN_NEEDS = 125;
const proteinSoFar = (p: Player, day: string) => (p.logs ?? []).find((l) => l.date === day)?.protein ?? null;

const EVENING: Record<string, { missing: (p: Player, day: string) => boolean; text: string | ((p: Player, day: string) => string) }[]> = {
  Michael: [
    { missing: (p, d) => dailyPick(["ereader", "hsk"], d) === "ereader" && !pomodoro(p, d, "ereader"), text: "📖 your reading pomodoro (today's 🎲 pick)" },
    { missing: (p, d) => dailyPick(["ereader", "hsk"], d) === "hsk" && !pomodoro(p, d, "hsk"), text: "📝 your HSK pomodoro (today's 🎲 pick)" },
    {
      missing: (p, d) => d >= PROTEIN_FROM && (proteinSoFar(p, d) ?? 0) < PROTEIN_NEEDS,
      text: (p, d) => {
        const grams = proteinSoFar(p, d);
        return grams === null ? `🍗 ${PROTEIN_NEEDS} g of protein` : `🍗 ${PROTEIN_NEEDS - grams} g more protein (${grams} g so far)`;
      },
    },
  ],
  Abbie: [
    { missing: (p, d) => !(p.workouts ?? []).some((w) => w.date === d), text: "🏋️‍♀️ your reps" },
    { missing: (p, d) => !(p.checkins ?? []).some((c) => c.kind === "tablets" && c.date === d), text: "💊 your tablets" },
  ],
};

// The 💪 Motivate! buttons' messages, one picked at random, for the kind of
// timeline it was pressed under. `t` is that timeline's title ("Chinese",
// "Lift weights").
const CHEERS: Record<string, (t: string) => string[]> = {
  calories: () => [
    "Stick to your calories today. You've got this!",
    "Every day counts. Keep that streak alive!",
    "Bee Jim is watching... stay under your goal! 🐝",
    "You're doing brilliantly. Stay on track today!",
    "One good day at a time. Stick to your goal!",
  ],
  study: (t) => [
    `A pomodoro or two of ${t} today keeps the streak alive!`,
    `Your ${t} streak is counting on you today. You've got this!`,
    `${t} time! Every pomodoro counts. 📚`,
  ],
  protein: () => [
    "Get that protein in today! 🍗",
    "Protein streak check: you've got this! 🍗",
    "A protein-packed meal keeps the streak alive. 💪",
  ],
  checkin: () => [
    "Don't forget your tablets today! 💊",
    "Tablet time! Keep that streak going. 💊",
    "A little reminder: have you taken your tablets today? 💊",
  ],
  workout: (t) => [
    `Time to ${t.toLowerCase()}! Log those reps today. 🏋️`,
    `Your ${t.toLowerCase()} streak is counting on you. Go get it!`,
    `Every rep counts. Keep the ${t.toLowerCase()} streak going! 💪`,
  ],
};
const pick = (list: string[]) => list[Math.floor(Math.random() * list.length)];

// ---------- The function ----------

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });

type Message = { to: number; title: string; body: string };

// Anything unexpected comes back as a message the page can show (with the CORS
// headers, so the browser can read it), rather than a bare crash.
export async function handle(req: Request): Promise<Response> {
  try {
    return await handleRequest(req);
  } catch (err) {
    console.error("notify failed:", err);
    return reply({ message: `Notification error: ${(err as Error).message}` }, 500);
  }
}

// The secret as pasted, tidied: without spaces, quotes or a "VAPID_PRIVATE_KEY=" label.
function vapidPrivateKey() {
  const raw = Deno.env.get("VAPID_PRIVATE_KEY") ?? "";
  return raw.replace(/^\s*VAPID_PRIVATE_KEY\s*=\s*/, "").replace(/["'\s]/g, "");
}

async function handleRequest(req: Request): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply({ message: "Use POST" }, 405);

  let input: any;
  try {
    input = await req.json();
  } catch {
    return reply({ message: "Bad request" }, 400);
  }
  const { code, kind, playerId, to } = input ?? {};

  const privateKey = vapidPrivateKey();
  if (!privateKey) return reply({ message: "Notifications aren't set up yet: VAPID_PRIVATE_KEY is missing from the secrets" }, 500);
  const keyProblem = await checkVapidKey(privateKey);
  if (keyProblem) return reply({ message: keyProblem }, 500);

  let state: { players: Player[]; hardcore: { periods: { start: string; end: string }[] } };
  try {
    state = await rpc("get_state", { p_code: code }); // also checks the code
  } catch (err) {
    return reply({ message: (err as Error).message }, 403);
  }

  const nudge = { about: String(input?.about ?? "calories"), title: String(input?.title ?? "").slice(0, 40) };
  const messages = compose(kind, Number(playerId), Number(to), state, input?.force === true, new Date(), nudge);
  if (!messages) return reply({ message: `Unknown kind: ${kind}` }, 400);
  if (!messages.length) return reply({ sent: 0, devices: 0 });

  const subs: Subscription[] = await rpc("get_push_subscriptions", {
    p_code: code,
    p_player_ids: [...new Set(messages.map((m) => m.to))],
  });
  let sent = 0;
  const problems: string[] = [];
  for (const m of messages) {
    for (const sub of subs.filter((s) => s.playerId === m.to)) {
      // One device failing mustn't stop the others.
      try {
        const { status, detail } = await sendPush(sub, { title: m.title, body: m.body, url: SITE }, privateKey);
        if (status >= 200 && status < 300) sent++;
        // 404 or 410: that device has turned notifications off or gone away.
        else if (status === 404 || status === 410) await rpc("delete_push_subscription", { p_code: code, p_endpoint: sub.endpoint }).catch(() => {});
        else problems.push(`${new URL(sub.endpoint).host} said ${status} ${detail}`.trim());
      } catch (err) {
        problems.push(`${new URL(sub.endpoint).host}: ${(err as Error).message}`);
      }
    }
  }
  if (problems.length) console.error("push problems:", problems);
  return reply({ sent, devices: subs.length, problems });
}

// What to send, and to whom. null for an unknown kind.
// `nudge` says which timeline a 💪 Motivate! button was under.
export function compose(kind: string, playerId: number, to: number, state: { players: Player[]; hardcore: { periods: { start: string; end: string }[] } }, force = false, now = new Date(), nudge = { about: "calories", title: "" }): Message[] | null {
  const players = state.players;
  const name = (id: number) => players.find((p) => p.id === id)?.name ?? "Someone";
  const others = players.filter((p) => p.id !== playerId);
  const today = ukDate(now);

  switch (kind) {
    case "test":
      return [{ to: playerId, title: "🔔 Notifications are on!", body: "Calorie Pass will let you know when something needs you." }];
    case "nudge": {
      const cheers = (CHEERS[nudge.about] ?? CHEERS.calories)(nudge.title || "study");
      return [{ to, title: `💪 ${name(playerId)} is cheering you on!`, body: pick(cheers) }];
    }
    case "hardcore": {
      const started = state.hardcore.periods.some((h) => h.start <= today && today <= h.end);
      return others.map((p) =>
        started
          ? { to: p.id, title: "🐝🧟 Bee Jim Hardcore Mode has started!", body: "7 days, starting today. Stay under your goal or your streak resets." }
          : { to: p.id, title: `🐝🧟 ${name(playerId)} wants to start Hardcore Mode!`, body: "Open Calorie Pass to opt in. It starts once you're both in." }
      );
    }
    case "group-photo":
      return [{ to: playerId, title: "📸 Your group photo is ready!", body: "Come and see it at the top of your Plushie Journal." }];
    case "evening": {
      // The schedule runs at 20:00 and 21:00 UTC, so one of them is 21:00 UK time, summer or winter.
      if (!force && ukHour(now) !== EVENING_HOUR) return [];
      return players.flatMap((p) => {
        const todo = (EVENING[p.name] ?? []).filter((c) => c.missing(p, today)).map((c) => (typeof c.text === "string" ? c.text : c.text(p, today)));
        return todo.length ? [{ to: p.id, title: "⏰ Still to do today", body: `${list(todo)}. There's still time to keep your streak!` }] : [];
      });
    }
    default:
      return null;
  }
}

// "a", "a and b", "a, b and c", with a capital first letter.
function list(items: string[]) {
  const text = items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} and ${items.at(-1)}`;
  return text.charAt(0).toUpperCase() + text.slice(1);
}

function ukParts(now: Date) {
  return Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", { timeZone: TIME_ZONE, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", hourCycle: "h23" })
      .formatToParts(now)
      .map((p) => [p.type, p.value])
  );
}
const ukDate = (now: Date) => { const p = ukParts(now); return `${p.year}-${p.month}-${p.day}`; };
const ukHour = (now: Date) => Number(ukParts(now).hour);

// Calls one of the database functions in supabase/schema.sql, as the website does.
async function rpc(fn: string, args: Record<string, unknown>) {
  const res = await fetch(`${SUPABASE_URL}/rest/v1/rpc/${fn}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", apikey: PUBLISHABLE_KEY },
    body: JSON.stringify(args),
  });
  const out = await res.json().catch(() => null);
  if (!res.ok) throw new Error(out?.message || `${fn} failed (${res.status})`);
  return out;
}

// ---------- Web Push ----------
// A push message is encrypted so only that device can read it (RFC 8291,
// "aes128gcm"), and the request is signed with our VAPID key (RFC 8292).

type Subscription = { playerId: number; endpoint: string; p256dh: string; auth: string };

// Whether the private key is usable and belongs with VAPID_PUBLIC_KEY: signs a
// test note with it and checks the signature with the public key. Returns
// what's wrong, or "" if it's fine.
async function checkVapidKey(privateKey: string) {
  try {
    const jwt = await vapidJwt("https://example.com", privateKey);
    const [h, p, s] = jwt.split(".");
    const pub = await crypto.subtle.importKey("raw", b64u.decode(VAPID_PUBLIC_KEY), { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, b64u.decode(s), text(`${h}.${p}`));
    return ok ? "" : "The VAPID_PRIVATE_KEY secret doesn't match the public key. A new pair of keys is needed.";
  } catch (err) {
    // A key that isn't the partner of the public one fails here too.
    return `The VAPID_PRIVATE_KEY secret doesn't fit the public key (${(err as Error).message}). A new pair of keys is needed.`;
  }
}

export async function sendPush(sub: Subscription, payload: unknown, privateKey: string): Promise<{ status: number; detail: string }> {
  const body = await encrypt(new TextEncoder().encode(JSON.stringify(payload)), sub.p256dh, sub.auth);
  const jwt = await vapidJwt(new URL(sub.endpoint).origin, privateKey);
  const res = await fetch(sub.endpoint, {
    method: "POST",
    headers: {
      TTL: String(12 * 60 * 60), // keep trying for 12 hours if the phone's offline
      Urgency: "normal",
      "Content-Encoding": "aes128gcm",
      "Content-Type": "application/octet-stream",
      Authorization: `vapid t=${jwt}, k=${VAPID_PUBLIC_KEY}`,
    },
    body,
  });
  // A push service that says no usually says why.
  const detail = res.ok ? "" : (await res.text().catch(() => "")).slice(0, 200);
  if (res.ok) await res.body?.cancel();
  return { status: res.status, detail };
}

const b64u = {
  encode: (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""),
  decode: (text: string) => Uint8Array.from(atob(text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=")), (c) => c.charCodeAt(0)),
};
const concat = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let i = 0;
  for (const p of parts) { out.set(p, i); i += p.length; }
  return out;
};
const text = (s: string) => new TextEncoder().encode(s);

async function hmac(key: Uint8Array, data: Uint8Array) {
  const k = await crypto.subtle.importKey("raw", key, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", k, data));
}

// The signed note that says this push really comes from Calorie Pass.
export async function vapidJwt(audience: string, privateKey: string, now = Date.now()) {
  const pub = b64u.decode(VAPID_PUBLIC_KEY);
  const key = await crypto.subtle.importKey(
    "jwk",
    { kty: "EC", crv: "P-256", d: privateKey, x: b64u.encode(pub.slice(1, 33)), y: b64u.encode(pub.slice(33, 65)), ext: true },
    { name: "ECDSA", namedCurve: "P-256" },
    false,
    ["sign"]
  );
  const part = (o: unknown) => b64u.encode(text(JSON.stringify(o)));
  const unsigned = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: audience, exp: Math.floor(now / 1000) + 12 * 60 * 60, sub: VAPID_SUBJECT })}`;
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, text(unsigned)));
  return `${unsigned}.${b64u.encode(sig)}`;
}

// Encrypts a message for one device (RFC 8291 with RFC 8188's aes128gcm).
export async function encrypt(plaintext: Uint8Array, p256dh: string, auth: string, salt = crypto.getRandomValues(new Uint8Array(16))) {
  const uaPublic = b64u.decode(p256dh);
  const authSecret = b64u.decode(auth);

  // A fresh key pair for this one message; the device's key and ours make a shared secret.
  const ours = (await crypto.subtle.generateKey({ name: "ECDH", namedCurve: "P-256" }, true, ["deriveBits"])) as CryptoKeyPair;
  const asPublic = new Uint8Array(await crypto.subtle.exportKey("raw", ours.publicKey));
  const theirs = await crypto.subtle.importKey("raw", uaPublic, { name: "ECDH", namedCurve: "P-256" }, false, []);
  const shared = new Uint8Array(await crypto.subtle.deriveBits({ name: "ECDH", public: theirs }, ours.privateKey, 256));

  // HKDF, step by step, as RFC 8291 sets out.
  const prkKey = await hmac(authSecret, shared);
  const ikm = await hmac(prkKey, concat(text("WebPush: info\0"), uaPublic, asPublic, new Uint8Array([1])));
  const prk = await hmac(salt, ikm);
  const cek = (await hmac(prk, concat(text("Content-Encoding: aes128gcm\0"), new Uint8Array([1])))).slice(0, 16);
  const nonce = (await hmac(prk, concat(text("Content-Encoding: nonce\0"), new Uint8Array([1])))).slice(0, 12);

  // One record: the message, then 2 to mark it as the last.
  const key = await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]);
  const sealed = new Uint8Array(await crypto.subtle.encrypt({ name: "AES-GCM", iv: nonce }, key, concat(plaintext, new Uint8Array([2]))));

  // Header: salt, record size (4096), key id length, our public key.
  const header = concat(salt, new Uint8Array([0, 0, 16, 0]), new Uint8Array([asPublic.length]), asPublic);
  return concat(header, sealed);
}

Deno.serve(handle);
