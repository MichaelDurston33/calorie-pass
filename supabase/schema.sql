-- calorie-pass database setup.
-- Paste this whole file into Supabase > SQL Editor and click Run.
-- Safe to re-run, and re-run it whenever this file changes: it won't delete
-- logs, duplicate players, or overwrite your access code.

-- ---------- Tables ----------

create table if not exists players (
  id serial primary key,
  name text not null unique
);

create table if not exists calorie_logs (
  id bigserial primary key,
  player_id int not null references players(id) on delete cascade,
  log_date date not null,
  calories int not null check (calories between 0 and 20000),
  created_at timestamptz not null default now(),
  unique (player_id, log_date) -- one log per player per day
);

-- Optional, added later: steps walked that day.
alter table calorie_logs add column if not exists steps int check (steps between 0 and 200000);
-- Optional, added 29 Dec 2026: grams of protein eaten that day. Michael's
-- calorie pass needs enough of it for a day to count (see passes.js).
alter table calorie_logs add column if not exists protein int check (protein between 0 and 2000);

create table if not exists settings (
  key text primary key,
  value text not null
);

-- Bee Jim Hardcore Mode: who has opted in so far, and when it has been on.
create table if not exists hardcore_optins (
  player_id int primary key references players(id) on delete cascade,
  created_at timestamptz not null default now()
);

create table if not exists hardcore_periods (
  id serial primary key,
  start_date date not null,
  end_date date not null
);

-- Timed study sessions, e.g. the e-reader's 25-minute reading timer or an HSK
-- pomodoro. They move study passes on (see `study` in passes.js). It's called
-- reading_sessions because the e-reader came first.
create table if not exists reading_sessions (
  id bigserial primary key,
  player_id int not null references players(id) on delete cascade,
  session_date date not null,
  minutes int not null check (minutes between 1 and 600),
  created_at timestamptz not null default now()
);

-- Added later: which tool sent the session (STUDY_TOOLS in passes.js). Every
-- session from before then came from the e-reader.
alter table reading_sessions add column if not exists source text not null default 'ereader'
  check (length(source) between 1 and 20);

-- Prize tokens that have been used, e.g. Abbie's Plushie token. Tokens are
-- earned on the pass (the page works them out, see passes.js); this records
-- each one spent, so tokens left = earned - spent.
create table if not exists token_spends (
  id bigserial primary key,
  player_id int not null references players(id) on delete cascade,
  prize text not null check (length(prize) between 1 and 40), -- the prize's name in passes.js
  spent_on date not null,
  created_at timestamptz not null default now()
);

-- Added later: how many tokens one spend used. A pricier plushie can take
-- several (a prize's `value` in passes.js), so tokens left = earned - the sum
-- of these. Everything spent before this column existed used one.
alter table token_spends add column if not exists tokens int not null default 1 check (tokens between 1 and 50);

-- The Plushie Journal: one polaroid per plushie. The photo is a small JPEG
-- (resized in the browser to 800x800, roughly 100 KB) kept as text so it goes
-- through the same code-checked functions as everything else. `style` holds the
-- ids of the frame, backdrop, tape and font chosen (see journal-palette.js).
create table if not exists journal_entries (
  id bigserial primary key,
  player_id int not null references players(id) on delete cascade,
  spend_id bigint references token_spends(id) on delete set null, -- the token it was bought with
  name text not null check (length(name) between 1 and 40),
  entry_date date not null,
  photo text not null check (length(photo) <= 1500000 and photo ~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$'),
  style jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);

-- Added later: what animal each plushie is, for the group photo (a photo
-- doesn't always make that clear).
alter table journal_entries add column if not exists species text check (length(species) <= 40);

-- Group photos: a picture of the journal's plushies together, drawn by
-- OpenAI's image model from their photos (see supabase/functions/group-photo).
-- It's 'pending' while being drawn, then 'done' with the photo, or 'failed'.
-- The token is only used once it's done. The one shown at the top of the
-- journal is the done one with the latest shown_at.
create table if not exists group_photos (
  id bigserial primary key,
  player_id int not null references players(id) on delete cascade,
  prize text not null check (length(prize) between 1 and 40), -- the token it uses, from passes.js
  spend_id bigint references token_spends(id) on delete set null,
  prompt text not null check (length(prompt) between 1 and 200), -- what they're doing
  status text not null default 'pending' check (status in ('pending', 'done', 'failed')),
  error text check (length(error) <= 300),
  photo text check (photo is null or (length(photo) <= 6000000 and photo ~ '^data:image/jpeg;base64,[A-Za-z0-9+/=]+$')),
  caption text not null default '' check (length(caption) <= 40),
  photo_date date not null default current_date,
  style jsonb not null default '{}'::jsonb,
  shown_at timestamptz,
  created_at timestamptz not null default now()
);

-- Workouts: each day someone did a workout pass's exercise (Abbie's weight
-- lifting, see `workout` in passes.js), with how many reps they did as proof.
-- One row per person per day: logging the day again replaces its reps.
create table if not exists workouts (
  id bigserial primary key,
  player_id int not null references players(id) on delete cascade,
  workout_date date not null,
  reps int not null check (reps between 1 and 10000),
  created_at timestamptz not null default now(),
  unique (player_id, workout_date)
);

-- Check-ins: each day someone ticked off a check-in pass (Abbie's tablets,
-- see `checkin` in passes.js). `kind` keeps different check-ins apart.
create table if not exists checkins (
  id bigserial primary key,
  player_id int not null references players(id) on delete cascade,
  kind text not null check (length(kind) between 1 and 30),
  checkin_date date not null,
  created_at timestamptz not null default now(),
  unique (player_id, kind, checkin_date)
);

-- Phones and computers that turned notifications on ("Turn on notifications"
-- on the page). Each is a Web Push subscription: where to send (endpoint) and
-- the keys to encrypt for it. The notify Edge Function sends to these.
create table if not exists push_subscriptions (
  id bigserial primary key,
  player_id int not null references players(id) on delete cascade,
  endpoint text not null unique check (length(endpoint) between 10 and 1000),
  p256dh text not null check (length(p256dh) between 10 and 200),
  auth text not null check (length(auth) between 10 and 100),
  created_at timestamptz not null default now()
);

-- ---------- Lock everything down ----------
-- RLS on with no policies = the website can't touch these tables directly.
-- All access goes through the functions below, which check the access code.

alter table players enable row level security;
alter table calorie_logs enable row level security;
alter table settings enable row level security;
alter table hardcore_optins enable row level security;
alter table hardcore_periods enable row level security;
alter table reading_sessions enable row level security;
alter table token_spends enable row level security;
alter table journal_entries enable row level security;
alter table group_photos enable row level security;
alter table workouts enable row level security;
alter table push_subscriptions enable row level security;
alter table checkins enable row level security;

-- ---------- Notifications: the database's side ----------
-- pg_net lets the database call the notify Edge Function, and pg_cron runs
-- the evening reminders. Both are Supabase extensions; if they can't be
-- turned on here, the rest of this file still runs (turn them on under
-- Database > Extensions instead) and notifications just don't get sent.
do $$
begin
  create extension if not exists pg_net;
  create extension if not exists pg_cron;
exception when others then
  raise notice 'Notifications: couldn''t turn on pg_net/pg_cron here (%). Turn them on under Database > Extensions.', sqlerrm;
end;
$$;

-- ---------- Functions ----------

-- Asks the notify Edge Function to send a notification (see
-- supabase/functions/notify). It goes after this transaction commits, so the
-- function sees what just changed. Never lets a notification break whatever
-- sent it. Only the database's own functions can call this.
create or replace function send_notification(p_kind text, p_player_id int)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  perform net.http_post(
    url := 'https://trgjhvsfeoidurgmrhai.supabase.co/functions/v1/notify',
    body := jsonb_build_object('code', (select value from settings where key = 'access_code'),
                               'kind', p_kind, 'playerId', p_player_id),
    headers := jsonb_build_object('Content-Type', 'application/json',
                                  'apikey', 'sb_publishable_7tQM6QXV7vu01lBVQnnD2Q_tSMJKecT')
  );
exception when others then
  raise notice 'Notification not sent: %', sqlerrm;
end;
$$;

create or replace function check_code(p_code text)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  if not exists (select 1 from settings where key = 'access_code' and value = p_code) then
    raise exception 'Invalid code' using errcode = '28000';
  end if;
end;
$$;

-- Replaced by get_state(text) below.
drop function if exists get_state(text, date);

-- Everything the page needs: every log (the page works out streaks from
-- them, see rules.js) and the Hardcore Mode state.
create or replace function get_state(p_code text)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);
  return json_build_object(
    'players', (
      select coalesce(json_agg(json_build_object(
        'id', p.id,
        'name', p.name,
        'logs', (
          select coalesce(json_agg(json_build_object('date', l.log_date, 'calories', l.calories, 'steps', l.steps, 'protein', l.protein)
                                   order by l.log_date), '[]'::json)
          from calorie_logs l
          where l.player_id = p.id
        ),
        -- Every study session, so the page can count pomodoros for the
        -- pomodoro bank (see passes.js).
        'reading', (
          select coalesce(json_agg(json_build_object('date', r.session_date, 'source', r.source, 'minutes', r.minutes)
                                   order by r.session_date, r.source, r.id), '[]'::json)
          from reading_sessions r
          where r.player_id = p.id
        ),
        -- Workout days and their reps, for workout passes (see passes.js).
        'workouts', (
          select coalesce(json_agg(json_build_object('date', w.workout_date, 'reps', w.reps)
                                   order by w.workout_date), '[]'::json)
          from workouts w
          where w.player_id = p.id
        ),
        -- Days ticked off on check-in passes (see passes.js).
        'checkins', (
          select coalesce(json_agg(json_build_object('date', c.checkin_date, 'kind', c.kind)
                                   order by c.checkin_date, c.kind), '[]'::json)
          from checkins c
          where c.player_id = p.id
        ),
        'spends', (
          select coalesce(json_agg(json_build_object('id', s.id, 'prize', s.prize, 'date', s.spent_on, 'tokens', s.tokens)
                                   order by s.spent_on, s.id), '[]'::json)
          from token_spends s
          where s.player_id = p.id
        ),
        -- Journal entries without their photos, which are fetched one at a
        -- time by get_journal_photo so this stays small.
        'journal', (
          select coalesce(json_agg(json_build_object('id', j.id, 'name', j.name, 'species', j.species,
                                                     'date', j.entry_date, 'style', j.style, 'spendId', j.spend_id)
                                   order by j.entry_date, j.id), '[]'::json)
          from journal_entries j
          where j.player_id = p.id
        ),
        -- Group photos without their pictures (get_group_photo fetches those).
        -- Failed attempts are only kept for a day, so the page can say what went wrong.
        'groupPhotos', (
          select coalesce(json_agg(json_build_object('id', g.id, 'status', g.status, 'error', g.error,
                                                     'prompt', g.prompt, 'caption', g.caption,
                                                     'date', g.photo_date, 'style', g.style,
                                                     'spendId', g.spend_id, 'shownAt', g.shown_at,
                                                     'createdAt', g.created_at)
                                   order by g.created_at, g.id), '[]'::json)
          from group_photos g
          where g.player_id = p.id
            and (g.status <> 'failed' or g.created_at > now() - interval '1 day')
        )
      ) order by p.id), '[]'::json)
      from players p
    ),
    'hardcore', json_build_object(
      'periods', (
        select coalesce(json_agg(json_build_object('start', h.start_date, 'end', h.end_date)
                                 order by h.start_date), '[]'::json)
        from hardcore_periods h
      ),
      'optins', (
        select coalesce(json_agg(o.player_id order by o.player_id), '[]'::json)
        from hardcore_optins o
      )
    )
  );
end;
$$;

-- Replaced by submit_log with p_steps below.
drop function if exists submit_log(text, int, int, date);

-- Log (or correct) a day's calories, and optionally steps. Re-submitting the
-- same day updates it rather than adding progress twice; leaving steps blank
-- keeps any steps already logged that day.
-- p_protein was added on 29 Dec 2026, which makes this a new function, so the
-- old five-argument one goes first. Callers that leave p_steps or p_protein
-- out (the nightly Yazio sync before then, the page with a box left blank)
-- keep what's already logged for that day.
drop function if exists submit_log(text, int, int, date, int);
create or replace function submit_log(p_code text, p_player_id int, p_calories int, p_date date, p_steps int default null, p_protein int default null)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);

  -- Allow +/- 1 day of server time to cover timezones, but no backfilling.
  if p_date not between current_date - 1 and current_date + 1 then
    raise exception 'Date out of range';
  end if;

  insert into calorie_logs (player_id, log_date, calories, steps, protein)
  values (p_player_id, p_date, p_calories, p_steps, p_protein)
  on conflict (player_id, log_date) do update
    set calories = excluded.calories,
        steps = coalesce(excluded.steps, calorie_logs.steps),
        protein = coalesce(excluded.protein, calorie_logs.protein);

  return get_state(p_code);
end;
$$;

-- Called by the e-reader when its reading timer finishes. p_date is the
-- e-reader's own local date. Returns how many minutes that day's longest
-- e-reader session was, so the e-reader can show it was saved.
create or replace function submit_reading(p_code text, p_player_id int, p_date date, p_minutes int default 25)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);

  if p_date not between current_date - 1 and current_date + 1 then
    raise exception 'Date out of range';
  end if;
  if not exists (select 1 from players where id = p_player_id) then
    raise exception 'Unknown player';
  end if;

  -- Extra pomodoros go in the pomodoro bank, so a resent session mustn't count
  -- twice. A tool retrying after an unclear failure sends the same session
  -- again within minutes, but two real pomodoros finish at least 25 minutes
  -- apart, so the same length again within 20 minutes is treated as a resend.
  if not exists (select 1 from reading_sessions
                 where player_id = p_player_id and source = 'ereader' and minutes = p_minutes
                   and created_at > now() - interval '20 minutes') then
    insert into reading_sessions (player_id, session_date, minutes, source)
    values (p_player_id, p_date, p_minutes, 'ereader');
  end if;

  return json_build_object(
    'date', p_date,
    'minutes', (select max(minutes) from reading_sessions
                where player_id = p_player_id and session_date = p_date and source = 'ereader')
  );
end;
$$;

-- Called by any other study tool when its timer finishes, e.g. the HSK app's
-- pomodoro, Anki ('anki') or the shadowing app ('shadowing'). p_source is the
-- tool's name, one of the list below (the names in STUDY_TOOLS in passes.js).
-- A misspelt name is turned away, so a tool can't quietly send sessions that
-- never count. p_date is the tool's own local date. Returns that day's longest
-- session from that tool, so it can show it was saved.
create or replace function submit_study(p_code text, p_player_id int, p_source text, p_date date, p_minutes int default 25)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_source text := lower(trim(p_source));
begin
  perform check_code(p_code);

  if v_source is null or v_source not in ('ereader', 'hsk', 'anki', 'shadowing') then
    raise exception 'Unknown study tool: %', coalesce(p_source, '(none given)');
  end if;
  if p_date not between current_date - 1 and current_date + 1 then
    raise exception 'Date out of range';
  end if;
  if not exists (select 1 from players where id = p_player_id) then
    raise exception 'Unknown player';
  end if;

  -- A resend isn't a new pomodoro (see submit_reading). Two real sessions of
  -- p_minutes finish at least p_minutes apart, so the window is a minute
  -- shorter than the session, up to 20 minutes: 20 for a 25-minute pomodoro,
  -- 5 for a 6-minute shadowing session, so two of those in a row both count.
  if not exists (select 1 from reading_sessions
                 where player_id = p_player_id and source = v_source and minutes = p_minutes
                   and created_at > now() - make_interval(mins => greatest(1, least(20, p_minutes - 1)))) then
    insert into reading_sessions (player_id, session_date, minutes, source)
    values (p_player_id, p_date, p_minutes, v_source);
  end if;

  return json_build_object(
    'date', p_date,
    'source', v_source,
    'minutes', (select max(minutes) from reading_sessions
                where player_id = p_player_id and session_date = p_date and source = v_source)
  );
end;
$$;

-- Log (or correct) a day's workout on a workout pass: how many reps were done.
-- Logging the same day again replaces its reps. As with calories, only today
-- or yesterday can be logged, so a forgotten day can be added the next morning.
create or replace function submit_workout(p_code text, p_player_id int, p_date date, p_reps int)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);

  if p_date not between current_date - 1 and current_date + 1 then
    raise exception 'Date out of range';
  end if;
  if not exists (select 1 from players where id = p_player_id) then
    raise exception 'Unknown player';
  end if;
  if p_reps is null or p_reps not between 1 and 10000 then
    raise exception 'Reps must be between 1 and 10,000';
  end if;

  insert into workouts (player_id, workout_date, reps)
  values (p_player_id, p_date, p_reps)
  on conflict (player_id, workout_date) do update set reps = excluded.reps;

  return get_state(p_code);
end;
$$;

-- Tick off (or, with p_done false, untick) a day on a check-in pass, e.g.
-- Abbie's tablets. Like calories, only today or yesterday.
create or replace function submit_checkin(p_code text, p_player_id int, p_kind text, p_date date, p_done boolean default true)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);

  if p_date not between current_date - 1 and current_date + 1 then
    raise exception 'Date out of range';
  end if;
  if not exists (select 1 from players where id = p_player_id) then
    raise exception 'Unknown player';
  end if;

  if p_done then
    insert into checkins (player_id, kind, checkin_date) values (p_player_id, p_kind, p_date)
    on conflict (player_id, kind, checkin_date) do nothing;
  else
    delete from checkins where player_id = p_player_id and kind = p_kind and checkin_date = p_date;
  end if;

  return get_state(p_code);
end;
$$;

-- Opt in to (or back out of) Bee Jim Hardcore Mode. Once everyone is in, it
-- starts straight away and lasts 7 days, today included. It can't be stopped early.
create or replace function set_hardcore_optin(p_code text, p_player_id int, p_opt_in boolean, p_today date)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);

  if p_today not between current_date - 1 and current_date + 1 then
    raise exception 'Date out of range';
  end if;

  -- One change at a time, so two people opting in at once can't miss each other.
  lock table hardcore_optins in exclusive mode;

  if exists (select 1 from hardcore_periods where p_today between start_date and end_date) then
    raise exception 'Hardcore mode is already on';
  end if;

  if p_opt_in then
    insert into hardcore_optins (player_id) values (p_player_id)
    on conflict (player_id) do nothing;
  else
    delete from hardcore_optins where player_id = p_player_id;
  end if;

  if (select count(*) from hardcore_optins) = (select count(*) from players) then
    insert into hardcore_periods (start_date, end_date) values (p_today, p_today + 6);
    delete from hardcore_optins where true; -- "where true": some setups refuse a bare DELETE
  end if;

  -- Tell the others: "wants to start Hardcore Mode!", or that it's started.
  if p_opt_in then
    perform send_notification('hardcore', p_player_id);
  end if;

  return get_state(p_code);
end;
$$;

-- Use one of a player's prize tokens (e.g. 'Plushie'). The page only offers
-- this when there's a token left to spend.
create or replace function spend_token(p_code text, p_player_id int, p_prize text, p_date date)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);

  if p_date not between current_date - 1 and current_date + 1 then
    raise exception 'Date out of range';
  end if;

  insert into token_spends (player_id, prize, spent_on) values (p_player_id, p_prize, p_date);

  return get_state(p_code);
end;
$$;

-- Undo a token spent by mistake. A journal entry bought with it stays, just
-- no longer linked to a token.
create or replace function unspend_token(p_code text, p_player_id int, p_spend_id bigint)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);
  delete from token_spends where id = p_spend_id and player_id = p_player_id;
  return get_state(p_code);
end;
$$;

-- Replaced by save_journal_entry with p_species, then p_tokens, below.
drop function if exists save_journal_entry(text, int, bigint, text, date, text, jsonb, bigint, text);
drop function if exists save_journal_entry(text, int, bigint, text, date, text, jsonb, bigint, text, text);

-- Add a journal entry (p_entry_id null) or change one. When changing, a null
-- photo keeps the existing one. For a new entry, p_new_token spends tokens of
-- that prize for it, or p_spend_id links tokens already spent. p_tokens is how
-- many tokens it took (a pricier plushie takes several): for new tokens it's
-- how many to spend (1 if left out); otherwise it changes the count on the
-- spend the entry is linked to. Left out, nothing about tokens changes.
create or replace function save_journal_entry(
  p_code text, p_player_id int, p_entry_id bigint, p_name text, p_date date,
  p_photo text, p_style jsonb, p_spend_id bigint default null, p_new_token text default null,
  p_species text default null, p_tokens int default null
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_spend_id bigint := p_spend_id;
begin
  perform check_code(p_code);

  if p_date > current_date + 1 then
    raise exception 'Date out of range';
  end if;
  if p_tokens is not null and p_tokens not between 1 and 50 then
    raise exception 'Between 1 and 50 tokens, please';
  end if;

  if p_entry_id is null then
    if p_photo is null then
      raise exception 'A photo is needed';
    end if;
    if p_new_token is not null then
      insert into token_spends (player_id, prize, spent_on, tokens)
      values (p_player_id, p_new_token, p_date, coalesce(p_tokens, 1))
      returning id into v_spend_id;
    elsif v_spend_id is not null and p_tokens is not null then
      update token_spends set tokens = p_tokens where id = v_spend_id and player_id = p_player_id;
    end if;
    insert into journal_entries (player_id, spend_id, name, species, entry_date, photo, style)
    values (p_player_id, v_spend_id, trim(p_name), nullif(trim(p_species), ''), p_date, p_photo,
            coalesce(p_style, '{}'::jsonb));
  else
    update journal_entries
    set name = trim(p_name),
        species = nullif(trim(p_species), ''),
        entry_date = p_date,
        photo = coalesce(p_photo, photo),
        style = coalesce(p_style, style)
    where id = p_entry_id and player_id = p_player_id;
    if p_tokens is not null then
      update token_spends set tokens = p_tokens
      where player_id = p_player_id
        and id = (select spend_id from journal_entries where id = p_entry_id and player_id = p_player_id);
    end if;
  end if;

  return get_state(p_code);
end;
$$;

-- Remove a journal entry. The token it was bought with stays spent.
create or replace function delete_journal_entry(p_code text, p_player_id int, p_entry_id bigint)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);
  delete from journal_entries where id = p_entry_id and player_id = p_player_id;
  return get_state(p_code);
end;
$$;

-- One journal photo, as a data: URL the page can show directly.
create or replace function get_journal_photo(p_code text, p_entry_id bigint)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);
  return (select photo from journal_entries where id = p_entry_id);
end;
$$;

-- ---------- Group photos ----------
-- The group-photo Edge Function calls begin_group_photo, then finish_ or
-- fail_group_photo when OpenAI is done. The page calls the rest.

-- Starts a group photo of the chosen journal entries: records it as pending and
-- returns its id with the plushies' names, species and photos to draw from.
create or replace function begin_group_photo(
  p_code text, p_player_id int, p_prize text, p_prompt text, p_entry_ids bigint[], p_date date
)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id bigint;
begin
  perform check_code(p_code);

  if p_date not between current_date - 1 and current_date + 1 then
    raise exception 'Date out of range';
  end if;
  if length(trim(coalesce(p_prompt, ''))) = 0 then
    raise exception 'Say what they''re doing first';
  end if;
  if coalesce(array_length(p_entry_ids, 1), 0) = 0 then
    raise exception 'Pick at least one plushie';
  end if;

  -- One at a time, so two taps can't start two.
  lock table group_photos in exclusive mode;

  -- Anything still pending after 5 minutes has stalled.
  update group_photos set status = 'failed', error = 'It took too long'
  where player_id = p_player_id and status = 'pending' and created_at < now() - interval '5 minutes';

  if exists (select 1 from group_photos where player_id = p_player_id and status = 'pending') then
    raise exception 'A group photo is already developing';
  end if;

  -- A cap on attempts, so nothing can run up the OpenAI bill.
  if (select count(*) from group_photos
      where player_id = p_player_id and created_at > now() - interval '1 day') >= 4 then
    raise exception 'That''s enough group photos for one day. Try again tomorrow!';
  end if;

  -- The caption starts as what they're doing, cut at a whole word if it's long.
  insert into group_photos (player_id, prize, prompt, caption, photo_date)
  values (
    p_player_id, p_prize, left(trim(p_prompt), 200),
    case when length(trim(p_prompt)) <= 40 then trim(p_prompt)
         else regexp_replace(left(trim(p_prompt), 39), '\s+\S*$', '') || '…' end,
    p_date
  )
  returning id into v_id;

  return json_build_object(
    'id', v_id,
    'plushies', (
      select coalesce(json_agg(json_build_object('name', j.name, 'species', j.species, 'photo', j.photo)
                               order by j.entry_date, j.id), '[]'::json)
      from journal_entries j
      where j.player_id = p_player_id and j.id = any(p_entry_ids)
    )
  );
end;
$$;

-- The picture came back: save it, use the token, and show it at the top of the journal.
create or replace function finish_group_photo(p_code text, p_id bigint, p_photo text)
returns json
language plpgsql
security definer
set search_path = public
as $$
declare
  v_photo group_photos;
  v_spend_id bigint;
begin
  perform check_code(p_code);

  select * into v_photo from group_photos where id = p_id and status = 'pending' for update;
  if v_photo.id is null then
    raise exception 'No group photo is developing';
  end if;

  insert into token_spends (player_id, prize, spent_on)
  values (v_photo.player_id, v_photo.prize, v_photo.photo_date)
  returning id into v_spend_id;

  update group_photos
  set status = 'done', photo = p_photo, spend_id = v_spend_id, shown_at = now(), error = null
  where id = p_id;

  perform send_notification('group-photo', v_photo.player_id); -- "Your group photo is ready!"

  return json_build_object('id', p_id);
end;
$$;

-- It didn't work. The token isn't used.
create or replace function fail_group_photo(p_code text, p_id bigint, p_error text)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);
  update group_photos set status = 'failed', error = left(coalesce(p_error, 'Something went wrong'), 300)
  where id = p_id and status = 'pending';
  return json_build_object('id', p_id);
end;
$$;

-- Change a group photo's caption, date and look.
create or replace function save_group_photo(
  p_code text, p_player_id int, p_id bigint, p_caption text, p_date date, p_style jsonb
)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);
  update group_photos
  set caption = left(trim(coalesce(p_caption, '')), 40),
      photo_date = coalesce(p_date, photo_date),
      style = coalesce(p_style, style)
  where id = p_id and player_id = p_player_id;
  return get_state(p_code);
end;
$$;

-- Put an older group photo back at the top of the journal.
create or replace function show_group_photo(p_code text, p_player_id int, p_id bigint)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);
  update group_photos set shown_at = now() where id = p_id and player_id = p_player_id and status = 'done';
  return get_state(p_code);
end;
$$;

-- Remove a group photo. The token it used stays used.
create or replace function delete_group_photo(p_code text, p_player_id int, p_id bigint)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);
  delete from group_photos where id = p_id and player_id = p_player_id;
  return get_state(p_code);
end;
$$;

-- One group photo's picture, as a data: URL.
create or replace function get_group_photo(p_code text, p_id bigint)
returns text
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);
  return (select photo from group_photos where id = p_id);
end;
$$;

-- ---------- Notifications ----------

-- Remembers a device that turned notifications on, for whoever is using it.
-- Saving the same device again (it's re-saved each time the page opens)
-- updates it, e.g. after "Not you?".
create or replace function save_push_subscription(p_code text, p_player_id int, p_endpoint text, p_p256dh text, p_auth text)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);
  if not exists (select 1 from players where id = p_player_id) then
    raise exception 'Unknown player';
  end if;
  if p_endpoint is null or p_endpoint !~ '^https://' then
    raise exception 'Not a push address';
  end if;
  insert into push_subscriptions (player_id, endpoint, p256dh, auth)
  values (p_player_id, p_endpoint, p_p256dh, p_auth)
  on conflict (endpoint) do update set player_id = excluded.player_id, p256dh = excluded.p256dh, auth = excluded.auth;
  return json_build_object('ok', true);
end;
$$;

-- Forgets a device: notifications turned off on it, or (from the notify
-- function) the push service says it's gone.
create or replace function delete_push_subscription(p_code text, p_endpoint text)
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);
  delete from push_subscriptions where endpoint = p_endpoint;
  return json_build_object('ok', true);
end;
$$;

-- The devices to send to, for the notify function: [{ playerId, endpoint, p256dh, auth }].
create or replace function get_push_subscriptions(p_code text, p_player_ids int[])
returns json
language plpgsql
security definer
set search_path = public
as $$
begin
  perform check_code(p_code);
  return (
    select coalesce(json_agg(json_build_object('playerId', s.player_id, 'endpoint', s.endpoint,
                                               'p256dh', s.p256dh, 'auth', s.auth) order by s.id), '[]'::json)
    from push_subscriptions s
    where s.player_id = any(p_player_ids)
  );
end;
$$;

-- Only these functions are callable from the website.
revoke execute on function check_code(text) from public, anon, authenticated;
grant execute on function get_state(text) to anon;
grant execute on function submit_log(text, int, int, date, int, int) to anon;
grant execute on function set_hardcore_optin(text, int, boolean, date) to anon;
grant execute on function submit_reading(text, int, date, int) to anon;
grant execute on function submit_study(text, int, text, date, int) to anon;
grant execute on function submit_workout(text, int, date, int) to anon;
grant execute on function submit_checkin(text, int, text, date, boolean) to anon;
grant execute on function spend_token(text, int, text, date) to anon;
grant execute on function unspend_token(text, int, bigint) to anon;
grant execute on function save_journal_entry(text, int, bigint, text, date, text, jsonb, bigint, text, text, int) to anon;
grant execute on function delete_journal_entry(text, int, bigint) to anon;
grant execute on function get_journal_photo(text, bigint) to anon;
grant execute on function begin_group_photo(text, int, text, text, bigint[], date) to anon;
grant execute on function finish_group_photo(text, bigint, text) to anon;
grant execute on function fail_group_photo(text, bigint, text) to anon;
grant execute on function save_group_photo(text, int, bigint, text, date, jsonb) to anon;
grant execute on function show_group_photo(text, int, bigint) to anon;
grant execute on function delete_group_photo(text, int, bigint) to anon;
grant execute on function get_group_photo(text, bigint) to anon;
grant execute on function save_push_subscription(text, int, text, text, text) to anon;
grant execute on function delete_push_subscription(text, text) to anon;
grant execute on function get_push_subscriptions(text, int[]) to anon;
revoke execute on function send_notification(text, int) from public, anon, authenticated;

-- The evening reminders: at 20:00 and 21:00 UTC every day, so one of them is
-- 21:00 UK time whether or not it's summer time (the notify function only acts
-- at 21:00 UK). Re-running this file just updates the schedule.
do $$
begin
  perform cron.schedule('calorie-pass-evening', '0 20,21 * * *', $cron$ select send_notification('evening', null) $cron$);
exception when others then
  raise notice 'Notifications: couldn''t schedule the evening reminders (%). Is pg_cron turned on?', sqlerrm;
end;
$$;

-- ---------- Seed data ----------
-- Names must match the keys in passes.js.

insert into players (name) values ('Michael'), ('Abbie')
on conflict (name) do nothing;

insert into settings (key, value) values ('access_code', 'CHANGE-ME')
on conflict (key) do nothing;

-- Mochi, Abbie's first plushie, is a goat (the photo doesn't make that obvious).
-- Only fills it in if it's blank, so it never undoes a change made in the app.
update journal_entries set species = 'goat' where name = 'Mochi' and species is null;

-- Michael read on 20 Nov 2026 but forgot to start the e-reader's timer, so its
-- 25-minute session is added by hand. Only added if that day has no e-reader
-- session of 25 minutes or more, so re-running this never adds a second.
insert into reading_sessions (player_id, session_date, minutes, source)
select p.id, date '2026-11-20', 25, 'ereader'
from players p
where p.name = 'Michael'
  and not exists (select 1 from reading_sessions r
                  where r.player_id = p.id and r.session_date = date '2026-11-20'
                    and r.source = 'ereader' and r.minutes >= 25);

-- Michael's HSK pomodoro on 22 Nov 2026 wasn't recorded, which reset his
-- Chinese streak, so its 25-minute session is added by hand. With 20 Nov above,
-- the streak runs unbroken from 11 Nov. Only added if that day has no HSK
-- session of 25 minutes or more, so re-running this never adds a second.
insert into reading_sessions (player_id, session_date, minutes, source)
select p.id, date '2026-11-22', 25, 'hsk'
from players p
where p.name = 'Michael'
  and not exists (select 1 from reading_sessions r
                  where r.player_id = p.id and r.session_date = date '2026-11-22'
                    and r.source = 'hsk' and r.minutes >= 25);

-- To set your real shared code, run:
--   update settings set value = 'your-secret-code' where key = 'access_code';
