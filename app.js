import { FREEZE_EVERY, PASSES, STUDY_TOOLS, TIMELINE_LENGTH } from "./passes.js";
import { addDays, anyOneOn, goalOn, hardcorePeriodOn, isCaloriePass, netCalories, playPass, pomodoros, prizesAt, proteinNeededOn, stepKcal, studied, studyDays, studyOn, studyRuleOn, tokensLeft, tokensUsed, unlocksAt } from "./rules.js";
import { $, callFunction, escapeHtml, fmtDay, rpc, today, worth } from "./util.js";
import { initJournal, openEditor, openGroupMaker, renderJournal } from "./journal.js";
import { initNotifications, renderNotifications } from "./notifications.js";

const CODE_KEY = "calorie-pass-code";
const PLAYER_KEY = "calorie-pass-player";

function storageGet(key) {
  try { return localStorage.getItem(key); } catch { return null; }
}
function storageSet(key, value) {
  try { localStorage.setItem(key, value); } catch {}
}
function storageRemove(key) {
  try { localStorage.removeItem(key); } catch {}
}

// ---------- State ----------
// The code and who's using this device are remembered, so each is only asked for once.

let code = storageGet(CODE_KEY);
let myId = storageGet(PLAYER_KEY);
// [{ id, name, logs: [{ date, calories, steps }], reading: [{ date, source, minutes }],
//    workouts: [{ date, reps }], spends: [{ id, prize, date }], journal: [{ id, name, species, date, style, spendId }],
//    groupPhotos: [{ id, status, error, prompt, caption, date, style, spendId, shownAt, createdAt }] }], oldest first
let players = [];
let hardcore = { periods: [], optins: [] }; // periods: [{ start, end }], optins: [player id]

// Add ?hardcore to the address to preview Hardcore Mode on this device only.
// Nothing is saved and nobody else sees it.
const PREVIEW_HARDCORE = new URLSearchParams(location.search).has("hardcore");

function setState(state) {
  players = state.players;
  hardcore = state.hardcore;
  if (PREVIEW_HARDCORE) {
    const day = today();
    hardcore = {
      ...hardcore,
      periods: [...hardcore.periods, { start: day, end: addDays(day, 6), preview: true }],
    };
  }
}

// ---------- Screens ----------

function showScreen(name) {
  for (const id of ["login", "pick", "main"]) $(id).hidden = id !== name;
  if (name !== "main") document.body.classList.remove("hardcore");
}

function showLogin(error = "") {
  showScreen("login");
  $("login-error").textContent = error;
}

// The main screen if we know who's on this device, otherwise ask.
function show() {
  const me = players.find((p) => String(p.id) === myId);
  if (me) showMain(me);
  else showPicker();
}

function showPicker() {
  showScreen("pick");
  $("pick-buttons").innerHTML = inPassOrder(players)
    .map((p) => {
      const pass = mainPass(p);
      return `
        <button class="pick-btn" type="button" data-id="${p.id}" style="${escapeHtml(themeStyle(pass.colors))}">
          ${pass.emoji ? `<span class="pick-emoji">${escapeHtml(pass.emoji)}</span>` : ""}
          <span>${escapeHtml(p.name)}</span>
        </button>`;
    })
    .join("");
}

// "pass" or "journal", from the address (#journal), so the back button works.
function currentView() {
  return location.hash === "#journal" && players.some((p) => journalFor(p)) ? "journal" : "pass";
}

function showMain(me) {
  showScreen("main");
  const day = today();
  const period = hardcorePeriodOn(day, hardcore.periods);
  const view = currentView();

  $("tabs").hidden = !players.some((p) => journalFor(p));
  for (const tab of document.querySelectorAll("#tabs a")) {
    tab.classList.toggle("active", tab.dataset.view === view);
    if (tab.dataset.view === view) tab.setAttribute("aria-current", "page");
    else tab.removeAttribute("aria-current");
  }
  $("pass-view").hidden = view !== "pass";
  $("journal-view").hidden = view !== "journal";

  // The bee and zombie frame and banner stay off the journal, to keep it cute.
  const showHardcore = Boolean(period) && view === "pass";
  document.body.classList.toggle("hardcore", showHardcore);
  $("hc-banner").hidden = !showHardcore;
  if (period) {
    const dayNumber = daysBetween(period.start, day) + 1;
    const length = daysBetween(period.start, period.end) + 1;
    $("hc-status").textContent =
      `Day ${dayNumber} of ${length}, last day ${fmtDay(period.end, { weekday: "short" })}. ` +
      "Go over your goal and your streak resets." +
      (period.preview ? " (Preview on this device only: nothing is saved.)" : "");
  }

  const goalToday = goalOn(caloriePass(me)?.goal, day);
  const todays = me.logs.find((l) => l.date === day);
  // The protein box shows while you have a protein pass running.
  const proteinToday = proteinNeededOn(proteinPass(me)?.protein, day);
  $("protein-field").hidden = proteinToday === null;
  $("log-summary").textContent = proteinToday === null ? "Log calories and steps" : "Log calories, steps and protein";
  $("me").textContent = displayName(me);
  $("status").textContent = [
    todays
      ? `Logged today: ${describeDay(todays)}. Submit again to correct it.`
      : "Not logged today yet. Log before midnight to keep your streak.",
    period && goalToday ? `Hardcore goal: ${fmtKcal(goalToday)} kcal or less.` : "",
  ]
    .filter(Boolean)
    .join(" ");

  if (view === "journal") renderJournal();
  else {
    renderPasses(day);
    renderHardcoreCard(me, day, period);
    // Bee Jim only visits while Hardcore Mode is on, and, like the Hardcore
    // frame, stays off the journal.
    if (period) showBeeJim(me, day);
    renderNotifications();
  }
}

// ---------- Bee Jim's daily visit ----------
// While Bee Jim Hardcore Mode is on, the first time each day the pass is opened
// on a device, Bee Jim appears: awake and coming for you if your calorie streak
// has broken, asleep if it held. The rest of the time he stays away. The
// pictures are made by tools/make-bee-jim.mjs, with these words on.

const BEE_JIM_KEY = "calorie-pass-bee-jim"; // the last day he appeared on this device

const BEE_JIM = {
  awake: {
    src: "static/bee-jim-awake.jpg",
    words: "You have broken your streak. Bee Jim is coming for you.",
    button: "I'll get back on track",
  },
  asleep: {
    src: "static/bee-jim-asleep.jpg",
    words: "You have kept your streak. Bee Jim remains asleep. You are safe for now.",
    button: "Phew!",
  },
};

// Whether someone's calorie streak broke by the end of yesterday. Today is left
// out because it isn't over: the Yazio sync sends part of a day at 20:00, and
// in Hardcore Mode a day can look over goal until the rest of its steps arrive.
// A streak still going from yesterday, including one a freeze carried over a
// missed day, has held.
function calorieStreakBroken(player, day) {
  const pass = caloriePass(player);
  if (!pass) return false;
  const finished = { ...player, logs: player.logs.filter((l) => l.date < day) };
  const { run, reset } = streakFor(finished, pass, day);
  return Boolean(reset) && run.length === 0;
}

function showBeeJim(me, day) {
  // Nobody with nothing logged yet has a streak to keep or break.
  if (!caloriePass(me) || !me.logs.length || storageGet(BEE_JIM_KEY) === day) return;
  const visit = BEE_JIM[calorieStreakBroken(me, day) ? "awake" : "asleep"];
  const img = $("bee-jim-img");
  img.alt = visit.words; // the words are painted on, so screen readers get them here
  $("bee-jim-close").textContent = visit.button;
  // He only appears once the picture has loaded, so he never pops up blank,
  // and the day only counts as seen then (a failed load tries again next time).
  img.onload = () => {
    storageSet(BEE_JIM_KEY, day);
    if (!$("bee-jim").open) $("bee-jim").showModal();
  };
  img.src = visit.src;
}

$("bee-jim").addEventListener("click", (e) => {
  if (e.target === $("bee-jim") || e.target.closest("#bee-jim-close")) $("bee-jim").close(); // backdrop or button
});

function renderPasses(day) {
  $("passes").innerHTML = inPassOrder(players).map((p) => renderCard(p, day)).join("");

  // Start each timeline centred on the next tier to earn.
  for (const timeline of document.querySelectorAll(".timeline")) {
    const next = timeline.querySelector(".tier.next");
    if (next) timeline.scrollLeft = next.offsetLeft - (timeline.clientWidth - next.offsetWidth) / 2;
  }
}

// First tier after `streak` where `prize` unlocks, or null if it isn't coming.
// `dateOf(t)` is the day tier t would be reached.
function nextPrizeTier(prize, streak, dateOf) {
  for (let t = streak + 1; t <= streak + 1000; t++) {
    if (unlocksAt(prize, t, dateOf(t))) return t;
  }
  return null;
}

// Someone's passes, in the order they're listed in passes.js.
function passesFor(player) {
  return PASSES[player.name] ?? [{ prizes: [] }];
}

// Their first pass, which gives them their emoji and colours.
function mainPass(player) {
  return passesFor(player)[0];
}

// The pass their calories count towards, which has their Hardcore goal.
function caloriePass(player) {
  return passesFor(player).find(isCaloriePass);
}

// Their photo journal's settings, if they have one.
function journalFor(player) {
  return passesFor(player).find((pass) => pass.journal)?.journal;
}

// Position in passes.js; anyone not listed there goes last.
function passRank(player) {
  const names = Object.keys(PASSES);
  const index = names.indexOf(player.name);
  return index === -1 ? names.length : index;
}

function inPassOrder(players) {
  return [...players].sort((a, b) => passRank(a) - passRank(b));
}

function isMe(player) {
  return String(player.id) === myId;
}

// "🐝 Abbie"
function displayName(player) {
  const emoji = mainPass(player).emoji;
  return emoji ? `${emoji} ${player.name}` : player.name;
}

// Replays one of someone's passes: its streak, prizes earned and freezes (see rules.js).
function streakFor(player, pass, day = today()) {
  return playPass(pass, player, { periods: hardcore.periods, today: day });
}

// Each prize's tokens, across all of someone's passes: the pass it's on, how
// many were earned, which were spent, and how many are left.
function tokensFor(player, day = today()) {
  const spends = player.spends ?? [];
  return passesFor(player).flatMap((pass) => {
    const { earned } = streakFor(player, pass, day);
    const left = tokensLeft(pass.prizes, earned, spends);
    return pass.prizes.map((prize, i) => ({
      pass,
      prize,
      earned: earned[i],
      left: left[i],
      used: tokensUsed(spends, prize.name), // one spend can use several tokens
      spends: spends.filter((s) => s.prize === prize.name),
    }));
  });
}

// One card per person, in their first pass's colours, with a timeline for
// each of their passes. A later pass's colours only change its own timeline.
function renderCard(player, day) {
  const [main, ...others] = passesFor(player);
  return `
    <section class="pass" style="${escapeHtml(themeStyle(main.colors))}">
      ${renderPass(player, main, day, true)}
      ${others.map((pass) => renderPass(player, pass, day, false)).join("")}
      ${myId && !isMe(player) ? renderNotifyButton(player) : ""}
    </section>`;
}

// One pass's timeline, with its streak, today's progress and tokens. The first
// is headed with the person's avatar and name, later ones with their own
// emoji and title (e.g. "📚 Chinese").
function renderPass(player, pass, day, first) {
  const { run, reset, freezes, frozen, bank } = streakFor(player, pass, day);
  const streak = run.length;
  // The day each tier was (or would be) reached, if the streak keeps going. A
  // prize's schedule can change from a date, so this decides which tiers have it.
  const countedToday = run[streak - 1]?.date === day;
  const dateOf = (t) => run[t - 1]?.date ?? addDays(day, t - streak - (countedToday ? 0 : 1));
  const upcoming = pass.prizes
    .map((p) => ({ ...p, tier: nextPrizeTier(p, streak, dateOf) }))
    .filter((p) => p.tier);

  // The pass never ends: show TIMELINE_LENGTH tiers, extending by that much
  // each time the end is reached, and always far enough to show one of each
  // prize still to come.
  const end = Math.max(
    Math.ceil((streak + 1) / TIMELINE_LENGTH) * TIMELINE_LENGTH,
    ...upcoming.map((p) => p.tier)
  );
  const tiers = reset ? [renderReset(reset, pass, player)] : [];
  for (let t = 1; t <= end; t++) {
    tiers.push(renderTier(t, run[t - 1], streak, prizesAt(pass.prizes, t, dateOf(t)), pass));
  }

  // What today still needs: calories logged, or a pomodoro from each study tool
  // ("×2" when there's an extra one for the bank), then what's in the bank.
  let todayChips;
  if (pass.study) {
    const sessions = studyDays(player).find((d) => d.date === day)?.sessions ?? {};
    const needs = needsOn(pass, day);
    const anyOne = anyOneOn(pass.study, day);
    const chip = ([tool, minutes]) => {
      const t = toolInfo(tool);
      const done = pomodoros(sessions[tool], minutes);
      return done
        ? `<span class="today is-done">${escapeHtml(`${t.icon} ${t.done}${done > 1 ? ` ×${done}` : ""}`)}</span>`
        : `<span class="today">${escapeHtml(`${t.icon} ${t.todo}`)}</span>`;
    };
    if (pass.checklist) {
      // The checklist below shows each thing; up here, just whether the streak's safe.
      todayChips = studied(Object.fromEntries(needs), sessions, anyOne)
        ? `<span class="today is-done">✓ Streak safe today</span>`
        : `<span class="today">${anyOne ? "Any one keeps the streak" : "Not done today"}</span>`;
    } else if (anyOne) {
      // Any one tool will do: once one's done, show what was; until then, the choice.
      const done = needs.filter(([tool, minutes]) => pomodoros(sessions[tool], minutes));
      const choices = `${needs.map(([tool, minutes]) => `a ${minutes}-minute ${toolInfo(tool).name}`).join(", ")} session`;
      todayChips = done.length
        ? done.map(chip).join(" ")
        : `<span class="today" title="${escapeHtml(`Any one of these does: ${choices}`)}">${escapeHtml(
            `Any one today: ${needs.map(([tool]) => toolInfo(tool).icon).join(" ")}`
          )}</span>`;
    } else {
      // On a "pick" day, say it was the 🎲 that chose.
      const picked = studyRuleOn(pass.study, day)?.pick ? `<span class="today">🎲 Today's pick:</span> ` : "";
      todayChips = picked + needs.map(chip).join(" ");
    }
    if (pass.bank && day >= pass.bank.from) {
      // Any banked pomodoro covers an "any one" day, so the total is what counts.
      const perTool = needs.map(([tool]) => `${toolInfo(tool).icon} ${bank[tool] ?? 0}`).join(" · ");
      const saved = anyOne ? String(needs.reduce((n, [tool]) => n + (bank[tool] ?? 0), 0)) : perTool;
      const title = anyOne
        ? `Extra pomodoros you've done (${perTool}). One is used automatically to cover a day with no pomodoro.`
        : "Extra pomodoros you've done. One is used automatically to cover a day that's missing that pomodoro.";
      todayChips += `<span class="today bank" title="${escapeHtml(title)}">${escapeHtml(`🏦 Banked: ${saved}`)}</span>`;
    }
  } else if (pass.workout) {
    const done = (player.workouts ?? []).find((w) => w.date === day);
    todayChips = done
      ? `<span class="today is-done">${escapeHtml(`✓ Done today: ${fmtKcal(done.reps)} reps`)}</span>`
      : `<span class="today">Not done today</span>`;
  } else if (pass.checkin) {
    todayChips = checkedIn(player, pass, day)
      ? `<span class="today is-done">${escapeHtml(`${pass.emoji ?? "✓"} Done today`)}</span>`
      : `<span class="today">Not done today</span>`;
  } else if (pass.protein) {
    const needs = proteinNeededOn(pass.protein, day);
    todayChips = needs === null
      ? `<span class="today">Starts ${escapeHtml(fmtDay([pass.protein].flat()[0].from))}</span>`
      : proteinChip(player.logs.find((l) => l.date === day), needs);
  } else {
    todayChips = player.logs.some((l) => l.date === day)
      ? `<span class="today is-done">✓ Logged today</span>`
      : `<span class="today">Not logged today</span>`;
  }
  const goalToday = goalOn(pass.goal, day);
  const showGoal = goalToday && hardcorePeriodOn(day, hardcore.periods);
  const status = `${todayChips}${showGoal ? ` <span class="goal">Goal ${fmtKcal(goalToday)} kcal</span>` : ""}`;

  const heading = first
    ? `<div class="who">
         ${pass.emoji ? `<span class="avatar" aria-hidden="true">${escapeHtml(pass.emoji)}</span>` : ""}
         <div><h2>${escapeHtml(player.name)}</h2>${status}</div>
       </div>`
    : `<div><h3>${escapeHtml([pass.emoji, pass.title].filter(Boolean).join(" "))}</h3>${status}</div>`;

  return `
    <div class="lane${pass.study ? " study" : ""}"${first ? "" : ` style="${escapeHtml(themeStyle(pass.colors))}"`}>
      <header class="pass-head">
        ${heading}
        <div class="tier-big">
          <span>Streak</span><strong>${streak}</strong>
          ${renderFreezes(streak, freezes, frozen)}
        </div>
      </header>
      ${pass.workout && isMe(player) ? renderWorkoutForm() : ""}
      ${pass.checkin && isMe(player) ? renderCheckin(player, pass, day) : ""}
      ${pass.checklist ? renderChecklist(player, pass, day) : ""}
      <div class="timeline-wrap">
        <button class="scroll-btn" type="button" data-dir="-1" aria-label="Scroll back">‹</button>
        <div class="timeline"><ol class="tiers">${tiers.join("")}</ol></div>
        <button class="scroll-btn" type="button" data-dir="1" aria-label="Scroll forward">›</button>
      </div>
      ${renderFooter(streak, pass.prizes, upcoming, tokensFor(player, day).filter((t) => t.pass === pass), isMe(player))}
    </div>`;
}

// The box on your own workout pass for logging the day's reps. Yesterday is
// there so a forgotten day can still be logged the next morning (the database
// takes nothing older). Logging a day again replaces its reps.
function renderWorkoutForm() {
  return `
    <form class="workout-form">
      <input name="reps" type="number" inputmode="numeric" min="1" max="10000" placeholder="Reps" aria-label="Reps done" required>
      <select name="day" aria-label="Which day">
        <option value="0">Today</option>
        <option value="-1">Yesterday</option>
      </select>
      <button type="submit">Log it</button>
      <p class="error workout-error"></p>
    </form>`;
}

// Today's checklist on a study pass (`checklist` in passes.js). Each item ticks
// itself once any of its tools has sent a pomodoro today, so it fills in through
// the day; nothing here is tapped. "HSK ×2" says which tool did it, and how many.
function renderChecklist(player, pass, day) {
  const sessions = studyDays(player).find((d) => d.date === day)?.sessions ?? {};
  const minutesFor = Object.fromEntries(needsOn(pass, day));
  const items = pass.checklist.map((item) => {
    const done = item.tools
      .map((tool) => [tool, pomodoros(sessions[tool], minutesFor[tool] ?? 25)])
      .filter(([, count]) => count);
    const count = done.reduce((n, [, c]) => n + c, 0);
    const which = item.tools.length > 1 ? done.map(([tool]) => toolInfo(tool).name).join(" + ") : "";
    const note = [which, count > 1 ? `×${count}` : ""].filter(Boolean).join(" ");
    return `
      <li${count ? ` class="done"` : ""}>
        <span class="tick" role="img" aria-label="${count ? "Done" : "Not done yet"}">${count ? "✓" : ""}</span>
        <span class="check-icon" aria-hidden="true">${escapeHtml(item.icon ?? "")}</span>
        <span class="check-label">${escapeHtml(item.label)}</span>
        ${note ? `<span class="check-note">${escapeHtml(note)}</span>` : ""}
      </li>`;
  });
  return `<ul class="study-checklist" aria-label="Today">${items.join("")}</ul>`;
}

// Whether a check-in pass was ticked off on `date`.
function checkedIn(player, pass, date) {
  return (player.checkins ?? []).some((c) => c.kind === pass.checkin && c.date === date);
}

// The pill-shaped button on your own check-in pass (e.g. "💊 Take today's
// tablets"): coloured cap, white body. Once done it fills in and says so, with
// an Undo for a mistaken tap. If yesterday was missed, it can still be ticked
// off the next morning (the database takes nothing older).
function renderCheckin(player, pass, day) {
  const thing = (pass.title ?? "it").replace(/^Take /i, "").toLowerCase(); // "tablets"
  const doneToday = checkedIn(player, pass, day);
  const yesterday = addDays(day, -1);
  const pill = doneToday
    ? `<span class="pill-btn done"><span class="pill-cap" aria-hidden="true">${escapeHtml(pass.emoji ?? "✓")}</span><span class="pill-label">✓ ${escapeHtml(capitalise(thing))} taken today</span></span>
       <button type="button" class="link" data-checkin="${escapeHtml(pass.checkin)}" data-day="0" data-done="false">Undo</button>`
    : `<button type="button" class="pill-btn" data-checkin="${escapeHtml(pass.checkin)}" data-day="0" data-done="true">
         <span class="pill-cap" aria-hidden="true">${escapeHtml(pass.emoji ?? "✓")}</span><span class="pill-label">Take today's ${escapeHtml(thing)}</span>
       </button>`;
  const forgot = !checkedIn(player, pass, yesterday)
    ? `<button type="button" class="link" data-checkin="${escapeHtml(pass.checkin)}" data-day="-1" data-done="true">Forgot yesterday? Tick it off</button>`
    : "";
  return `<div class="checkin">${pill}${forgot}<p class="error checkin-error"></p></div>`;
}

const capitalise = (s) => s.charAt(0).toUpperCase() + s.slice(1);

// "❄️ 2" under the streak, with when the next one comes and the last day one covered.
function renderFreezes(streak, freezes, frozen) {
  const toNext = FREEZE_EVERY - (streak % FREEZE_EVERY);
  const title = [
    `${freezes} streak ${freezes === 1 ? "freeze" : "freezes"}: each covers a missed day automatically.`,
    `Next one in ${toNext} ${toNext === 1 ? "day" : "days"}.`,
    frozen.length && `Last used for ${fmtDay(frozen[frozen.length - 1])}.`,
  ]
    .filter(Boolean)
    .join(" ");
  return `<span class="freezes" title="${escapeHtml(title)}">❄️ ${freezes}</span>`;
}

// `log` is the day that earned this tier, if it's been earned: calories logged
// on a calorie pass, that day's study sessions on a study pass, or the reps
// done on a workout pass.
// `rewards` are the prizes that unlock at this tier.
function renderTier(t, log, streak, rewards, pass) {
  const earned = t <= streak;
  const cls = ["tier", earned && "done", t === streak + 1 && "next", rewards.length && "has-prize", log?.hardcore && "hc"]
    .filter(Boolean)
    .join(" ");
  const title = [
    `Tier ${t}`,
    log && `${fmtDay(log.date)}: ${describeLog(log, pass)}${log.hardcore ? " (Hardcore)" : ""}`,
    rewards.length && rewards.map((r) => r.name).join(" + "),
  ]
    .filter(Boolean)
    .join(" · ");

  // One card per tier. Several prizes on the same tier are listed on one card,
  // so the timeline doesn't grow taller.
  const check = earned ? `<span class="check" aria-label="Earned">✓</span>` : "";
  let cards = "";
  if (rewards.length === 1) {
    cards = `
      <div class="reward${earned ? " earned" : ""}">
        ${check}
        <span class="reward-icon">${escapeHtml(rewards[0].icon)}</span>
        <span class="reward-name">${escapeHtml(rewards[0].name)}</span>
      </div>`;
  } else if (rewards.length) {
    cards = `
      <div class="reward multi${earned ? " earned" : ""}">
        ${check}
        ${rewards
          .map((r) => `<span class="reward-row"><span>${escapeHtml(r.icon)}</span>${escapeHtml(r.name)}</span>`)
          .join("")}
      </div>`;
  }

  return `
    <li class="${cls}" title="${escapeHtml(title)}">
      <span class="tier-num">${t}</span>
      <span class="rail"><span class="node"></span></span>
      ${log ? renderEntry(...logEntry(log, pass), log.date) : renderEntry()}
      ${cards}
    </li>`;
}

// Today's protein on a protein pass: "✓ 142 g today" once there's enough,
// "98 g so far, 27 g to go" while there isn't.
function proteinChip(log, needs) {
  const grams = log?.protein;
  if (grams == null) return `<span class="today">${escapeHtml(`Needs ${needs} g today`)}</span>`;
  if (grams >= needs) return `<span class="today is-done">${escapeHtml(`✓ ${grams} g today`)}</span>`;
  return `<span class="today">${escapeHtml(`${grams} g so far, ${needs - grams} g to go`)}</span>`;
}

// Their protein pass, if they have one.
function proteinPass(player) {
  return passesFor(player).find((pass) => pass.protein);
}

// Tier 0: what ended the last streak, so it stays visible to both of you.
function renderReset(reset, pass, player) {
  let title;
  if (!reset.missed) {
    title = `Streak reset: ${fmtKcal(reset.calories)} kcal net on ${fmtDay(reset.date)}, over the ${fmtKcal(reset.goal)} kcal Hardcore goal`;
  } else if (pass.study) {
    // Just the pomodoros that day was missing, not everything it needed.
    const sessions = studyDays(player).find((d) => d.date === reset.date)?.sessions ?? {};
    const needs = needsOn(pass, reset.date);
    const missing = needs.filter(([tool, minutes]) => !pomodoros(sessions[tool], minutes));
    title = anyOneOn(pass.study, reset.date)
      ? `Streak reset: ${fmtDay(reset.date)} didn't have a session from any of ${list(needs.map(([tool]) => toolInfo(tool).name), "or")}`
      : `Streak reset: ${fmtDay(reset.date)} didn't have ${describeNeeds(missing)}`;
  } else if (pass.workout) {
    title = `Streak reset: no reps logged on ${fmtDay(reset.date)}`;
  } else if (pass.checkin) {
    title = `Streak reset: ${fmtDay(reset.date)} wasn't ticked off`;
  } else if (pass.protein) {
    const needs = proteinNeededOn(pass.protein, reset.date);
    const grams = player.logs.find((l) => l.date === reset.date)?.protein;
    title =
      grams == null
        ? `Streak reset: no protein logged on ${fmtDay(reset.date)}, and it needed ${needs} g`
        : `Streak reset: only ${grams} g of protein on ${fmtDay(reset.date)}, short of the ${needs} g needed`;
  } else {
    title = `Streak reset: nothing logged on ${fmtDay(reset.date)}`;
  }
  // On a protein pass, a day short of protein shows what it did have.
  const shortBy = pass.protein ? player.logs.find((l) => l.date === reset.date)?.protein : undefined;
  return `
    <li class="tier reset" title="${escapeHtml(title)}">
      <span class="tier-num">0</span>
      <span class="rail"><span class="node">💥</span></span>
      ${renderEntry(reset.missed ? "Missed" : fmtKcal(reset.calories), shortBy != null ? `${shortBy} g` : "", reset.date)}
    </li>`;
}

// "1,850 kcal" or "1,850 kcal − 200 kcal from 8,000 steps = 1,650 kcal net",
// then " · 142 g protein" if protein was logged.
function describeDay(log) {
  const protein = log.protein != null ? ` · ${log.protein} g protein` : "";
  if (!log.steps) return `${fmtKcal(log.calories)} kcal${protein}`;
  const burned = stepKcal(log.steps);
  return `${fmtKcal(log.calories)} kcal − ${fmtKcal(burned)} kcal from ${fmtKcal(log.steps)} steps = ${fmtKcal(log.calories - burned)} kcal net${protein}`;
}

// What earned a tier, in words, for its tooltip.
function describeLog(log, pass) {
  if (pass.study) return describeStudy(log, pass);
  if (pass.workout) return `${fmtKcal(log.reps)} reps`;
  if (pass.checkin) return "done ✓";
  if (pass.protein) return `${log.protein} g protein`;
  return describeDay(log);
}

// The two lines under an earned tier, whichever kind of pass it's on.
function logEntry(log, pass) {
  if (pass.study) return studyEntry(log, pass);
  if (pass.workout) return [fmtKcal(log.reps), "reps"];
  if (pass.checkin) return [pass.emoji ?? "✓", ""];
  if (pass.protein) return [`${log.protein} g`, ""];
  return calorieEntry(log);
}

// The two lines under a calorie tier: "1,850" and, if steps were logged, "👟 −200".
function calorieEntry(log) {
  return [fmtKcal(log.calories), log.steps ? `👟 −${fmtKcal(stepKcal(log.steps))}` : ""];
}

// What a study pass needed on `date`, as [tool, minutes] pairs. On an "any
// one" day (anyOneOn), these are the choices, and one of them was enough.
function needsOn(pass, date) {
  return Object.entries(studyOn(pass.study, date) ?? {});
}

// What a study day was made of, as [tool, minutes] pairs: everything it
// needed, or on an "any one" day just the tools that were done (or banked).
function doneOn(log, pass) {
  const needs = needsOn(pass, log.date);
  if (!anyOneOn(pass.study, log.date)) return needs;
  return needs.filter(([tool, minutes]) => log.banked?.includes(tool) || minutesOn(log, tool, minutes));
}

// "a", "a and b", "a, b and c" (or "a, b or c").
function list(items, last = "and") {
  return items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} ${last} ${items.at(-1)}`;
}

// How a study tool is shown (STUDY_TOOLS in passes.js). Unknown ones still show, plainly.
function toolInfo(tool) {
  return STUDY_TOOLS[tool] ?? { name: tool, icon: "⏱️", done: `${tool} done today`, todo: `No ${tool} today` };
}

// Minutes of full pomodoros a tool did on a study day, added up: 50 for two.
function minutesOn(log, tool, minutes) {
  return (log.sessions[tool] ?? []).filter((m) => m >= minutes).reduce((sum, m) => sum + m, 0);
}

// The lines under a study tier: "25 min", or "📖 25" and "📝 25" when the day
// needed several tools. A tool covered by a banked pomodoro shows 🏦. An "any
// one" day shows the tools that were used ("📝 25"), or "🏦 banked".
function studyEntry(log, pass) {
  const needs = doneOn(log, pass);
  const show = ([tool, minutes]) => (log.banked?.includes(tool) ? "🏦" : minutesOn(log, tool, minutes));
  if (log.banked?.length && anyOneOn(pass.study, log.date)) return ["🏦 banked", ""];
  if (needs.length === 1 && !anyOneOn(pass.study, log.date)) return [log.banked?.length ? "🏦 banked" : `${show(needs[0])} min`, ""];
  const lines = needs.map((need) => `${toolInfo(need[0]).icon} ${show(need)}`);
  return [lines[0], lines.slice(1).join(" ")];
}

// "50 min e-reader + a banked HSK pomodoro"
function describeStudy(log, pass) {
  return doneOn(log, pass)
    .map(([tool, minutes]) =>
      log.banked?.includes(tool)
        ? `a banked ${toolInfo(tool).name} pomodoro`
        : `${minutesOn(log, tool, minutes)} min ${toolInfo(tool).name}`
    )
    .join(" + ");
}

// "a 25-minute e-reader session and a 25-minute HSK session"
function describeNeeds(needs) {
  return needs.map(([tool, minutes]) => `a ${minutes}-minute ${toolInfo(tool).name} session`).join(" and ");
}

// The lines under a tier (calories and steps, or minutes studied) and its date.
// Always there (empty for tiers still to come) so prize cards line up.
function renderEntry(text = "", extra = "", date = "") {
  return `
    <span class="entry">
      <span class="kcal">${escapeHtml(text)}</span>
      <span class="entry-extra">${escapeHtml(extra)}</span>
      <span class="day">${date ? escapeHtml(fmtDay(date)) : ""}</span>
    </span>`;
}

// What's next, and each prize's tokens to spend. On your own pass the token
// counts are buttons that open the token sheet.
function renderFooter(streak, prizes, upcoming, tokens, mine) {
  if (!prizes.length) return "";

  const soonest = Math.min(...upcoming.map((p) => p.tier));
  const toGo = soonest - streak;
  const nextNames = upcoming
    .filter((p) => p.tier === soonest)
    .map((p) => `${p.icon} ${p.name}`)
    .join(" + ");
  const next = upcoming.length
    ? `<span>Next: <strong>${escapeHtml(nextNames)}</strong> in ${toGo} ${toGo === 1 ? "day" : "days"}</span>`
    : "";

  const chips = tokens
    .map(({ prize, left, earned }) => {
      const value = worth(prize, left);
      const label = `${prize.name}: ${left} ${left === 1 ? "token" : "tokens"} to spend${value ? `, worth ${value}` : ""} (${earned} earned)`;
      const inner = `<span aria-hidden="true">${escapeHtml(prize.icon)}</span><strong>${left}</strong>`;
      const cls = `token${left ? " has-left" : ""}`;
      return mine
        ? `<button class="${cls}" type="button" data-token="${escapeHtml(prize.name)}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${inner}</button>`
        : `<span class="${cls}" title="${escapeHtml(label)}">${inner}</span>`;
    })
    .join("");

  return `
    <div class="pass-foot">
      ${next}
      <span class="tokens">Tokens to spend ${chips}</span>
    </div>`;
}

// ---------- Tokens ----------
// Each prize earned is a token. Tapping your token count opens a sheet to use
// one (recorded with the date) or undo one used by mistake.

let tokenPrize = null; // the prize whose sheet is open

function openTokenSheet(prizeName) {
  tokenPrize = prizeName;
  const me = players.find((p) => isMe(p));
  // In the colours of the timeline the prize is on.
  const token = tokensFor(me).find((t) => t.prize.name === prizeName);
  $("token-dialog").setAttribute("style", themeStyle({ ...mainPass(me).colors, ...token?.pass.colors }));
  renderTokenSheet();
  $("token-dialog").showModal();
}

function renderTokenSheet(message = "") {
  const me = players.find((p) => isMe(p));
  const token = me && tokensFor(me).find((t) => t.prize.name === tokenPrize);
  if (!token) return $("token-dialog").close();
  const { prize, left, earned, used, spends } = token;
  const journal = journalFor(me);
  const forJournal = journal?.prize === prize.name;
  const forGroup = journal?.groupPrize === prize.name;
  // What each token was used on, where it's in the journal.
  const named = new Map([
    ...(me.journal ?? []).filter((e) => e.spendId).map((e) => [e.spendId, e.name]),
    ...(me.groupPhotos ?? []).filter((g) => g.spendId).map((g) => [g.spendId, g.caption || "Group photo"]),
  ]);
  const thing = prize.name.toLowerCase();
  const gift = prize.gift ? ` (${prize.gift} ${prize.gift === 1 ? "was a gift" : "were gifts"} 🎁)` : "";

  const history = [...spends]
    .reverse()
    .map(
      (s) => `
        <li>
          <span>${escapeHtml(fmtDay(s.date, { year: "numeric" }))}${named.has(s.id) ? ` · <strong>${escapeHtml(named.get(s.id))}</strong>` : ""}${spendWords(prize, s) ? ` · ${escapeHtml(spendWords(prize, s))}` : ""}</span>
          <button class="link" type="button" data-unspend="${s.id}" data-tokens="${s.tokens ?? 1}">Undo</button>
        </li>`
    )
    .join("");

  let actions;
  if (!left) actions = `<p class="muted">No tokens to spend right now. Keep your streak going!</p>`;
  else if (forGroup)
    actions = `<button class="token-use" type="button" data-use="group">📸 Make a group photo</button>`;
  else if (forJournal)
    actions = `
      <button class="token-use" type="button" data-use="journal">＋ Spend on a new ${escapeHtml(thing)}</button>
      <button class="link" type="button" data-use="plain">Use one without a journal entry</button>`;
  // The name as written, so "Trip to China" keeps its capital C.
  else actions = `<button class="token-use" type="button" data-use="plain">Use a ${escapeHtml(prize.name)} token</button>`;

  $("token-dialog").innerHTML = `
    <div class="sheet-bar">
      <h2>${escapeHtml(`${prize.icon} ${prize.name} tokens`)}</h2>
      <button class="sheet-close" type="button" data-close aria-label="Close">✕</button>
    </div>
    <p class="token-count"><strong>${left}</strong> to spend${worth(prize, left) ? ` (${escapeHtml(worth(prize, left))})` : ""} <span class="muted">· ${earned} earned${escapeHtml(gift)} · ${used} used</span></p>
    ${message ? `<p class="token-msg">${escapeHtml(message)}</p>` : ""}
    <div class="token-actions">${actions}</div>
    <h3>Used</h3>
    ${history ? `<ul class="token-history">${history}</ul>` : `<p class="muted">None yet.</p>`}
    <p class="error" id="token-error"></p>`;
}

$("token-dialog").addEventListener("click", async (e) => {
  const dialog = $("token-dialog");
  if (e.target === dialog || e.target.closest("[data-close]")) return dialog.close(); // backdrop or ✕
  const use = e.target.closest("[data-use]");
  const unspend = e.target.closest("[data-unspend]");

  if (use?.dataset.use === "journal" || use?.dataset.use === "group") {
    dialog.close();
    location.hash = "journal";
    if (use.dataset.use === "group") openGroupMaker(Number(myId));
    else openEditor(Number(myId), { token: "new" });
    return;
  }

  try {
    if (use) {
      use.disabled = true;
      setState(await rpc("spend_token", { p_code: code, p_player_id: Number(myId), p_prize: tokenPrize, p_date: today() }));
      show();
      renderTokenSheet("Token used. Enjoy! 🎉");
    } else if (unspend) {
      const n = Number(unspend.dataset.tokens);
      const ask = n > 1 ? `Undo this? Its ${n} tokens go back to your tokens to spend.` : "Undo this one? It goes back to your tokens to spend.";
      if (!confirm(ask)) return;
      setState(await rpc("unspend_token", { p_code: code, p_player_id: Number(myId), p_spend_id: Number(unspend.dataset.unspend) }));
      show();
      renderTokenSheet("Undone: it's back with your tokens to spend.");
    }
  } catch (err) {
    $("token-error").textContent = `Couldn't save: ${err.message}`;
    if (use) use.disabled = false;
  }
});

// What one spend used, when it's worth saying: "3 tokens · £51", or "£17".
function spendWords(prize, spend) {
  const n = spend.tokens ?? 1;
  return [n > 1 && `${n} tokens`, worth(prize, n)].filter(Boolean).join(" · ");
}

// The opt-in card. Hidden while Hardcore Mode is on (the banner takes over).
function renderHardcoreCard(me, day, period) {
  const card = $("hardcore");
  card.hidden = Boolean(period);
  if (period) return;

  const meIn = hardcore.optins.includes(me.id);
  const others = players.filter((p) => p.id !== me.id);
  const othersIn = others.filter((p) => hardcore.optins.includes(p.id));
  const waitingOnMe = !meIn && othersIn.length > 0;
  const goal = goalOn(caloriePass(me)?.goal, day);
  const names = (list) => escapeHtml(list.map(displayName).join(" and "));

  let body;
  if (meIn) {
    body = `
      <p>You're in. Waiting for ${names(others.filter((p) => !othersIn.includes(p)))} to opt in.</p>
      <button class="link" type="button" data-opt-in="false">Cancel</button>`;
  } else {
    // Hardcore counts the day it starts, so anyone already over goal today resets straight away.
    const overToday = waitingOnMe
      ? players.filter((p) => {
          const log = p.logs.find((l) => l.date === day);
          const g = goalOn(caloriePass(p)?.goal, day);
          return log && g && netCalories(log) > g;
        })
      : [];
    body = `
      ${waitingOnMe ? `<p><strong>${names(othersIn)} wants to start it!</strong></p>` : ""}
      <p>7 days, starting today. Log over your goal${goal ? ` (${fmtKcal(goal)} kcal)` : ""} and your streak resets to 0. You both have to opt in.</p>
      ${
        overToday.length
          ? `<p class="warn">Heads up: ${names(overToday)} ${overToday.length === 1 ? "is" : "are"} already over goal today, so starting now resets ${overToday.length === 1 ? "that streak" : "those streaks"}.</p>`
          : ""
      }
      <button class="hc-join" type="button" data-opt-in="true">${waitingOnMe ? "I'm in: start Hardcore" : "I'm in"}</button>`;
  }

  card.innerHTML = `<h2>🐝🧟 Bee Jim Hardcore Mode</h2>${body}`;

  // Above the passes when someone's waiting on you, otherwise below them.
  $("passes").insertAdjacentElement(waitingOnMe ? "beforebegin" : "afterend", card);
}

// { prizeInk: "#fff" } -> "--pass-prize-ink: #fff"
function themeStyle(colors = {}) {
  return Object.entries(colors)
    .map(([key, value]) => `--pass-${key.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase())}: ${value}`)
    .join("; ");
}

const fmtKcal = (n) => n.toLocaleString();

function daysBetween(from, to) {
  return Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);
}

// ---------- Actions ----------

async function load(enteredCode) {
  try {
    setState(await rpc("get_state", { p_code: enteredCode }));
    code = enteredCode;
    storageSet(CODE_KEY, code);
    show();
  } catch (err) {
    // Only forget the code if it's wrong, not if Supabase couldn't be reached.
    if (err.message === "Invalid code") {
      code = null;
      storageRemove(CODE_KEY);
    }
    showLogin(err.message);
  }
}

$("login-form").addEventListener("submit", (e) => {
  e.preventDefault();
  load($("code").value.trim());
});

$("pick-buttons").addEventListener("click", (e) => {
  const button = e.target.closest(".pick-btn");
  if (!button) return;
  myId = button.dataset.id;
  storageSet(PLAYER_KEY, myId);
  show();
});

$("switch-player").addEventListener("click", () => {
  myId = null;
  storageRemove(PLAYER_KEY);
  show();
});

$("log-form").addEventListener("submit", async (e) => {
  e.preventDefault();
  const button = e.submitter;
  button.disabled = true;
  try {
    setState(
      await rpc("submit_log", {
        p_code: code,
        p_player_id: Number(myId),
        p_calories: Number($("calories").value),
        p_date: today(),
        // Only sent when filled in; blank keeps any steps already logged today.
        ...($("steps").value !== "" && { p_steps: Number($("steps").value) }),
        // The same for protein, which only some passes need.
        ...($("protein").value !== "" && { p_protein: Number($("protein").value) }),
      })
    );
    $("calories").value = "";
    $("steps").value = "";
    $("protein").value = "";
    $("log-details").open = false;
    show();
  } catch (err) {
    $("status").textContent = `Couldn't save: ${err.message}`;
  } finally {
    button.disabled = false;
  }
});

$("hardcore").addEventListener("click", async (e) => {
  const button = e.target.closest("button[data-opt-in]");
  if (!button) return;
  button.disabled = true;
  try {
    setState(
      await rpc("set_hardcore_optin", {
        p_code: code,
        p_player_id: Number(myId),
        p_opt_in: button.dataset.optIn === "true",
        p_today: today(),
      })
    );
    show();
  } catch (err) {
    button.disabled = false;
    button.insertAdjacentHTML("afterend", `<p class="error">${escapeHtml(err.message)}</p>`);
  }
});

// Logging reps on your own workout pass, for today or yesterday.
$("passes").addEventListener("submit", async (e) => {
  const form = e.target.closest(".workout-form");
  if (!form) return;
  e.preventDefault();
  const button = form.querySelector("button");
  button.disabled = true;
  try {
    setState(
      await rpc("submit_workout", {
        p_code: code,
        p_player_id: Number(myId),
        p_date: addDays(today(), Number(form.elements.day.value)),
        p_reps: Number(form.elements.reps.value),
      })
    );
    show();
  } catch (err) {
    form.querySelector(".workout-error").textContent = `Couldn't save: ${err.message}`;
    button.disabled = false;
  }
});

// ---------- Notify ----------
// At the bottom of someone else's card: a 🔔 Notify button that opens a box
// for writing them a message, sent as a notification from you. Suggestions
// to fit their timelines fill the box with one tap, to send as they are or edit.

const MESSAGE_MAX = 140; // the notify function cuts anything longer

function renderNotifyButton(player) {
  return `
    <div class="nudge">
      <button type="button" data-notify-to="${player.id}">🔔 Notify ${escapeHtml(player.name)}</button>
      <span class="nudge-msg" role="status"></span>
    </div>`;
}

// One-tap suggestions for a message to `player`, from what their timelines are about.
function suggestionsFor(player) {
  const ideas = ["You've got this! 💪", "Proud of you! ❤️"];
  for (const pass of passesFor(player)) {
    if (pass.study) ideas.push(`A pomodoro of ${pass.title ?? "study"} today keeps the streak alive! 📚`);
    else if (pass.workout) ideas.push(`Time to ${(pass.title ?? "work out").toLowerCase()}! Log those reps today. 🏋️`);
    else if (pass.checkin) ideas.push(`Don't forget your ${(pass.title ?? "check-in").replace(/^Take /i, "").toLowerCase()} today! ${pass.emoji ?? ""}`.trim());
    else if (pass.protein) ideas.push("Get that protein in today! 🍗");
    else ideas.push("Stick to your calories today!", "Bee Jim is watching... stay under your goal! 🐝");
  }
  return ideas;
}

let notifyTo = null; // the player the message box is for

function openNotifySheet(player) {
  notifyTo = player;
  const dialog = $("notify-dialog");
  dialog.setAttribute("style", themeStyle(mainPass(player).colors));
  dialog.innerHTML = `
    <form id="notify-form" class="notify-form">
      <div class="sheet-bar">
        <h2>${escapeHtml(`🔔 Notify ${player.name}`)}</h2>
        <button class="sheet-close" type="button" data-close aria-label="Close">✕</button>
      </div>
      <label for="notify-text">Your message</label>
      <textarea id="notify-text" rows="3" maxlength="${MESSAGE_MAX}" placeholder="Write something nice…" required></textarea>
      <p class="muted notify-count"><span id="notify-left">${MESSAGE_MAX}</span> characters left</p>
      <div class="g-ideas">
        ${suggestionsFor(player).map((s) => `<button type="button" class="g-idea" data-suggest="${escapeHtml(s)}">${escapeHtml(s)}</button>`).join("")}
      </div>
      <p class="error" id="notify-send-error"></p>
      <button type="submit" id="notify-send" class="notify-on" disabled>Send to ${escapeHtml(player.name)}</button>
    </form>`;
  dialog.showModal();
  $("notify-text").focus();
}

function updateNotifyForm() {
  const text = $("notify-text").value;
  $("notify-left").textContent = MESSAGE_MAX - text.length;
  $("notify-send").disabled = !text.trim();
}

$("notify-dialog").addEventListener("click", (e) => {
  const dialog = $("notify-dialog");
  if (e.target === dialog || e.target.closest("[data-close]")) return dialog.close(); // backdrop or ✕
  const idea = e.target.closest("[data-suggest]");
  if (idea) {
    $("notify-text").value = idea.dataset.suggest;
    updateNotifyForm();
    $("notify-text").focus();
  }
});
$("notify-dialog").addEventListener("input", () => updateNotifyForm());

$("notify-dialog").addEventListener("submit", async (e) => {
  e.preventDefault();
  const player = notifyTo;
  const send = $("notify-send");
  send.disabled = true;
  $("notify-send-error").textContent = "";
  try {
    const { sent, devices } = await callFunction("notify", {
      code,
      kind: "message",
      playerId: Number(myId),
      to: player.id,
      message: $("notify-text").value.trim(),
    });
    if (!sent) {
      $("notify-send-error").textContent = devices
        ? `Couldn't reach ${player.name}'s phone. Try again later.`
        : `${player.name} hasn't turned on notifications yet.`;
      send.disabled = false;
      return;
    }
    $("notify-dialog").close();
    const status = document.querySelector(`[data-notify-to="${player.id}"]`)?.parentElement.querySelector(".nudge-msg");
    if (status) status.textContent = `Sent to ${player.name}! 💬`;
  } catch (err) {
    $("notify-send-error").textContent = `Couldn't send: ${err.message}`;
    send.disabled = false;
  }
});

// The pill button (and its Undo / "Forgot yesterday?") on your own check-in pass.
async function sendCheckin(button) {
  button.disabled = true;
  try {
    setState(
      await rpc("submit_checkin", {
        p_code: code,
        p_player_id: Number(myId),
        p_kind: button.dataset.checkin,
        p_date: addDays(today(), Number(button.dataset.day)),
        p_done: button.dataset.done === "true",
      })
    );
    show();
  } catch (err) {
    button.closest(".checkin").querySelector(".checkin-error").textContent = `Couldn't save: ${err.message}`;
    button.disabled = false;
  }
}

$("passes").addEventListener("click", (e) => {
  const checkin = e.target.closest("[data-checkin]");
  if (checkin) return sendCheckin(checkin);
  const notify = e.target.closest("[data-notify-to]");
  if (notify) return openNotifySheet(players.find((p) => p.id === Number(notify.dataset.notifyTo)));
  const token = e.target.closest("[data-token]");
  if (token) return openTokenSheet(token.dataset.token);
  const button = e.target.closest(".scroll-btn");
  if (!button) return;
  const timeline = button.parentElement.querySelector(".timeline");
  timeline.scrollBy({ left: Number(button.dataset.dir) * timeline.clientWidth * 0.8, behavior: "smooth" });
});

$("logout").addEventListener("click", () => {
  code = null;
  myId = null;
  storageRemove(CODE_KEY);
  storageRemove(PLAYER_KEY);
  showLogin();
});

// ---------- Start ----------

// Fill the Hardcore frame. Each strip is two identical halves, so its scrolling loops seamlessly.
for (const strip of document.querySelectorAll(".hc-top span, .hc-bottom span")) {
  strip.textContent = "🐝  🧟  ".repeat(100);
}
for (const strip of document.querySelectorAll(".hc-left span, .hc-right span")) {
  strip.textContent = "🐝\n🧟\n".repeat(60);
}

initNotifications({ code: () => code, myId: () => myId });

initJournal({
  code: () => code,
  myId: () => myId,
  players: () => players,
  journalFor,
  tokensFor,
  apply(state) {
    setState(state);
    show();
  },
  // Fetches the latest state, e.g. to see if a group photo has finished.
  async refresh() {
    setState(await rpc("get_state", { p_code: code }));
    show();
  },
});

// Switching between the pass and the journal.
window.addEventListener("hashchange", () => {
  if (!players.length) return;
  window.scrollTo(0, 0);
  show();
});

if (code) load(code);
else showLogin();
