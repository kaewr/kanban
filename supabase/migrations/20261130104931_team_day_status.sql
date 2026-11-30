-- FR-33 / BR-61, BR-62 (30 Nov 2026): "ทีมวันนี้" — did each person record work on a day,
-- and which of their tasks have not moved for a while.
-- Additive: one new table, one trigger on tasks (writes only to the new table), one
-- read-only function. Existing tasks, history and leave rows are not touched.

-- ---------------------------------------------------------------------------
-- board_activity: one row per (board owner, person who changed it, Bangkok day).
-- Filled only by the trigger below. task_history keeps moves; this also keeps edits
-- (title, details, order...) and who made them, per day, which tasks.updated_at cannot.
-- Not part of backup/restore (a log, like notifications). Rows go with the profile.
-- ---------------------------------------------------------------------------
create table public.board_activity (
  owner_id uuid not null references public.profiles (id) on delete cascade,
  actor_id uuid not null references public.profiles (id) on delete cascade,
  day date not null,
  changes integer not null default 0 constraint board_activity_changes_check check (changes >= 0),
  first_at timestamptz not null default now(),
  last_at timestamptz not null default now(),
  primary key (owner_id, actor_id, day)
);

revoke all on public.board_activity from anon, authenticated;
grant all on public.board_activity to service_role;
grant select on public.board_activity to authenticated;
alter table public.board_activity enable row level security;

-- Read like tasks: own board, admins, the unit head (BR-60). No write policies.
create policy "board_activity_select"
  on public.board_activity for select to authenticated
  using (
    (owner_id = (select auth.uid()) and (select public.is_active_user()))
    or (select public.is_admin())
    or (select public.is_unit_head_of(owner_id))
  );

-- security definer: the caller has no write access to board_activity. It only records
-- that the caller (auth.uid()) changed a task of new.owner_id today; the change itself
-- already passed the tasks policies. Skipped without a signed-in user (service role,
-- scripts) and while admin_restore() runs.
create or replace function public.tasks_log_activity()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_actor uuid := auth.uid();
  v_now timestamptz := now();
begin
  if v_actor is null or coalesce(current_setting('app.restoring', true), '') = 'on' then
    return null;
  end if;
  if not exists (select 1 from public.profiles p where p.id = v_actor) then
    return null;
  end if;
  insert into public.board_activity as a (owner_id, actor_id, day, changes, first_at, last_at)
  values (new.owner_id, v_actor, (v_now at time zone 'Asia/Bangkok')::date, 1, v_now, v_now)
  on conflict (owner_id, actor_id, day)
  do update set changes = a.changes + 1, last_at = excluded.last_at;
  return null;
end;
$$;

revoke execute on function public.tasks_log_activity() from public, anon, authenticated;

create trigger tasks_log_activity
  after insert or update on public.tasks
  for each row execute function public.tasks_log_activity();

-- ---------------------------------------------------------------------------
-- team_day_status(p_date, p_unit_id): one entry per active non-admin person the caller
-- may see (RLS: a unit head sees the unit, an admin everyone; security invoker).
--
-- BR-61 "recorded" on a day = the person themselves created, moved or edited any of
--   their tasks that Bangkok day (board_activity, or task_history for days before the
--   activity log existed). Changes made by a head/admin on their board do not count.
--   Working day = Mon–Fri and not in holidays; a day of leave is neither recorded nor
--   missing. missing_streak = missing working days since the last recorded one (leave
--   days skipped). strip = the last 5 working days up to p_date. Days before the
--   account was created are left out.
-- BR-62 "stale" = in_progress for >= 3, review for >= 2 working days (the person's
--   leave days not counted) since the task last moved into that column.
-- ---------------------------------------------------------------------------
create or replace function public.team_day_status(p_date date, p_unit_id text default null)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  with
  people as (
    select p.id, p.username, p.display_name, p.unit_id, u.name as unit_name, p.year_type,
           (p.created_at at time zone 'Asia/Bangkok')::date as joined
    from public.profiles p
    left join public.units u on u.id = p.unit_id
    where p.is_active
      and p.role <> 'admin'
      and (p_unit_id is null or p.unit_id = p_unit_id)
  ),
  cal as (
    select g::date as day,
           extract(isodow from g) < 6
             and not exists (select 1 from public.holidays h where h.holiday_date = g::date) as workday
    from generate_series(p_date - 60, p_date, interval '1 day') g
  ),
  person_day as (
    select pe.id as person_id,
           c.day,
           (select l.leave_type from public.leaves l
             where l.owner_id = pe.id and not l.is_deleted and c.day between l.start_date and l.end_date
             limit 1) as leave_type,
           exists (
             select 1 from public.board_activity a
             where a.owner_id = pe.id and a.actor_id = pe.id and a.day = c.day
           ) or exists (
             select 1 from public.task_history h
             join public.tasks t on t.id = h.task_id
             where t.owner_id = pe.id and h.changed_by = pe.id
               and h.changed_at >= (c.day::timestamp at time zone 'Asia/Bangkok')
               and h.changed_at < ((c.day + 1)::timestamp at time zone 'Asia/Bangkok')
           ) as recorded
    from people pe
    cross join cal c
    -- Days before the account existed are not counted (the selected day always is).
    where (c.workday and c.day >= pe.joined) or c.day = p_date
  ),
  day_status as (
    select pd.person_id, pd.day, pd.leave_type,
           case
             when pd.recorded then 'done'
             when not (select c.workday from cal c where c.day = pd.day) then 'off'
             when pd.leave_type is not null then 'leave'
             else 'missing'
           end as status
    from person_day pd
  ),
  last_done as (
    select pe.id as person_id,
           (select max(ds.day) from day_status ds where ds.person_id = pe.id and ds.status = 'done') as day
    from people pe
  ),
  streak as (
    select ld.person_id,
           (select count(*) from day_status ds
             where ds.person_id = ld.person_id and ds.status = 'missing'
               and (ld.day is null or ds.day > ld.day)) as missing_streak
    from last_done ld
  ),
  moves as (
    select t.owner_id, h.from_status, h.to_status, h.changed_at
    from public.task_history h
    join public.tasks t on t.id = h.task_id
    where h.changed_by = t.owner_id
      and t.owner_id in (select id from people)
      and h.changed_at >= (p_date::timestamp at time zone 'Asia/Bangkok')
      and h.changed_at < ((p_date + 1)::timestamp at time zone 'Asia/Bangkok')
  ),
  counts as (
    select pe.id as person_id,
           (select count(*) from moves m where m.owner_id = pe.id and m.from_status is null) as created,
           (select count(*) from moves m where m.owner_id = pe.id and m.from_status is not null and m.to_status <> 'done') as moved,
           (select count(*) from moves m where m.owner_id = pe.id and m.to_status = 'done') as completed,
           coalesce((select a.changes from public.board_activity a
                      where a.owner_id = pe.id and a.actor_id = pe.id and a.day = p_date), 0) as edits,
           greatest(
             (select max(m.changed_at) from moves m where m.owner_id = pe.id),
             (select a.last_at from public.board_activity a
               where a.owner_id = pe.id and a.actor_id = pe.id and a.day = p_date)
           ) as last_at
    from people pe
  ),
  open_tasks as (
    select t.owner_id, t.id, t.title, t.status,
           (coalesce(
              (select max(h.changed_at) from public.task_history h where h.task_id = t.id and h.to_status = t.status),
              t.started_at,
              t.created_at
            ) at time zone 'Asia/Bangkok')::date as since
    from public.tasks t
    where not t.is_deleted
      and t.status in ('in_progress', 'review')
      and t.owner_id in (select id from people)
  ),
  stale as (
    select o.owner_id, o.id, o.title, o.status,
           (select count(*) from cal c
             where c.workday and c.day > o.since and c.day <= p_date
               and not exists (
                 select 1 from public.leaves l
                 where l.owner_id = o.owner_id and not l.is_deleted and c.day between l.start_date and l.end_date
               )) as idle_days
    from open_tasks o
  )
  select jsonb_build_object(
    'date', p_date,
    'workday', (select c.workday from cal c where c.day = p_date),
    'holiday', (select h.name from public.holidays h where h.holiday_date = p_date),
    'stale_days', jsonb_build_object('in_progress', 3, 'review', 2),
    'people', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', pe.id,
        'username', pe.username,
        'display_name', pe.display_name,
        'unit_id', pe.unit_id,
        'unit_name', pe.unit_name,
        'year_type', pe.year_type,
        'status', today.status,
        'leave_type', today.leave_type,
        'last_at', co.last_at,
        'created', co.created,
        'moved', co.moved,
        'completed', co.completed,
        'edits', co.edits,
        'missing_streak', st.missing_streak,
        'strip', coalesce((
          select jsonb_agg(jsonb_build_object('day', s.day, 'status', s.status) order by s.day)
          from (
            select ds.day, ds.status from day_status ds
            where ds.person_id = pe.id and (select c.workday from cal c where c.day = ds.day)
            order by ds.day desc
            limit 5
          ) s
        ), '[]'::jsonb),
        'stale', coalesce((
          select jsonb_agg(jsonb_build_object('id', s.id, 'title', s.title, 'status', s.status, 'idle_days', s.idle_days)
                           order by s.idle_days desc, s.title)
          from stale s
          where s.owner_id = pe.id
            and s.idle_days >= case s.status when 'in_progress' then 3 else 2 end
        ), '[]'::jsonb)
      ) order by pe.unit_name nulls last, pe.display_name)
      from people pe
      join day_status today on today.person_id = pe.id and today.day = p_date
      join counts co on co.person_id = pe.id
      join streak st on st.person_id = pe.id
    ), '[]'::jsonb)
  );
$$;

revoke all on function public.team_day_status(date, text) from public, anon;
grant execute on function public.team_day_status(date, text) to authenticated;

-- ---------------------------------------------------------------------------
-- Menu badge (BR-61): how many people the caller may see have not recorded anything on
-- p_date. Same rules as the status 'missing' of team_day_status() for that one day,
-- without the history window, so it is cheap enough to run on every page.
-- ---------------------------------------------------------------------------
create or replace function public.team_missing_count(p_date date)
returns integer
language sql
stable
security invoker
set search_path = ''
as $$
  select case
    when extract(isodow from p_date) >= 6
      or exists (select 1 from public.holidays h where h.holiday_date = p_date) then 0
    else (
      select count(*)::integer
      from public.profiles p
      where p.is_active
        and p.role <> 'admin'
        and not exists (
          select 1 from public.leaves l
          where l.owner_id = p.id and not l.is_deleted and p_date between l.start_date and l.end_date
        )
        and not exists (
          select 1 from public.board_activity a
          where a.owner_id = p.id and a.actor_id = p.id and a.day = p_date
        )
        and not exists (
          select 1 from public.task_history h
          join public.tasks t on t.id = h.task_id
          where h.changed_by = p.id and t.owner_id = p.id
            and h.changed_at >= (p_date::timestamp at time zone 'Asia/Bangkok')
            and h.changed_at < ((p_date + 1)::timestamp at time zone 'Asia/Bangkok')
        )
    )
  end;
$$;

revoke all on function public.team_missing_count(date) from public, anon;
grant execute on function public.team_missing_count(date) to authenticated;
