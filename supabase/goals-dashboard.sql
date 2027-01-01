-- Flexus Goals + Study Activity
-- Safe to run repeatedly. Existing rows and columns are preserved.

create table if not exists public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  type text not null,
  target_value numeric not null,
  due_date date,
  status text not null default 'active',
  link jsonb,
  confirmed_value numeric,
  value_edited boolean not null default false,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.goals add column if not exists id uuid default gen_random_uuid();
alter table public.goals add column if not exists user_id uuid;
alter table public.goals add column if not exists title text;
alter table public.goals add column if not exists type text;
alter table public.goals add column if not exists target_value numeric;
alter table public.goals add column if not exists due_date date;
alter table public.goals add column if not exists status text default 'active';
alter table public.goals add column if not exists link jsonb;
alter table public.goals add column if not exists confirmed_value numeric;
alter table public.goals add column if not exists value_edited boolean default false;
alter table public.goals add column if not exists completed_at timestamptz;
alter table public.goals add column if not exists created_at timestamptz default now();

-- Migrate legacy material links without deleting their source columns.
do $$
begin
  if exists (
    select 1 from information_schema.columns
    where table_schema='public' and table_name='goals' and column_name='source_ref'
  ) then
    execute $migrate$
      update public.goals
      set link = jsonb_build_object('kind', case when type = 'material' then 'set' else 'file' end,
                                    'match_key', source_ref)
      where link is null and source_ref is not null
    $migrate$;
  end if;
end $$;

update public.goals set type = 'set' where type = 'material';
update public.goals set status = 'done' where status is null and completed_at is not null;
update public.goals set status = 'active' where status is null;
update public.goals set value_edited = false where value_edited is null;

alter table public.goals alter column status set default 'active';
alter table public.goals alter column status set not null;
alter table public.goals alter column value_edited set default false;
alter table public.goals alter column value_edited set not null;
alter table public.goals alter column created_at set default now();

-- Replace only the legacy type check so the new 'set' type can be stored.
-- No existing goal rows or columns are removed.
alter table public.goals drop constraint if exists goals_type_check;

do $$ begin
  if not exists (select 1 from pg_constraint where conrelid='public.goals'::regclass and conname='goals_type_check_v2') then
    alter table public.goals add constraint goals_type_check_v2 check (type in ('habit','score','set','task')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.goals'::regclass and conname='goals_status_check_v2') then
    alter table public.goals add constraint goals_status_check_v2 check (status in ('active','paused','done','archived')) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.goals'::regclass and conname='goals_target_positive_v2') then
    alter table public.goals add constraint goals_target_positive_v2 check (target_value > 0) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.goals'::regclass and conname='goals_habit_target_v2') then
    alter table public.goals add constraint goals_habit_target_v2 check (type <> 'habit' or (due_date is null and target_value between 1 and 7)) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.goals'::regclass and conname='goals_score_target_v2') then
    alter table public.goals add constraint goals_score_target_v2 check (type <> 'score' or target_value between 1 and 100) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.goals'::regclass and conname='goals_task_due_v2') then
    alter table public.goals add constraint goals_task_due_v2 check (type <> 'task' or due_date is not null) not valid;
  end if;
  if not exists (select 1 from pg_constraint where conrelid='public.goals'::regclass and conname='goals_set_link_v2') then
    alter table public.goals add constraint goals_set_link_v2 check (type <> 'set' or link is not null) not valid;
  end if;
end $$;

create table if not exists public.study_activity (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('graded','created','flashcards_reviewed')),
  ref_id text not null,
  count integer not null default 1,
  day date not null,
  created_at timestamptz not null default now()
);
alter table public.study_activity add column if not exists id uuid default gen_random_uuid();
alter table public.study_activity add column if not exists user_id uuid;
alter table public.study_activity add column if not exists kind text;
alter table public.study_activity add column if not exists ref_id text;
alter table public.study_activity add column if not exists count integer default 1;
alter table public.study_activity add column if not exists day date;
alter table public.study_activity add column if not exists created_at timestamptz default now();

do $$ begin
  if not exists (select 1 from pg_constraint where conrelid='public.study_activity'::regclass and conname='study_activity_kind_check_v2') then
    alter table public.study_activity add constraint study_activity_kind_check_v2
      check (kind in ('graded','created','flashcards_reviewed')) not valid;
  end if;
end $$;

create index if not exists goals_user_created_idx on public.goals (user_id, created_at desc);
create index if not exists goals_user_due_idx on public.goals (user_id, due_date);
create unique index if not exists study_activity_user_kind_ref_day_uidx on public.study_activity (user_id, kind, ref_id, day);
create index if not exists study_activity_user_day_idx on public.study_activity (user_id, day desc);

alter table public.goals enable row level security;
alter table public.study_activity enable row level security;
revoke all on table public.goals, public.study_activity from anon, authenticated;
grant select, insert, update, delete on table public.goals, public.study_activity to authenticated;

drop policy if exists goals_select_own on public.goals;
create policy goals_select_own on public.goals for select to authenticated using (auth.uid() = user_id);
drop policy if exists goals_insert_own on public.goals;
create policy goals_insert_own on public.goals for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists goals_update_own on public.goals;
create policy goals_update_own on public.goals for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists goals_delete_own on public.goals;
create policy goals_delete_own on public.goals for delete to authenticated using (auth.uid() = user_id);

drop policy if exists study_activity_select_own on public.study_activity;
create policy study_activity_select_own on public.study_activity for select to authenticated using (auth.uid() = user_id);
drop policy if exists study_activity_insert_own on public.study_activity;
create policy study_activity_insert_own on public.study_activity for insert to authenticated with check (auth.uid() = user_id);
drop policy if exists study_activity_update_own on public.study_activity;
create policy study_activity_update_own on public.study_activity for update to authenticated using (auth.uid() = user_id) with check (auth.uid() = user_id);
drop policy if exists study_activity_delete_own on public.study_activity;
create policy study_activity_delete_own on public.study_activity for delete to authenticated using (auth.uid() = user_id);

-- Per-goal manual habit check-ins. Dates are supplied by the client in the user's local timezone.
create table if not exists public.goal_checkins (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  goal_id uuid not null references public.goals(id) on delete cascade,
  day date not null,
  created_at timestamptz not null default now(),
  constraint goal_checkins_goal_day_unique unique (goal_id, day)
);
create index if not exists goal_checkins_user_day_idx on public.goal_checkins (user_id, day desc);
create index if not exists goal_checkins_goal_day_idx on public.goal_checkins (goal_id, day);
alter table public.goal_checkins enable row level security;
revoke all on table public.goal_checkins from anon, authenticated;
grant select, insert, delete on table public.goal_checkins to authenticated;
drop policy if exists goal_checkins_select_own on public.goal_checkins;
create policy goal_checkins_select_own on public.goal_checkins for select to authenticated
using (auth.uid() = user_id and exists (select 1 from public.goals g where g.id = goal_id and g.user_id = auth.uid()));
drop policy if exists goal_checkins_insert_own on public.goal_checkins;
create policy goal_checkins_insert_own on public.goal_checkins for insert to authenticated
with check (auth.uid() = user_id and exists (select 1 from public.goals g where g.id = goal_id and g.user_id = auth.uid()));
drop policy if exists goal_checkins_delete_own on public.goal_checkins;
create policy goal_checkins_delete_own on public.goal_checkins for delete to authenticated
using (auth.uid() = user_id and exists (select 1 from public.goals g where g.id = goal_id and g.user_id = auth.uid()));
notify pgrst, 'reload schema';
