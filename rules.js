// The rules of the game. Your tier on a battle pass is your current streak.
// Someone can have more than one pass (see passes.js), each with its own
// streak, freezes and prizes, all following these same rules.
//
// - Do the pass's thing every day to keep its streak going. For a calorie pass
//   that's logging your calories; for a study pass (`study` in passes.js) it's
//   a long enough session from each study tool it needs (the e-reader, HSK);
//   for a workout pass (`workout`) it's logging that day's reps; for a check-in
//   pass (`checkin`, e.g. Abbie's tablets) it's ticking the day off.
//   A study setting with `pick` needs just one of its tools each day, chosen
//   at random by the date (dailyPick). One with `any` is happy with a session
//   from whichever of its tools gets used that day (anyOneOn).
// - Miss a day, in either mode, and your streak goes back to 0.
//   Unless you have a streak freeze: one is earned every FREEZE_EVERY days of a
//   streak, and each covers one missed day (used automatically). Freezes are
//   kept after an ordinary reset.
// - A study pass can have a pomodoro bank (`bank` in passes.js): extra
//   pomodoros done on a day are saved, and one stands in for a day that's
//   missing that tool's pomodoro, before any freeze is used (see studyRun).
// - During Bee Jim Hardcore Mode, going over your goal also sends a calorie
//   pass back to 0. Hardcore Mode is only about calories, so study and
//   workout passes carry on as normal while it's on.
//   Logged steps count: the goal is checked against calories eaten minus steps.
// - A protein pass (`protein` in passes.js, Michael's from 29 Dec 2026) counts
//   each day whose logged protein reaches the goal minus the leeway (145 g -
//   20 g = at least 125 g). Protein comes in with the calories (the Yazio sync,
//   or the log form), but it's its own timeline: falling short never touches
//   the calorie streak, and Hardcore Mode doesn't apply to it. Today can still
//   be topped up, so it's never judged until it's over.
//   A Bee Jim failure is final: freezes can't cover any day in Hardcore (going
//   over goal or missing a day), and failing wipes out every freeze you have.
// - Prizes are earned each time your streak reaches their tier. A reset
//   doesn't take them away, and climbing back up earns them again. If how often
//   a prize comes changes, each day uses the setting for that day, so prizes
//   earned before the change are kept.
//
// Dates are "YYYY-MM-DD" strings, which compare correctly as plain strings.

import { FREEZE_EVERY, KCAL_PER_STEP } from "./passes.js";

// Calories burned walking, rounded down.
export function stepKcal(steps) {
  return Math.floor((steps || 0) * KCAL_PER_STEP);
}

// What a day counts as: calories eaten minus any logged steps.
export function netCalories(log) {
  return log.calories - stepKcal(log.steps);
}

export function addDays(date, days) {
  const d = new Date(`${date}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

// Someone's goal on `date`. `goal` is a number, or a list of changes, oldest
// first: [{ kcal: 1937 }, { from: "2026-10-03", kcal: 1800 }].
export function goalOn(goal, date) {
  if (!Array.isArray(goal)) return goal;
  let kcal;
  for (const g of goal) if (!g.from || g.from <= date) kcal = g.kcal;
  return kcal;
}

// The least protein (g) a day needs on `date` to count, or null when there's
// no protein rule then. `protein` is a list of changes, oldest first:
// [{ from: "2026-12-29", grams: 145, leeway: 20 }] needs at least 125 g.
export function proteinNeededOn(protein, date) {
  let rule = null;
  for (const r of [protein ?? []].flat()) if (!r.from || r.from <= date) rule = r;
  return rule ? rule.grams - (rule.leeway ?? 0) : null;
}

// Whether a logged day has enough protein for a protein pass. A day before the
// rule starts, or with no protein logged, never counts.
export function proteinOk(log, protein) {
  const needs = proteinNeededOn(protein, log.date);
  return needs !== null && (log.protein ?? -1) >= needs;
}

// How many days apart a prize comes on `date`, or null if it isn't running yet.
// `every` is a number, or a list of changes, oldest first:
// [{ days: 14 }, { from: "2026-11-16", days: 25 }].
export function everyOn(every, date) {
  if (!Array.isArray(every)) return every;
  let days = null;
  for (const e of every) if (!e.from || e.from <= date) days = e.days;
  return days;
}

// Whether `prize` unlocks at `tier` when it's reached on `date`. The first one
// comes at tier `first` (or `every` if there's no `first`), then one every
// `every` tiers after that. A prize with only `first` comes once per streak.
export function unlocksAt(prize, tier, date) {
  const days = everyOn(prize.every, date); // undefined if it doesn't repeat
  if (days === null) return false; // its schedule hasn't started yet
  const first = prize.first ?? days;
  if (tier === first) return true;
  return Boolean(days) && tier > first && (tier - first) % days === 0;
}

// The prizes that unlock at `tier` when it's reached on `date`.
export function prizesAt(prizes, tier, date) {
  return prizes.filter((p) => unlocksAt(p, tier, date));
}

// What a study pass needs on `date`: { tool: minutes }, e.g. { ereader: 25 },
// or null if it hasn't started. `study` is one setting or a list of changes,
// oldest first: [{ needs: { ereader: 25 } }, { from: "...", needs: { ereader: 25, hsk: 25 } }].
// A setting can say `pick: { ereader: 25, hsk: 25 }` instead of `needs`: then
// each day needs just one of those, chosen at random by dailyPick.
// Or `any: { ereader: 25, hsk: 25, ... }`: then a session from any one of
// those tools will do, whichever it is (see anyOneOn). This gives back the
// tools it lists, of which one is needed.
export function studyOn(study, date) {
  const s = studyRuleOn(study, date);
  return s ? s.needs ?? s.any ?? dailyPick(s.pick, date) : null;
}

// Whether the study setting on `date` is happy with any one of its tools
// (`any`), rather than needing every tool studyOn gives.
export function anyOneOn(study, date) {
  return Boolean(studyRuleOn(study, date)?.any);
}

// The study setting in force on `date`, if any.
export function studyRuleOn(study, date) {
  let rule = null;
  for (const s of [study].flat()) if (!s.from || s.from <= date) rule = s;
  return rule;
}

// One of `options` ({ tool: minutes }) for `date`, "at random" but always the
// same for the same date, so every device (and the evening reminder in
// supabase/functions/notify, which copies this) agrees on the day's pick.
export function dailyPick(options, date) {
  const tools = Object.keys(options).sort();
  let hash = 2166136261; // FNV-1a over the date
  for (const ch of `calorie-pass:${date}`) hash = Math.imul(hash ^ ch.charCodeAt(0), 16777619) >>> 0;
  const tool = tools[hash % tools.length];
  return { [tool]: options[tool] };
}

// How many pomodoros a tool's sessions on one day ([minutes, ...]) make, when
// one needs `minutes`: each session at least that long is one.
export function pomodoros(sessions = [], minutes) {
  return sessions.filter((m) => m >= minutes).length;
}

// Whether a day's sessions ({ tool: [minutes, ...] }) cover everything `needs`
// asks for, or, with `anyOne`, at least one of its tools.
export function studied(needs, sessions, anyOne = false) {
  const has = ([tool, minutes]) => pomodoros(sessions[tool], minutes) > 0;
  return Boolean(needs) && (anyOne ? Object.entries(needs).some(has) : Object.entries(needs).every(has));
}

// Someone's study sessions as one entry per day, oldest first, with every
// session each tool sent that day: [{ date, sessions: { ereader: [25, 25], hsk: [25] } }].
export function studyDays(player) {
  const days = new Map();
  for (const r of player.reading ?? []) {
    const day = days.get(r.date) ?? { date: r.date, sessions: {} };
    const tool = r.source ?? "ereader"; // before tools were recorded, only the e-reader sent sessions
    (day.sessions[tool] ??= []).push(r.minutes);
    days.set(r.date, day);
  }
  return [...days.values()].sort((a, b) => a.date.localeCompare(b.date));
}

// Plays a study pass's days from the first session up to `today`, with its
// pomodoro bank (`bank` in passes.js). Returns:
//   days - the days that count, oldest first: [{ date, sessions, banked: [tool, ...] }]
//          (`banked` lists the tools a banked pomodoro stood in for that day)
//   bank - banked pomodoros left: { tool: count }
// From the bank's start, every pomodoro beyond the one a tool needs each day
// is banked. A day that's over and is missing a tool's pomodoro uses a banked
// one of that tool, if every missing tool has one; it then counts as a full
// day. Otherwise the day is missed (and streak freezes take over) and the bank
// is left alone. Today isn't over, so it never uses the bank.
// On an `any` day, one pomodoro from any of its tools is the day's, and every
// other one is banked. A missed `any` day uses a banked pomodoro of any of its
// tools: whichever has most saved, to keep some of each for days that need a
// particular one.
export function studyRun(pass, player, today) {
  const sessionsOn = new Map(studyDays(player).map((d) => [d.date, d.sessions]));
  const bankFrom = pass.bank?.from;
  const bank = {};
  const days = [];
  const first = [...sessionsOn.keys()][0];
  if (!first) return { days, bank };

  for (let date = first; date <= today; date = addDays(date, 1)) {
    const needs = studyOn(pass.study, date);
    if (!needs) continue;
    const sessions = sessionsOn.get(date) ?? {};
    const banking = Boolean(bankFrom) && date >= bankFrom;

    if (anyOneOn(pass.study, date)) {
      // The first of these tools with a pomodoro gives the day's; the rest are extra.
      let counted = false;
      for (const [tool, minutes] of Object.entries(needs)) {
        let done = pomodoros(sessions[tool], minutes);
        if (done && !counted) {
          counted = true;
          done--;
        }
        if (banking && done) bank[tool] = (bank[tool] ?? 0) + done;
      }
      if (counted) {
        days.push({ date, sessions, banked: [] });
      } else if (banking && date < today) {
        // Stable sort, so a tie goes to the tool listed first.
        const [tool] = Object.keys(needs).filter((t) => bank[t] > 0).sort((a, b) => bank[b] - bank[a]);
        if (tool) {
          bank[tool]--;
          days.push({ date, sessions, banked: [tool] });
        }
      }
      continue;
    }

    const missing = [];
    for (const [tool, minutes] of Object.entries(needs)) {
      const done = pomodoros(sessions[tool], minutes);
      if (!done) missing.push(tool);
      else if (banking && done > 1) bank[tool] = (bank[tool] ?? 0) + done - 1;
    }
    if (!missing.length) {
      days.push({ date, sessions, banked: [] });
    } else if (banking && date < today && missing.every((tool) => bank[tool] > 0)) {
      for (const tool of missing) bank[tool]--;
      days.push({ date, sessions, banked: missing });
    }
  }
  return { days, bank };
}

// Whether a pass is about calories: not a study, workout, check-in or protein pass.
export function isCaloriePass(pass) {
  return !pass.study && !pass.workout && !pass.checkin && !pass.protein;
}

// The days that move a pass on, oldest first. A calorie pass counts every day
// with calories logged ([{ date, calories, steps }]). A study pass counts days
// with everything it needed, from that day's sessions or the bank (see studyRun).
// A workout pass counts every day with reps logged ([{ date, reps }]).
export function passDays(pass, player, today) {
  if (pass.workout) return player.workouts ?? [];
  // A check-in pass (`checkin: "tablets"`) counts each day ticked off: [{ date, kind }].
  if (pass.checkin) return (player.checkins ?? []).filter((c) => c.kind === pass.checkin);
  // A protein pass counts the logged days with enough protein (see proteinOk).
  if (pass.protein) return player.logs.filter((log) => proteinOk(log, pass.protein));
  if (!pass.study) return player.logs;
  return studyRun(pass, player, today).days;
}

// One pass's streak for one player (see playStreak), plus, for a study pass,
// what's left in its pomodoro bank. Hardcore Mode is only about calories, so
// it doesn't touch study or workout passes.
export function playPass(pass, player, { periods, today }) {
  const study = pass.study ? studyRun(pass, player, today) : null;
  return {
    ...playStreak(study ? study.days : passDays(pass, player, today), {
      goal: pass.goal,
      prizes: pass.prizes,
      periods: isCaloriePass(pass) ? periods : [],
      today,
    }),
    bank: study?.bank ?? {},
  };
}

// How many of a prize's tokens have been spent. `spends` is [{ prize, date, tokens }]:
// one spend can use several tokens (a pricier plushie); older ones used one.
export function tokensUsed(spends, prizeName) {
  return spends.filter((s) => s.prize === prizeName).reduce((n, s) => n + (s.tokens ?? 1), 0);
}

// Tokens left to spend for each prize, in the same order as `prizes`: earned on
// the pass (from playStreak) minus spent.
export function tokensLeft(prizes, earned, spends = []) {
  return prizes.map((p, i) => Math.max(0, earned[i] - tokensUsed(spends, p.name)));
}

// The Hardcore period covering `date`, if there is one.
export function hardcorePeriodOn(date, periods) {
  return periods.find((p) => p.start <= date && date <= p.end);
}

// Replays the days that count for a pass (oldest first, see passDays) and returns:
//   run    - the days making up the current streak, so tier 1 is run[0]
//   reset  - what ended the previous streak, if anything:
//            { date, calories (net of steps), goal } for going over goal in Hardcore,
//            { date, missed: true } for a day that didn't count
//   earned - how many of each prize have been earned (plus any gift), in the same order as `prizes`
//   freezes - streak freezes left
//   frozen  - the missed days that freezes covered
export function playStreak(logs, { goal, prizes, periods, today }) {
  let run = [];
  let reset = null;
  let last = null;
  const earned = prizes.map((p) => p.gift ?? 0);
  let freezes = 0;
  const frozen = [];

  // Days `from`..`to` didn't count: use a freeze for each if there are
  // enough, otherwise the streak resets. Missing a Hardcore day is a Bee Jim
  // failure, which freezes can't cover and which wipes them all out.
  const miss = (from, to) => {
    const days = [];
    for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
    if (days.some((d) => hardcorePeriodOn(d, periods))) {
      run = [];
      freezes = 0;
      reset = { date: days.find((d) => hardcorePeriodOn(d, periods)), missed: true };
    } else if (freezes >= days.length) {
      freezes -= days.length;
      frozen.push(...days);
    } else {
      run = [];
      reset = { date: from, missed: true };
    }
  };

  for (const log of logs) {
    if (last && log.date > addDays(last, 1)) miss(addDays(last, 1), addDays(log.date, -1));
    last = log.date;

    const hardcore = Boolean(hardcorePeriodOn(log.date, periods));
    const limit = goalOn(goal, log.date);
    if (hardcore && netCalories(log) > limit) {
      run = [];
      freezes = 0; // Bee Jim failure: no freezes survive it
      reset = { date: log.date, calories: netCalories(log), goal: limit };
      continue;
    }

    run.push({ ...log, hardcore });
    for (const p of prizesAt(prizes, run.length, log.date)) earned[prizes.indexOf(p)]++;
    if (run.length % FREEZE_EVERY === 0) freezes++;
  }

  // Nothing logged yesterday (or since) breaks the streak too. Today isn't over yet.
  if (last && last < addDays(today, -1)) miss(addDays(last, 1), addDays(today, -1));

  return { run, reset, earned, freezes, frozen };
}
