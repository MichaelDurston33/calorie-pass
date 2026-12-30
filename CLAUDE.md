# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

A two-player calorie "battle pass" for Michael (player 1) and Abbie (player 2). It's a static site on GitHub Pages
(plain ES modules, no framework, no build step, no package.json) backed by Supabase Postgres, plus one Supabase
Edge Function (`group-photo`) that calls OpenAI. Pushing to `main` deploys to the live site, and GitHub Pages
caches files for about 10 minutes, so after a deploy the page needs a hard refresh (Ctrl+Shift+R).

## Commands

There is no build, lint or test tooling, and no tests are committed.

- **Run locally:** ES modules don't load from `file://`, so serve the folder with any static server (for example
  `npx http-server .`, or VS Code Live Server). It talks to the real Supabase project in `config.js`.
- **Preview Hardcore Mode:** add `?hardcore` to the URL. It fakes a 7-day period on this device only, without
  saving anything.
- **Offline preview / UI checks:** every network call goes through `rpc()` or `callFunction()` in `util.js`, both
  of which use `fetch`. Stubbing `window.fetch` with a fake `get_state` payload, and setting the localStorage keys
  `calorie-pass-code` and `calorie-pass-player`, gives a full preview without touching real data. Headless
  Edge/Chrome screenshots of that are how UI changes have been checked before pushing.
- **Testing the rules:** `rules.js` is pure. Its only import is `passes.js`, and it touches no DOM, so Node (22+)
  can import it directly and call `playPass` (or `playStreak`) with made-up logs and reading sessions.
- **Testing the edge function:** `supabase/functions/group-photo/index.ts` exports `handle(req)`. Mock
  `Deno.env`, `EdgeRuntime.waitUntil` and `fetch` to exercise it.
- **Database changes:** edit `supabase/schema.sql`. Claude can't apply it, because the site only has the
  publishable key. Michael pastes the whole file into the Supabase SQL Editor and runs it. Until then the live
  site will error on any new or changed function, so say so plainly whenever a change needs this.
- **Edge function changes:** edit the repo file, then Michael pastes it into Supabase's dashboard editor
  (Edge Functions > group-photo) and redeploys. There's no CLI deploy, so the repo copy is the source of truth.
- **Bee Jim pictures:** `node tools/make-bee-jim.mjs [awake|asleep]` remakes `static/bee-jim-*.jpg` with
  OpenAI. It reads `OPENAI_API_KEY` from a gitignored `.env`, which Michael creates when it's needed and
  deletes afterwards. Never print the key or ask for it in chat. The asleep picture is drawn from the awake
  one, so remaking awake means remaking asleep too.

## Architecture

### Data flow: one big read, server-computed nothing

- `get_state(p_code)` returns everything in one JSON blob:
  - every player's full calorie logs, reading sessions, workouts, token spends, journal entries and group photos;
  - Hardcore periods and opt-ins.
- Photos are left out of that blob (see below).
- Every write RPC (`submit_log`, `spend_token`, `save_journal_entry`, …) returns `get_state` again. The page then
  calls `setState()` and `show()`, which re-render the whole view with `innerHTML`. Module-level variables in
  `app.js` are the only client state.

### Game logic lives in the browser, not the database

The database stores raw facts only: logs, reading sessions, workouts, Hardcore periods, token spends and journal rows.

A player can have several passes (Michael has a calorie pass and a Chinese study pass; Abbie has a calorie pass
and a Lift weights workout pass). On every render,
`rules.js` `playPass` replays each pass from scratch and derives:
- the streak (which is also their tier);
- prizes earned;
- streak freezes, and the days they covered;
- what ended the last streak.

What counts as a day depends on the pass (`passDays`):
- **A calorie pass** counts each day with a calorie log. Hardcore Mode applies only to calorie passes.
- **A study pass** (`study` in `passes.js`) counts each day on which every tool in `needs` sent a long enough
  session (`studyOn`, `studied`). `needs` is a dated list, like `goal`. Sessions live in `reading_sessions`
  with a `source` (the tool's name). Rows from before that column existed are the e-reader's, and the client
  treats a missing `source` as `ereader` too. `get_state` returns every session, not one per day.
- **The pomodoro bank** (`bank` on a study pass): `studyRun` walks every day from the first session to today.
  It banks pomodoros beyond each tool's one a day, and fills a past day's missing pomodoros from the bank,
  but only when every missing tool has one. Bank-filled days carry `banked: [tool]` and count as full days.
  Because a resend must not bank a fake pomodoro, `submit_reading` and `submit_study` ignore a session with
  the same source and minutes as one recorded in the last 20 minutes (`submit_study`: a minute less than
  `p_minutes`, up to 20, so back-to-back 6-minute shadowing sessions both count).
- **A workout pass** (`workout: true` in `passes.js`, Abbie's Lift weights) counts each day with a row in
  `workouts` (`{ date, reps }`, one per player per day). Unlike the other kinds, it's logged on the site itself:
  the owner's lane has a reps box (`renderWorkoutForm`) that calls `submit_workout` for today or yesterday.
- **A check-in pass** (`checkin: "tablets"`, Abbie's Take tablets) counts each day with a row in `checkins` of
  that `kind`. The owner ticks it off with the pill button (`renderCheckin`), which calls `submit_checkin`
  (`p_done` false unticks) for today or yesterday.
- **A protein pass** (`protein: [{ from, grams, leeway }]`, Michael's 🍗 Protein) counts each calorie log whose
  `protein` is at least `grams - leeway` (`proteinOk`). It has no data of its own: protein rides on
  `calorie_logs.protein`, sent by the Yazio sync or the log form's protein box.
- `isCaloriePass` in `rules.js` tells calorie passes apart from study, workout, check-in and protein passes; only
  calorie passes get Hardcore Mode and supply the Hardcore goal.
- **Daily pick:** a study setting with `pick` instead of `needs` (Michael's Chinese pass, 8–29 Dec 2026) needs
  one tool a day, chosen by `dailyPick` (an FNV hash of the date, so it's deterministic).
- **Any one:** a study setting with `any` (Michael's Chinese pass from 30 Dec 2026: ereader, hsk, anki,
  shadowing) is happy with a pomodoro from any one of its tools (`anyOneOn`). `studyOn` returns the choices,
  so code that lists what a day needed must check `anyOneOn` first. In `studyRun`, the day's first
  pomodoro counts, and every other one is banked under its own tool. A missed past day takes one from
  whichever of its tools has most banked. Shadowing counts from 6 minutes, the others from 25. The
  `notify` evening reminder's `CHINESE_TOOLS` must list the same tools and minutes.
- **Checklist:** `checklist` on a study pass (`renderChecklist`) lists today's items, each ticked once any of
  its `tools` has a pomodoro today. It's display only and never affects the streak, so it isn't dated.

Tokens are worked out as:
- **tokens left** = earned (from `playStreak`, including any `gift`) − the sum of `token_spends.tokens` over the
  rows with that prize's `name` (`tokensLeft`, `tokensUsed`). A spend can use several tokens: a prize with a
  `value` (Abbie's Plushie, £17) lets one journal entry take more than one. `save_journal_entry`'s
  `p_tokens` sets how many, and the client only sends it when the count changes. A missing `tokens` counts
  as 1.

Consequences:
- **Prize names are keys.** `token_spends.prize`, journal entries and group photos all refer to a prize by its
  display name, with no pass column. Renaming a prize in `passes.js` orphans its spends, so it would need a data
  migration. A player's prize names must also be unique across all their passes.
- **Never edit a past rule in place.** Settings that change over time (`goal`, a prize's `every`) are lists of
  `{ from: "YYYY-MM-DD", ... }` entries, and each day uses the entry in force on that day. To change a rule, add a
  new dated entry, so streaks and tokens already earned don't change. A prize with no entry yet in force isn't
  running.
- Dates everywhere are `YYYY-MM-DD` strings compared as strings. `today()` is the browser's local date. Write
  RPCs only accept dates within a day of the server's `current_date`, so past days can't be backfilled from
  the site.
- The server can't enforce token counts. Rate limits in SQL (for example, at most 4 group photo tries a day)
  are the backstop.

### Config vs code

- `passes.js`: each player's list of passes, keyed by the player's `name`, which must match the `players` table.
  A player's first pass supplies their emoji and colours elsewhere (picker, "Logging as"). Its header comment
  documents every option: colours, `title`, `goal`, `study`, `prizes` (`every`, `first`, `gift`) and `journal`.
  `STUDY_TOOLS` there names the study tools and how each is shown.
- `journal-palette.js`: the journal's design tokens: frames, backdrops, tapes, fonts, page colours, and the
  default styles for entries and group photos. Each entry's `style` jsonb stores only these ids.
  `resolveStyle()` falls back to the defaults for unknown ids.
- `README.md` "Rules" describes the game for humans. Keep it in sync when rules or prize schedules change.

### Security model

- Every table has Row Level Security on and **no policies**, so the publishable key can't touch tables.
- All access is through `SECURITY DEFINER` functions that start with `perform check_code(p_code)` (a single
  shared code in `settings`).
- The page stores the code in localStorage, and the client chooses `p_player_id`. That's acceptable for two
  trusted people, and is by design.
- A new RPC needs a `grant execute on function name(<full arg types>) to anon;` line at the bottom of
  `schema.sql`.
- The publishable key in `config.js` is meant to be public. The OpenAI key exists only as the Supabase secret
  `OPENAI_API_KEY`, apart from a separate key that lives in a local `.env` only while the Bee Jim pictures are
  being remade.

### schema.sql is re-run whole

`schema.sql` must stay idempotent, because it's re-run from top to bottom every time:
- `create table if not exists`, then `alter table … add column if not exists` for later columns.
- Functions use `create or replace`.
- When a function's arguments change, Postgres treats it as a new overload. Add a
  `drop function if exists name(<old arg types>);` before it, and update its grant line.
- One-off data fixes go at the end, guarded so that re-running them is harmless.

### External callers of the RPCs

Not everything goes through this site, so keep these signatures stable or update their callers:
- `submit_log`: called nightly for **both** players by the scheduler in Michael's separate `yazio-mcp` project
  (Fly.io), which overwrites the calories with Yazio's figure. Since 29 Dec 2026 it also sends `p_protein` (grams,
  from Yazio); a blank `p_protein` or `p_steps` keeps what's already logged. The sync retries without
  `p_protein` if the database doesn't know it yet.
- Michael's protein rule is in two places: `protein` on his **Protein pass** in `passes.js` (what counts:
  `passDays` keeps the calorie logs whose `protein` reaches `proteinNeededOn`), and `PROTEIN_FROM` /
  `PROTEIN_NEEDS` in `supabase/functions/notify/index.ts` (the 9pm reminder). Keep them the same. Protein
  never affects the calorie streak; it was briefly part of the calorie pass (29–30 Dec 2026) before getting
  its own timeline.
- `submit_reading`: called by Michael's e-reader when a 25-minute session finishes. It feeds his Chinese study
  pass. The request format is in the README.
- `submit_study`: the same thing for every other study tool, named in `p_source`: `hsk` (Michael's HSK Book
  pomodoro), `anki` and `shadowing` (his shadowing app), from 30 Dec 2026. Each call is one finished
  session, not a running total. It only accepts names in its list, which must match `STUDY_TOOLS` in
  `passes.js`.

### Two views, two modules

- `app.js` handles login, the player picker, passes, the timeline, tokens and Hardcore Mode.
- `journal.js` is the photo journal. `app.js` calls `initJournal(ctx)` with accessors (`players`, `journalFor`,
  `tokensFor`, `apply`, `refresh`, …), so the journal doesn't import app state.
- The view is chosen by the URL hash (`#journal`), and the tab only appears if some pass has `journal`.
- The Hardcore bee/zombie frame (`body.hardcore`) is deliberately hidden on the journal view, and so is Bee
  Jim's daily visit. That's the `#bee-jim` dialog: only while a Hardcore period is on, the first time the pass
  view loads each day on a device
  (localStorage `calorie-pass-bee-jim`), it shows the awake picture if `calorieStreakBroken`, otherwise the
  asleep one.
- Each player is one card (`renderCard`), in their first pass's colours, with one timeline (`.lane`) per pass.
  Colours are CSS variables from `pass.colors` (`themeStyle`); a later pass sets them on its own lane, so it
  leaves out `bg` and `border` to match the card. The journal page's colours
  are `--j-*` variables taken from `PAGE`.

### Push notifications

- `notifications.js` draws the 🔔 card. It registers `sw.js`, a push-only service worker with **no fetch
  handler**, so it never caches the site. It subscribes with `VAPID_PUBLIC_KEY` from `config.js` and saves the
  subscription with `save_push_subscription`, which is re-saved on each visit so it follows "Not you?".
- `supabase/functions/notify` sends the notifications. It encrypts each push itself (RFC 8291 aes128gcm, Web
  Crypto only) and signs with the Supabase secret `VAPID_PRIVATE_KEY`. It checks the code via `get_state`.
  The `kind`s are `test`, `message` (the 🔔 Notify box at the bottom of the other player's card: `to` and `message`, tidied and cut to `MESSAGE_MAX`; the suggestions are `suggestionsFor` in app.js), `nudge` (only for pages from before Notify), and `hardcore`, `group-photo` and `evening`.
  The last three come from the database through `send_notification`, which uses pg_net and is revoked from
  anon; `set_hardcore_optin` and `finish_group_photo` call it. pg_cron runs `evening` at 20:00 and 21:00 UTC,
  and the function only acts at 21:00 UK time. Its `EVENING` checks duplicate what `passes.js` needs, so keep
  them in step.
- A push answered with 404 or 410 deletes that subscription.
- Deployed like group-photo: paste into the dashboard as function `notify`, with JWT verification off.

### Photos are text in Postgres

- The browser crops journal photos square and shrinks them (`shrinkPhoto`: 800px JPEG data URL), then saves
  them in `journal_entries.photo`. There's no storage bucket.
- `get_state` omits photos. Each is fetched on demand (`get_journal_photo` / `get_group_photo`) when its tile
  scrolls into view (IntersectionObserver), and cached in memory for the session.
- Group photos are JPEG data URLs in `group_photos.photo`.

### Group photo pipeline

1. The page calls `callFunction("group-photo", { code, playerId, prize, prompt, entryIds, date })`.
2. The edge function calls `begin_group_photo` through the same public RPC interface with the publishable key
   (it never uses the service role). That function checks the code and token, enforces one pending photo at a
   time and 4 tries a day, inserts a `pending` row and returns the chosen plushies' names, species and photos.
3. The function replies **202** straight away, then finishes in `EdgeRuntime.waitUntil`:
   - it calls OpenAI `POST /v1/images/edits`, sending each plushie photo as an `image[]` field and a prompt that
     numbers them by name and species;
   - it then calls `finish_group_photo`, which **spends the token** and makes the photo the one shown, or
     `fail_group_photo` with a friendly error.
4. While a photo is pending, the page polls `get_state` every 5 seconds. A photo pending for more than 5 minutes
   counts as failed, and the client (`DEVELOPING_FOR`) and SQL both apply that rule.
5. Supabase's free plan stops functions after 150 seconds. That's why `QUALITY` is `"high"` and
   `TIME_LIMIT_MS` is 140s. The model, quality and art style are the constants at the top of `index.ts`.

## Working with Michael

- Michael is new to web development. Explain in plain language, and spell out any step only Michael can do:
  re-running `schema.sql`, re-pasting the edge function, a hard refresh after a deploy.
- Commit and push each finished change to `main`, because Michael checks every change on the live site.
- Code comments are plain English and explain *why*. Match that style, and keep the header comments in
  `passes.js`, `rules.js` and `index.ts` accurate when behaviour changes.
