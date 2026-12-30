-- Flexus Goals and Study Activity
-- Safe to run repeatedly in the Supabase SQL Editor.

create table if not exists public.goals (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  title text not null,
  type text not null check (type in ('score', 'habit', 'material', 'task')),
  target_value numeric not null check (target_value > 0),
  unit_label text,
  source_ref text,
  confirmed_value numeric not null default 0 check (confirmed_value >= 0),
  value_edited boolean not null default false,
  due_date date,
  completed_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.study_activity (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  kind text not null check (kind in ('graded', 'created', 'flashcards_reviewed')),
  ref_id text not null,
  count integer not null default 1 check (count > 0),
  day date not null,
  created_at timestamptz not null default now(),
);

create index if not exists goals_user_created_idx on public.goals (user_id, created_at desc);
create index if not exists goals_user_due_idx on public.goals (user_id, due_date);
create unique index if not exists study_activity_user_kind_ref_day_uidx on public.study_activity (user_id, kind, ref_id, day);\ncreate index if not exists study_activity_user_day_idx on public.study_activity (user_id, day desc);
create index if not exists study_activity_user_kind_day_idx on public.study_activity (user_id, kind, day desc);

alter table public.goals enable row level security;
alter table public.study_activity enable row level security;

revoke all on table public.goals, public.study_activity from anon, authenticated;
grant select, insert, update, delete on table public.goals, public.study_activity to authenticated;

drop policy if exists goals_select_own on public.goals;
create policy goals_select_own on public.goals for select to authenticated
using ((select auth.uid()) = user_id);
drop policy if exists goals_insert_own on public.goals;
create policy goals_insert_own on public.goals for insert to authenticated
with check ((select auth.uid()) = user_id);
drop policy if exists goals_update_own on public.goals;
create policy goals_update_own on public.goals for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);
drop policy if exists goals_delete_own on public.goals;
create policy goals_delete_own on public.goals for delete to authenticated
using ((select auth.uid()) = user_id);

drop policy if exists study_activity_select_own on public.study_activity;
create policy study_activity_select_own on public.study_activity for select to authenticated
using ((select auth.uid()) = user_id);
drop policy if exists study_activity_insert_own on public.study_activity;
create policy study_activity_insert_own on public.study_activity for insert to authenticated
with check ((select auth.uid()) = user_id);
drop policy if exists study_activity_update_own on public.study_activity;
create policy study_activity_update_own on public.study_activity for update to authenticated
using ((select auth.uid()) = user_id)
with check ((select auth.uid()) = user_id);
drop policy if exists study_activity_delete_own on public.study_activity;
create policy study_activity_delete_own on public.study_activity for delete to authenticated
using ((select auth.uid()) = user_id);
