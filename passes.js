// Each person's battle passes: colours and prizes.
// Names must match the players table in Supabase exactly.
// Someone can have more than one pass, each with its own streak and prizes.
// Each person gets one card on the page (in the order they're listed here),
// with a timeline for each of their passes. The card, and everything else
// about that person (e.g. the "Who's using this device?" buttons), uses their
// first pass's emoji and colours. A later pass's `colors` only change its own
// timeline: leave out bg and border so it matches the card.
//
// What moves a pass on:
// - A calorie pass (the default) counts each day with calories logged.
// - `study` makes it a study pass instead: a day counts once each tool it
//   `needs` has sent a session of at least that many minutes that day.
//     study: { needs: { ereader: 25 } }
//   To change what's needed from a given day without affecting earlier days,
//   list the changes:
//     study: [{ needs: { ereader: 25 } }, { from: "2026-12-01", needs: { ereader: 25, hsk: 25 } }]
//   `pick` instead of `needs` makes each day need just one of the tools,
//   chosen at random but the same for everyone that day:
//     { from: "2026-12-08", pick: { ereader: 25, hsk: 25 } }
//   `any` instead makes a session from any one of the tools enough, whichever
//   you feel like that day (and a second one goes in the bank):
//     { from: "2026-12-30", any: { ereader: 25, hsk: 25, anki: 25 } }
//   The tools are in STUDY_TOOLS below. Bee Jim Hardcore Mode doesn't apply to
//   study passes.
// - `workout: true` makes it a workout pass instead: a day counts once its reps
//   are logged in the box on that pass's timeline (today's, or yesterday's the
//   next morning). Any number of reps counts; they're the proof it was done.
//   Bee Jim Hardcore Mode doesn't apply to workout passes.
// - `checkin: "tablets"` makes it a check-in pass: a day counts once it's
//   ticked off with the pill-shaped button on that timeline (today, or
//   yesterday the next morning). The name keeps different check-ins apart.
//   Hardcore Mode doesn't apply to these either.
// - `bank: { from: "2026-11-21" }` gives a study pass a pomodoro bank from that
//   day: each pomodoro beyond the one a tool needs that day is saved, and a
//   later day missing that tool's pomodoro uses a saved one automatically (and
//   counts as a full day). It's used before any streak freeze, and stays after
//   a reset.
// - `checklist` shows a study pass's day as a list to tick off, each item
//   ticking itself once any of its `tools` has sent a pomodoro that day:
//     checklist: [{ label: "Shadowing", icon: "🗣️", tools: ["shadowing"] }]
//   It only shows how the day is going; `study` still decides what counts.
// `title` names a later pass, shown with its `emoji` above its timeline.
//
// One tier = one day of the pass's streak (see rules.js). A prize with
// `every: 14` unlocks at tiers 14, 28, 42, ...
// `first` moves the first one: `first: 7, every: 14` unlocks at 7, 21, 35, ...
// A prize with only `first` unlocks once per streak, at that tier.
// To change how often a prize comes from a given day, without changing what was
// earned before, list the changes (a prize with no entry yet isn't running):
//   every: [{ days: 14 }, { from: "2026-11-16", days: 25 }]
// `gift: 1` starts someone off with one token of that prize.
// `value: 17` says one token of that prize is worth £17. The page shows what
// tokens are worth, and a journal entry can be bought with several of them
// (a pricier plushie takes more than one).
// A prize's name is how its spent tokens are found, so give each of a person's
// prizes a different name (across all their passes), and don't rename one
// that's been spent.
// `goal`: during Bee Jim Hardcore Mode, logging more than this resets your streak.
// To change it from a given day without affecting earlier days, list the changes:
//   goal: [{ kcal: 1937 }, { from: "2026-10-03", kcal: 1800 }]
// `protein` makes it a protein pass: from its `from` date, a day counts once
// its logged protein is at least `grams` minus `leeway` (see rules.js). It's a
// timeline of its own, so falling short never touches the calorie streak, and
// Hardcore Mode doesn't apply. Like `goal`, it's a list of changes, so a new
// entry never affects earlier days:
//   protein: [{ from: "2026-12-29", grams: 145, leeway: 20 }]
// The protein comes in with the calories: the nightly Yazio sync sends it, and
// it can be typed into the log form.
// Each prize earned is a token to spend. Tap your token count on your pass to
// use one; it's recorded with the date.
// `journal`: gives that person a photo journal (see journal.js). Entries can be
// bought with a token of the `prize` named, and the journal is called `title`.
// A `groupPrize` token makes a group photo of everything in the journal (see
// supabase/functions/group-photo).

// Tiers shown on the timeline. When someone reaches the end, it extends by
// the same amount again (100, then 200, ...).
export const TIMELINE_LENGTH = 100;

// A streak freeze is earned every this many days of a streak. Each one covers
// one missed day automatically, so the streak carries on (see rules.js).
export const FREEZE_EVERY = 15;

// Calories walking burns per step, deducted from what you ate when you log steps.
// Conservative: walking costs about 0.5 kcal per kg per km on top of resting
// (lower than the ~0.8 often quoted for brisk walking). At 71 kg that's ~35 kcal/km,
// and at ~1,400 steps/km that's 0.025 kcal a step, so 10,000 steps = 250 kcal.
export const KCAL_PER_STEP = 0.025;

// The tools that send timed study sessions, by the name each one sends
// (see "Study tools" in the README). A new tool also needs adding to
// submit_study in supabase/schema.sql, which turns away names it doesn't know.
export const STUDY_TOOLS = {
  ereader: { name: "e-reader", icon: "📖", done: "Read today", todo: "Not read today" },
  hsk: { name: "HSK", icon: "📝", done: "HSK done today", todo: "No HSK today" },
  anki: { name: "Anki", icon: "🃏", done: "Anki done today", todo: "No Anki today" },
  shadowing: { name: "shadowing", icon: "🗣️", done: "Shadowed today", todo: "No shadowing today" },
};

export const PASSES = {
  Abbie: [
    {
      emoji: "🐝",
      goal: [{ kcal: 1937 }, { from: "2026-10-03", kcal: 1800 }],
      // Lime green, teal and yellow
      colors: {
        bg: "#f6fbe8",
        border: "#d5eab0",
        ink: "#0e6b69",
        track: "#d3e6b3",
        line: "#8ccf3a",
        node: "#12928f",
        prize: "#ffd43b",
        prizeInk: "#0e4f4e",
      },
      // From 16 Nov 2026 the Plushie moves to every 25 days and an Accessory takes
      // its old every-14 spot. Plushies earned before then are kept.
      // Three Group Photos are gifts: two to start, and one more (17 Nov 2026)
      // to retry the first in the new pastel art style.
      prizes: [
        { every: [{ from: "2026-11-16", days: 14 }], name: "Plushie Accessory", icon: "🎀" },
        { every: 20, name: "Merch", icon: "👕" },
        // Each Plushie token is worth £17, so a pricier plushie can take several.
        { every: [{ days: 14 }, { from: "2026-11-16", days: 25 }], name: "Plushie", icon: "🧸", value: 17 },
        { every: [{ from: "2026-11-16", days: 50 }], name: "Group Photo!", icon: "📸", gift: 3 },
      ],
      journal: { prize: "Plushie", groupPrize: "Group Photo!", title: "Plushie Journal" },
    },
    {
      // Weight lifting, separate from calories (from 23 Nov 2026). Abbie logs
      // her reps on the page each day she lifts. No prizes, just the streak.
      title: "Lift weights",
      emoji: "🏋️‍♀️",
      workout: true,
      // Coral, to stand out from the lime and teal on the same card
      colors: {
        ink: "#a2472b",
        line: "#e8825c",
        node: "#e8825c",
      },
      prizes: [],
    },
    {
      // Taking her tablets each day (from 8 Dec 2026), ticked off with the pill
      // button on this timeline. No prizes, just the streak.
      title: "Take tablets",
      emoji: "💊",
      checkin: "tablets",
      // Lavender, a calm third colour beside the lime, teal and coral
      colors: {
        ink: "#5a3f8c",
        line: "#9d84d6",
        node: "#8a6fcc",
      },
      prizes: [],
    },
  ],

  Michael: [
    {
      emoji: "🧌",
      goal: [{ kcal: 1900 }, { from: "2026-10-20", kcal: 2100 }, { from: "2026-11-25", kcal: 2300 }],
      // Drampa blue and Drampa beige
      colors: {
        bg: "#f4efe1", // panel
        border: "#dcd2ba",
        ink: "#1f5857", // name, tier number
        track: "#d3c7aa", // timeline not reached yet
        line: "#3a8a89", // timeline reached
        node: "#3a8a89",
        prize: "#2b7271", // earned prize card
        prizeInk: "#f4efe1",
      },
      prizes: [{ every: 20, name: "Takeaway", icon: "🥡" }],
    },
    {
      // Protein, as its own timeline (from 29 Dec 2026): Yazio's goal of 145 g,
      // with 20 g of leeway below it (any amount above is fine), so a day needs
      // at least 125 g. No prizes, just the streak. Keep PROTEIN_FROM and
      // PROTEIN_NEEDS in supabase/functions/notify in step with this.
      title: "Protein",
      emoji: "🍗",
      protein: [{ from: "2026-12-29", grams: 145, leeway: 20 }],
      // Warm amber, beside the teal calories and the indigo Chinese
      colors: {
        ink: "#8a4b14",
        line: "#c9813a",
        node: "#b86f2a",
      },
      prizes: [],
    },
    {
      // Chinese study, separate from calories. The e-reader has sent 25-minute
      // reading sessions since 11 Nov 2026, and those alone counted until 20 Nov.
      // From then, each day needs a 25-minute HSK pomodoro as well.
      title: "Chinese",
      emoji: "📚",
      study: [
        { needs: { ereader: 25 } },
        { from: "2026-11-20", needs: { ereader: 25, hsk: 25 } },
        // Both every day was too much: from 8 Dec 2026, each day picks one of
        // them at random (the same pick on every device), and only that's needed.
        { from: "2026-12-08", pick: { ereader: 25, hsk: 25 } },
        // From 30 Dec 2026 Michael chooses: one 25-minute pomodoro from any of
        // these does, Anki and the shadowing app included. A second goes in
        // the bank, whichever tool it's from. The shadowing app's sessions are
        // 6 minutes long, so one of those counts too. (Shadowing was first set
        // to 25 and changed to 6 on 30 Dec itself, so no earlier day changes.)
        { from: "2026-12-30", any: { ereader: 25, hsk: 25, anki: 25, shadowing: 6 } },
      ],
      // Extra pomodoros from 21 Nov 2026 on are saved to cover a missed one.
      bank: { from: "2026-11-21" },
      // Today's checklist on this timeline (from 30 Dec 2026). It's a guide to
      // the day: the streak still needs just one pomodoro (see `study`).
      checklist: [
        { label: "Flashcards", icon: "🃏", tools: ["anki"] },
        { label: "Reading or HSK pomodoro", icon: "📖", tools: ["ereader", "hsk"] },
        { label: "Shadowing", icon: "🗣️", tools: ["shadowing"] },
      ],
      // Dusty indigo, to sit beside the Drampa teal on the same beige card
      colors: {
        ink: "#33466b",
        line: "#5b6f9e",
        node: "#5b6f9e",
        prize: "#4a5d8a",
        prizeInk: "#f4efe1",
      },
      // £100 at day 7 of a streak, then another every 14 days after that
      // (21, 35, 49, ...). A trip to China at day 100.
      prizes: [
        { first: 7, every: 14, name: "£100", icon: "💷" },
        { first: 100, name: "Trip to China", icon: "✈️" },
      ],
    },
  ],
};
