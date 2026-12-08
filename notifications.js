// Push notifications on this device: the "🔔 Notifications" card on the pass
// view, which turns them on or off. The background script that shows them is
// sw.js; the sender is supabase/functions/notify, and the database remembers
// each device in push_subscriptions.
//
// Each phone or computer turns them on separately. On an iPhone they only
// work from the Home Screen app (iOS 16.4 or newer), so in Safari itself the
// card says how to add it.

import { VAPID_PUBLIC_KEY } from "./config.js";
import { $, callFunction, escapeHtml, rpc } from "./util.js";

// From app.js: { code(), myId() }
let ctx;

const supported = "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
const onIPhoneInSafari = /iPhone|iPad|iPod/.test(navigator.userAgent) && !navigator.standalone;

export function initNotifications(context) {
  ctx = context;
  if (supported) navigator.serviceWorker.register("sw.js").catch(() => {});
  $("notify").addEventListener("click", onClick);
}

// This device's subscription, if notifications are on here.
async function currentSubscription() {
  const reg = await navigator.serviceWorker.getRegistration();
  return reg ? reg.pushManager.getSubscription() : null;
}

// Tells the database about this device, for whoever is using it.
function save(sub) {
  const { endpoint, keys } = sub.toJSON();
  return rpc("save_push_subscription", {
    p_code: ctx.code(),
    p_player_id: Number(ctx.myId()),
    p_endpoint: endpoint,
    p_p256dh: keys.p256dh,
    p_auth: keys.auth,
  });
}

const sendTest = () => callFunction("notify", { code: ctx.code(), kind: "test", playerId: Number(ctx.myId()) });

let resaved = false; // re-saved once per visit, so it follows "Not you?"

// Whether a subscription was made with the current VAPID key.
function sameKey(sub) {
  const key = sub.options?.applicationServerKey;
  if (!key) return true; // can't tell, so trust it
  const now = fromBase64Url(VAPID_PUBLIC_KEY);
  const was = new Uint8Array(key);
  return was.length === now.length && was.every((b, i) => b === now[i]);
}

// Draws the card. Called whenever the pass view is shown.
export async function renderNotifications(message = "") {
  const card = $("notify");
  card.hidden = false;
  const intro = `<h2>🔔 Notifications</h2>`;

  if (!supported) {
    card.innerHTML = onIPhoneInSafari
      ? `${intro}<p class="muted">On an iPhone, notifications only work from the Home Screen app: in Safari, tap Share, then Add to Home Screen, and open Calorie Pass from there.</p>`
      : `${intro}<p class="muted">This browser can't show notifications.</p>`;
    return;
  }
  if (Notification.permission === "denied") {
    card.innerHTML = `${intro}<p class="muted">Notifications are blocked for Calorie Pass on this device. Allow them in its settings, then come back.</p>`;
    return;
  }

  let sub = await currentSubscription().catch(() => null);
  // Signed up with an older key (the keys were replaced): that sign-up can't
  // receive anything now, so drop it and ask for a fresh one.
  if (sub && !sameKey(sub)) {
    await rpc("delete_push_subscription", { p_code: ctx.code(), p_endpoint: sub.endpoint }).catch(() => {});
    await sub.unsubscribe().catch(() => {});
    sub = null;
    message ||= "Notifications were updated: please turn them on again.";
  }
  if (sub && !resaved) {
    resaved = true;
    save(sub).catch(() => {});
  }
  const note = message ? `<p class="notify-msg">${escapeHtml(message)}</p>` : "";
  card.innerHTML = sub
    ? `${intro}
       <p>On for this device.</p>
       ${note}
       <div class="notify-actions">
         <button type="button" data-notify="test">Send a test</button>
         <button type="button" class="link" data-notify="off">Turn off</button>
       </div>
       <p class="error" id="notify-error"></p>`
    : `${intro}
       <p class="muted">Get a reminder at 9pm if something's still to do, Hardcore Mode invites, cheers from each other, and word when a group photo is ready.</p>
       ${note}
       <button type="button" class="notify-on" data-notify="on">Turn on notifications</button>
       <p class="error" id="notify-error"></p>`;
}

async function onClick(e) {
  const button = e.target.closest("[data-notify]");
  if (!button) return;
  const action = button.dataset.notify;
  button.disabled = true;
  try {
    if (action === "on") {
      // Asked first, while it's still the tap: iPhones only allow it then.
      const permission = await Notification.requestPermission();
      if (permission !== "granted") return renderNotifications();
      const reg = await navigator.serviceWorker.ready;
      const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: fromBase64Url(VAPID_PUBLIC_KEY) });
      await save(sub);
      resaved = true;
      // On now, whatever happens to the test; if the test fails, say why.
      const test = await sendTest().catch((err) => ({ sent: 0, problems: [err.message] }));
      return renderNotifications(test.sent ? "All set! A test notification is on its way." : `Notifications are on, but the test didn't send: ${testProblem(test)}`);
    }
    if (action === "test") {
      const test = await sendTest();
      return renderNotifications(test.sent ? "Sent! It should arrive in a few seconds." : `Couldn't send it: ${testProblem(test)}`);
    }
    if (action === "off") {
      const sub = await currentSubscription();
      if (sub) {
        await rpc("delete_push_subscription", { p_code: ctx.code(), p_endpoint: sub.endpoint }).catch(() => {});
        await sub.unsubscribe();
      }
      return renderNotifications("Notifications are off for this device.");
    }
  } catch (err) {
    const error = $("notify-error");
    if (error) error.textContent = `Couldn't do that: ${err.message}`;
    button.disabled = false;
  }
}

// Why a test didn't send, in words.
function testProblem({ devices, problems }) {
  if (problems?.length) return problems[0];
  if (devices === 0) return "this device isn't saved yet. Try turning notifications off and on again.";
  return "this device couldn't be reached. Try turning notifications off and on again.";
}

function fromBase64Url(text) {
  const b64 = text.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(text.length / 4) * 4, "=");
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
}
