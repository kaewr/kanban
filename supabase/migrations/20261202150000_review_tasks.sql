-- FR-37 (v1.8.0, 2 Dec 2026): the reviewer's work shows on the reviewer's own board.
-- A "review task" ("ตรวจ: <title>") is created in กำลังทำ when a review is requested, stays there
-- while the task goes back and forth, and moves to เสร็จแล้ว together with the reviewed task
-- (approved by the reviewer or finished by the owner). Additive: one new nullable column, new
-- functions and triggers; save_board_changes / admin_restore / review_decide extended.
-- No existing row is changed by this file (the backfill is in the next migration).

alter table public.tasks add column review_of_task_id uuid references public.tasks (id) on delete set null;
comment on column public.tasks.review_of_task_id is 'FR-37: this task is the owner''s review of that task';
-- one live review task per reviewer and reviewed task
create unique index tasks_one_review_task on public.tasks (review_of_task_id, owner_id)
  where review_of_task_id is not null and not is_deleted;

-- ---------------------------------------------------------------------------
-- board_year_of: the board year (Buddhist Era) an instant belongs to for a person (BR-09, 10,
-- 31). Same rule as currentBoardYear() in src/lib/board/year.ts. Internal helper.
-- ---------------------------------------------------------------------------
create function public.board_year_of(p_owner uuid, p_at timestamptz)
returns smallint
language sql
stable
security definer
set search_path = ''
as $$
  select (
    extract(year from x.d)::int + 543
    + case when p.year_type = 'fiscal' and s.m > 1 and extract(month from x.d)::int >= s.m then 1 else 0 end
  )::smallint
  from (select (p_at at time zone 'Asia/Bangkok') as d) x
  cross join (select coalesce((select a.fiscal_start_month from public.app_settings a limit 1), 10)::int as m) s
  left join public.profiles p on p.id = p_owner;
$$;
revoke execute on function public.board_year_of(uuid, timestamptz) from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- tasks_log_activity: skip the system's own writes to review tasks (FR-37), so the requester
-- is not counted as editing the reviewer's board (BR-61). Same as
-- 20261130140454_task_title_preset_on_tasks.sql otherwise.
-- ---------------------------------------------------------------------------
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
  if v_actor is null or coalesce(current_setting('app.restoring', true), '') = 'on'
     or coalesce(current_setting('app.review_sync', true), '') = 'on' then
    return null;
  end if;
  -- Only title_preset_id changed: a preset was removed (on delete set null). Saves from the
  -- board always bump version, so they never look like this. Not an edit of the task.
  if tg_op = 'UPDATE' and (to_jsonb(new) - 'title_preset_id') = (to_jsonb(old) - 'title_preset_id') then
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

-- ---------------------------------------------------------------------------
-- review_task_open: a review was requested -> the reviewer gets "ตรวจ: <title>" in กำลังทำ
-- (once per reviewer and task). Earlier reviewers' unfinished review tasks of the same task are
-- removed (soft delete): the owner chose someone else.
-- ---------------------------------------------------------------------------
create function public.review_task_open(p_task_id uuid, p_reviewer uuid, p_at timestamptz)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_task public.tasks;
  v_owner_name text;
  v_year smallint;
  v_position numeric;
  v_id uuid;
begin
  perform set_config('app.review_sync', 'on', true);

  update public.tasks set is_deleted = true, version = version + 1
  where review_of_task_id = p_task_id and owner_id <> p_reviewer and not is_deleted and status <> 'done';

  select * into v_task from public.tasks t where t.id = p_task_id;
  if found and not v_task.is_deleted and not exists (
    select 1 from public.tasks m where m.review_of_task_id = p_task_id and m.owner_id = p_reviewer and not m.is_deleted
  ) then
    select p.display_name into v_owner_name from public.profiles p where p.id = v_task.owner_id;
    v_year := public.board_year_of(p_reviewer, p_at);
    select coalesce(max(t.position), 0) + 1024 into v_position
    from public.tasks t
    where t.owner_id = p_reviewer and t.year = v_year and t.status = 'in_progress' and not t.is_deleted;

    insert into public.tasks (owner_id, title, description, status, category_id, priority, year, due_date,
                              position, started_at, title_preset_id, document_url, review_of_task_id)
    values (p_reviewer, left('ตรวจ: ' || v_task.title, 200), 'ของ ' || coalesce(v_owner_name, '—'), 'in_progress',
            v_task.category_id, v_task.priority, v_year, v_task.due_date, v_position, p_at,
            v_task.title_preset_id, v_task.document_url, v_task.id)
    returning id into v_id;

    insert into public.task_history (task_id, from_status, to_status, changed_by, changed_at)
    values (v_id, null, 'in_progress', coalesce(auth.uid(), p_reviewer), p_at);
  end if;

  perform set_config('app.review_sync', '', true);
end;
$$;
revoke execute on function public.review_task_open(uuid, uuid, timestamptz) from public, anon, authenticated;

create function public.task_reviews_open_review_task()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if coalesce(current_setting('app.restoring', true), '') = 'on' then
    return null;
  end if;
  perform public.review_task_open(new.task_id, new.reviewer_id, new.requested_at);
  return null;
end;
$$;
revoke execute on function public.task_reviews_open_review_task() from public, anon, authenticated;

create trigger task_reviews_open_review_task
  after insert on public.task_reviews
  for each row when (new.status = 'open')
  execute function public.task_reviews_open_review_task();

-- ---------------------------------------------------------------------------
-- tasks_sync_review_tasks: the reviewed task reached done -> its review tasks are done too
-- (same finish time); it was deleted -> unfinished review tasks are removed.
-- ---------------------------------------------------------------------------
create function public.tasks_sync_review_tasks()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_at timestamptz;
  v_by uuid := coalesce(auth.uid(), new.owner_id);
begin
  if coalesce(current_setting('app.restoring', true), '') = 'on' then
    return null;
  end if;
  perform set_config('app.review_sync', 'on', true);

  if new.status = 'done' and old.status <> 'done' and not new.is_deleted then
    v_at := coalesce(new.completed_at, now());
    insert into public.task_history (task_id, from_status, to_status, changed_by, changed_at)
    select m.id, m.status, 'done', v_by, v_at
    from public.tasks m
    where m.review_of_task_id = new.id and not m.is_deleted and m.status <> 'done';
    update public.tasks m set
      status = 'done',
      completed_at = v_at,
      started_at = coalesce(m.started_at, v_at),
      version = m.version + 1
    where m.review_of_task_id = new.id and not m.is_deleted and m.status <> 'done';
  elsif new.is_deleted and not old.is_deleted then
    update public.tasks m set is_deleted = true, version = m.version + 1
    where m.review_of_task_id = new.id and not m.is_deleted and m.status <> 'done';
  end if;

  perform set_config('app.review_sync', '', true);
  return null;
end;
$$;
revoke execute on function public.tasks_sync_review_tasks() from public, anon, authenticated;

create trigger tasks_sync_review_tasks
  after update of status, is_deleted on public.tasks
  for each row when (new.review_of_task_id is null)
  execute function public.tasks_sync_review_tasks();

-- ---------------------------------------------------------------------------
-- save_board_changes: review tasks cannot change column by hand (BR-70). Same as
-- 20261202040000_task_document_url.sql otherwise.
-- ---------------------------------------------------------------------------
create or replace function public.save_board_changes(p_changes jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_item jsonb;
  v_move jsonb;
  v_op text;
  v_id uuid;
  v_row public.tasks;
  v_conflicts jsonb := '[]'::jsonb;
  v_saved_ids uuid[] := '{}';
  v_status text;
  v_started timestamptz;
  v_completed timestamptz;
  v_moved_at timestamptz;
  v_first_in_progress timestamptz;
  v_last_done timestamptz;
  v_last_review timestamptz;
  v_owner uuid;
  v_reviewer uuid;
  v_open public.task_reviews;
  v_duration integer;
  v_keep_preset boolean;
  v_preset uuid;
  v_preset_unit text;
  v_current_preset uuid;
  v_keep_url boolean;
  v_url text;
begin
  if v_uid is null then
    raise exception 'not authenticated' using errcode = '28000';
  end if;
  if jsonb_typeof(p_changes -> 'tasks') is distinct from 'array' then
    raise exception 'invalid payload' using errcode = '22023';
  end if;

  -- Phase 1: optimistic concurrency check for every task, before any write.
  for v_item in select * from jsonb_array_elements(p_changes -> 'tasks') loop
    v_op := v_item ->> 'op';
    v_id := (v_item ->> 'id')::uuid;

    if v_op = 'create' then
      if exists (select 1 from public.tasks t where t.id = v_id) then
        v_conflicts := v_conflicts || jsonb_build_object('id', v_id, 'title', v_item ->> 'title');
      end if;
    elsif v_op in ('update', 'delete') then
      select * into v_row from public.tasks t where t.id = v_id for update;
      if not found or v_row.is_deleted or v_row.version <> (v_item ->> 'version')::integer then
        v_conflicts := v_conflicts || jsonb_build_object(
          'id', v_id,
          'title', coalesce(v_row.title, v_item ->> 'title')
        );
      end if;
    else
      raise exception 'invalid op: %', v_op using errcode = '22023';
    end if;
  end loop;

  if jsonb_array_length(v_conflicts) > 0 then
    return jsonb_build_object('ok', false, 'conflicts', v_conflicts);
  end if;

  -- Phase 2: writes.
  for v_item in select * from jsonb_array_elements(p_changes -> 'tasks') loop
    v_op := v_item ->> 'op';
    v_id := (v_item ->> 'id')::uuid;

    if v_op = 'delete' then
      update public.tasks set is_deleted = true, reviewer_id = null, version = version + 1 where id = v_id;
      update public.task_reviews set status = 'withdrawn', decided_by = v_uid, decided_at = v_now
      where task_id = v_id and status = 'open';
      v_saved_ids := v_saved_ids || v_id;
      continue;
    end if;

    v_first_in_progress := null;
    v_last_done := null;
    v_last_review := null;
    for v_move in select * from jsonb_array_elements(coalesce(v_item -> 'moves', '[]'::jsonb)) loop
      v_moved_at := least(coalesce((v_move ->> 'moved_at')::timestamptz, v_now), v_now);
      if v_move ->> 'to' = 'in_progress' and v_first_in_progress is null then
        v_first_in_progress := v_moved_at;
      end if;
      if v_move ->> 'to' = 'done' then
        v_last_done := v_moved_at;
      end if;
      if v_move ->> 'to' = 'review' then
        v_last_review := v_moved_at;
      end if;
    end loop;

    v_status := v_item ->> 'status';

    -- BR-70: a review task's column follows the reviewed task; the reviewer cannot move it.
    if v_op = 'update' and exists (
      select 1 from public.tasks t
      where t.id = v_id and t.review_of_task_id is not null and t.status <> v_status
    ) then
      raise exception 'งาน "%" เป็นงานตรวจ ย้ายคอลัมน์เองไม่ได้ ตัดสินผลได้ที่หน้าตรวจงาน', v_item ->> 'title'
        using errcode = 'P0001';
    end if;
    v_started := nullif(v_item ->> 'started_at', '')::timestamptz;
    v_completed := nullif(v_item ->> 'completed_at', '')::timestamptz;
    if v_started is null and v_first_in_progress is not null then
      v_started := v_first_in_progress; -- BR-03
    end if;
    if v_status = 'done' then
      v_completed := coalesce(v_completed, v_last_done, v_now); -- BR-04 into done
    else
      v_completed := null; -- BR-04 out of done
    end if;

    -- BR-57 (changed 2 Dec 2026): minutes worked, only while done; at least 1 for every
    -- task created in done or moved into done in this save. Other edits keep what they send
    -- (old tasks without minutes stay empty; 0 comes from a reviewer's approval).
    v_duration := case when v_status = 'done' then nullif(v_item ->> 'duration_minutes', '')::integer end;
    if v_status = 'done' and (v_op = 'create' or v_last_done is not null) and coalesce(v_duration, 0) < 1 then
      raise exception 'กรุณากรอกเวลาที่ใช้ (นาที) ของงาน "%"', v_item ->> 'title' using errcode = 'P0001';
    end if;

    -- BR-53: a reviewer only while in review; never the owner; must be an active account.
    v_reviewer := case when v_status = 'review' then nullif(v_item ->> 'reviewer_id', '')::uuid end;
    v_owner := case when v_op = 'create' then (v_item ->> 'owner_id')::uuid
                    else (select t.owner_id from public.tasks t where t.id = v_id) end;
    if v_reviewer is not null and (v_reviewer = v_owner or not public.is_active_profile(v_reviewer)) then
      raise exception 'ผู้ตรวจไม่ถูกต้อง' using errcode = 'P0001';
    end if;

    -- BR-63: title preset.
    v_keep_preset := not (v_item ? 'title_preset_id');
    v_preset := null;
    if not v_keep_preset then
      v_preset := nullif(v_item ->> 'title_preset_id', '')::uuid;
      v_current_preset := case when v_op = 'update'
                               then (select t.title_preset_id from public.tasks t where t.id = v_id) end;
      if v_preset is not null and v_preset is distinct from v_current_preset then
        select p.unit_id into v_preset_unit from public.task_title_presets p where p.id = v_preset;
        if not found then
          v_preset := null; -- removed meanwhile: "ไม่ระบุ"
        elsif v_preset_unit is not null
              and v_preset_unit is distinct from (select o.unit_id from public.profiles o where o.id = v_owner) then
          raise exception 'หัวข้องานไม่ถูกต้อง' using errcode = 'P0001';
        end if;
      elsif v_preset is not null
            and not exists (select 1 from public.task_title_presets p where p.id = v_preset) then
        v_preset := null;
      end if;
    end if;

    -- FR-34: document link. Key absent (a page opened before this release) -> keep the stored value.
    v_keep_url := not (v_item ? 'document_url');
    v_url := nullif(btrim(coalesce(v_item ->> 'document_url', '')), '');
    if v_url is not null and (v_url !~* '^https?://[^[:space:]]+$' or length(v_url) > 2000) then
      raise exception 'ลิงก์เอกสารของงาน "%" ต้องขึ้นต้นด้วย http:// หรือ https:// และยาวไม่เกิน 2,000 ตัวอักษร',
        v_item ->> 'title' using errcode = 'P0001';
    end if;

    if v_op = 'create' then
      insert into public.tasks (
        id, owner_id, title, description, status, category_id, priority, year,
        due_date, progress, position, started_at, completed_at, reviewer_id, duration_minutes,
        title_preset_id, document_url
      ) values (
        v_id,
        v_owner,
        v_item ->> 'title',
        nullif(v_item ->> 'description', ''),
        v_status,
        (v_item ->> 'category_id')::uuid,
        (v_item ->> 'priority')::smallint,
        (v_item ->> 'year')::smallint,
        nullif(v_item ->> 'due_date', '')::date,
        nullif(v_item ->> 'progress', '')::smallint,
        (v_item ->> 'position')::numeric,
        v_started,
        v_completed,
        v_reviewer,
        v_duration,
        v_preset,
        v_url
      );
    else
      update public.tasks set
        title = v_item ->> 'title',
        description = nullif(v_item ->> 'description', ''),
        status = v_status,
        category_id = (v_item ->> 'category_id')::uuid,
        priority = (v_item ->> 'priority')::smallint,
        year = (v_item ->> 'year')::smallint,
        due_date = nullif(v_item ->> 'due_date', '')::date,
        progress = nullif(v_item ->> 'progress', '')::smallint,
        position = (v_item ->> 'position')::numeric,
        started_at = v_started,
        completed_at = v_completed,
        reviewer_id = v_reviewer,
        duration_minutes = v_duration,
        title_preset_id = case when v_keep_preset then title_preset_id else v_preset end,
        document_url = case when v_keep_url then document_url else v_url end,
        version = version + 1
      where id = v_id;
    end if;

    insert into public.task_history (task_id, from_status, to_status, changed_by, changed_at)
    select
      v_id,
      m ->> 'from',
      m ->> 'to',
      v_uid,
      least(coalesce((m ->> 'moved_at')::timestamptz, v_now), v_now)
    from jsonb_array_elements(coalesce(v_item -> 'moves', '[]'::jsonb)) as m;

    -- Review requests follow the saved state: keep an open request for the same
    -- reviewer, otherwise withdraw it and open a new one when a reviewer is named.
    select * into v_open from public.task_reviews r where r.task_id = v_id and r.status = 'open';
    if found and (v_reviewer is null or v_open.reviewer_id <> v_reviewer) then
      update public.task_reviews set status = 'withdrawn', decided_by = v_uid, decided_at = v_now
      where id = v_open.id;
      v_open := null;
    end if;
    if v_reviewer is not null and v_open.id is null then
      insert into public.task_reviews (task_id, owner_id, reviewer_id, requested_by, requested_at)
      values (v_id, v_owner, v_reviewer, v_uid, coalesce(v_last_review, v_now));
    end if;

    v_saved_ids := v_saved_ids || v_id;
  end loop;

  return jsonb_build_object(
    'ok', true,
    'tasks', coalesce(
      (select jsonb_agg(to_jsonb(t)) from public.tasks t where t.id = any (v_saved_ids)),
      '[]'::jsonb
    )
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- review_decide: optional p_minutes (approve only) stored on the reviewer's review task.
-- Same as 20261202021541_duration_required_into_done.sql otherwise. New signature, so the
-- old one is dropped first (grants re-applied below).
-- ---------------------------------------------------------------------------
drop function public.review_decide(uuid, text, text);

create function public.review_decide(
  p_review_id uuid,
  p_action text,
  p_comment text default null,
  p_minutes integer default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_now timestamptz := now();
  v_review public.task_reviews;
  v_task public.tasks;
  v_comment text := nullif(btrim(coalesce(p_comment, '')), '');
  v_to text;
  v_position numeric;
begin
  if v_uid is null or not public.is_active_user() then
    raise exception 'not allowed' using errcode = '42501';
  end if;
  if p_action not in ('approve', 'return', 'comment') then
    raise exception 'invalid action' using errcode = '22023';
  end if;
  if v_comment is not null and length(v_comment) > 500 then
    raise exception 'ความเห็นยาวได้ไม่เกิน 500 ตัวอักษร' using errcode = 'P0001';
  end if;
  if p_minutes is not null and (p_action <> 'approve' or p_minutes < 1 or p_minutes > 525600) then
    raise exception 'เวลาที่ใช้ตรวจต้องเป็นจำนวนเต็ม 1–525,600 นาที' using errcode = 'P0001';
  end if;
  if p_action = 'comment' and v_comment is null then
    raise exception 'กรุณาเขียนความเห็น' using errcode = 'P0001';
  end if;

  select * into v_review from public.task_reviews r
  where r.id = p_review_id and r.status = 'open' and r.reviewer_id = v_uid
  for update;
  if not found then
    raise exception 'ไม่พบคำขอตรวจนี้ อาจถูกยกเลิกหรือตรวจไปแล้ว' using errcode = 'P0002';
  end if;

  select * into v_task from public.tasks t where t.id = v_review.task_id for update;
  if not found or v_task.is_deleted or v_task.status <> 'review' then
    raise exception 'งานนี้ไม่ได้อยู่ในสถานะรอตรวจสอบแล้ว' using errcode = 'P0002';
  end if;

  if p_action = 'comment' then
    update public.task_reviews set comment = v_comment, commented_at = v_now where id = v_review.id;
    return jsonb_build_object('ok', true, 'status', 'open');
  end if;

  v_to := case p_action when 'approve' then 'done' else 'in_progress' end;
  select coalesce(max(t.position), 0) + 1 into v_position
  from public.tasks t
  where t.owner_id = v_task.owner_id and t.year = v_task.year and t.status = v_to and not t.is_deleted;

  update public.tasks set
    status = v_to,
    position = v_position,
    reviewer_id = null,
    completed_at = case when v_to = 'done' then v_now else null end, -- BR-04
    -- BR-57: the reviewer does not know the owner's minutes; 0 until the owner fills them in.
    duration_minutes = case when v_to = 'done' then 0 else null end,
    version = version + 1
  where id = v_task.id;

  insert into public.task_history (task_id, from_status, to_status, changed_by, changed_at)
  values (v_task.id, 'review', v_to, v_uid, v_now);

  update public.task_reviews set
    status = case p_action when 'approve' then 'approved' else 'returned' end,
    comment = coalesce(v_comment, comment),
    commented_at = case when v_comment is not null then v_now else commented_at end,
    decided_by = v_uid,
    decided_at = v_now
  where id = v_review.id;

  -- FR-37: the owner's task reaching done closed the reviewer's review task (trigger);
  -- the reviewer's minutes go there.
  if p_action = 'approve' and p_minutes is not null then
    update public.tasks set duration_minutes = p_minutes, version = version + 1
    where review_of_task_id = v_task.id and owner_id = v_uid and not is_deleted and status = 'done';
  end if;

  return jsonb_build_object('ok', true, 'status', v_to);
end;
$$;

revoke execute on function public.review_decide(uuid, text, text, integer) from public, anon;
grant execute on function public.review_decide(uuid, text, text, integer) to authenticated;

-- ---------------------------------------------------------------------------
-- admin_restore: restores review_of_task_id. Same as 20261202040000_task_document_url.sql
-- otherwise.
-- ---------------------------------------------------------------------------
create or replace function public.admin_restore(p_backup jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_data jsonb := p_backup -> 'data';
  r jsonb;
  v_map jsonb := '{}'::jsonb;       -- backup category id -> category id used here
  v_tp_map jsonb := '{}'::jsonb;    -- backup preset id -> preset id used here (BR-63)
  v_errors text[] := '{}';
  v_cat_ins int := 0; v_cat_skip int := 0; v_cat_fail int := 0;
  v_pro_ins int := 0; v_pro_skip int := 0; v_pro_fail int := 0;
  v_tsk_ins int := 0; v_tsk_skip int := 0; v_tsk_fail int := 0;
  v_his_ins int := 0; v_his_skip int := 0; v_his_fail int := 0;
  v_lv_ins int := 0;  v_lv_skip int := 0;  v_lv_fail int := 0;
  v_hol_ins int := 0; v_hol_skip int := 0; v_hol_fail int := 0;
  v_tp_ins int := 0;  v_tp_skip int := 0;  v_tp_fail int := 0;
  v_rv_ins int := 0;  v_rv_skip int := 0;  v_rv_fail int := 0;
  v_existing uuid;
  v_current_month smallint;
  v_backup_month smallint;
  v_who text;
begin
  if p_backup ->> 'format' is distinct from 'kanban-backup' or (p_backup ->> 'version')::int <> 1 then
    raise exception 'unsupported backup format' using errcode = '22023';
  end if;

  -- categories: same id -> skip; same name with another id -> reuse the existing one
  for r in select * from jsonb_array_elements(coalesce(v_data -> 'categories', '[]'::jsonb)) loop
    begin
      if exists (select 1 from public.categories c where c.id = (r ->> 'id')::uuid) then
        v_cat_skip := v_cat_skip + 1;
        v_map := v_map || jsonb_build_object(r ->> 'id', r ->> 'id');
      else
        select c.id into v_existing from public.categories c where lower(c.name) = lower(r ->> 'name');
        if v_existing is not null then
          v_cat_skip := v_cat_skip + 1;
          v_map := v_map || jsonb_build_object(r ->> 'id', v_existing::text);
        else
          insert into public.categories (id, name, sort_order, is_active)
          values ((r ->> 'id')::uuid, r ->> 'name', coalesce((r ->> 'sort_order')::smallint, 0),
                  coalesce((r ->> 'is_active')::boolean, true));
          v_cat_ins := v_cat_ins + 1;
          v_map := v_map || jsonb_build_object(r ->> 'id', r ->> 'id');
        end if;
      end if;
    exception when others then
      v_cat_fail := v_cat_fail + 1;
      v_errors := v_errors || format('หมวดหมู่ "%s": %s', r ->> 'name', sqlerrm);
    end;
  end loop;

  -- profiles: the auth account must already exist (the API creates missing ones first)
  for r in select * from jsonb_array_elements(coalesce(v_data -> 'profiles', '[]'::jsonb)) loop
    begin
      if exists (select 1 from public.profiles p where p.id = (r ->> 'id')::uuid) then
        v_pro_skip := v_pro_skip + 1;
      else
        -- profiles.id references auth.users: a missing account fails here and is reported
        insert into public.profiles (id, username, display_name, role, unit_id, position, year_type,
                                     must_change_password, is_active, created_at)
        values ((r ->> 'id')::uuid, r ->> 'username', r ->> 'display_name', coalesce(r ->> 'role', 'user'),
                (select u.id from public.units u where u.id = r ->> 'unit_id'),
                nullif(r ->> 'position', ''), coalesce(r ->> 'year_type', 'fiscal'),
                true, coalesce((r ->> 'is_active')::boolean, true),
                coalesce((r ->> 'created_at')::timestamptz, now()));
        v_pro_ins := v_pro_ins + 1;
      end if;
    exception
      when foreign_key_violation then
        v_pro_fail := v_pro_fail + 1;
        v_errors := v_errors || format('ผู้ใช้ "%s": ไม่มีบัญชีเข้าสู่ระบบ', r ->> 'display_name');
      when others then
        v_pro_fail := v_pro_fail + 1;
        v_errors := v_errors || format('ผู้ใช้ "%s": %s', r ->> 'display_name', sqlerrm);
    end;
  end loop;

  -- task title presets (before tasks, BR-63): same id -> skip; same name in the same scope
  -- (shared, or the same unit) -> reuse it; otherwise insert. Files from before v1.5.0 have
  -- no id / unit_id: those presets come back as shared ones.
  for r in select * from jsonb_array_elements(coalesce(v_data -> 'task_title_presets', '[]'::jsonb)) loop
    begin
      if r ? 'id' and exists (select 1 from public.task_title_presets t where t.id = (r ->> 'id')::uuid) then
        v_tp_skip := v_tp_skip + 1;
        v_tp_map := v_tp_map || jsonb_build_object(r ->> 'id', r ->> 'id');
      else
        select t.id into v_existing from public.task_title_presets t
        where lower(t.name) = lower(r ->> 'name')
          and t.unit_id is not distinct from (select u.id from public.units u where u.id = r ->> 'unit_id');
        if v_existing is not null then
          v_tp_skip := v_tp_skip + 1;
          if r ? 'id' then v_tp_map := v_tp_map || jsonb_build_object(r ->> 'id', v_existing::text); end if;
        else
          insert into public.task_title_presets (id, name, unit_id, sort_order, created_at)
          values (coalesce((r ->> 'id')::uuid, gen_random_uuid()), r ->> 'name',
                  (select u.id from public.units u where u.id = r ->> 'unit_id'),
                  coalesce((r ->> 'sort_order')::smallint, 0),
                  coalesce((r ->> 'created_at')::timestamptz, now()))
          returning id into v_existing;
          v_tp_ins := v_tp_ins + 1;
          if r ? 'id' then v_tp_map := v_tp_map || jsonb_build_object(r ->> 'id', v_existing::text); end if;
        end if;
      end if;
    exception when others then
      v_tp_fail := v_tp_fail + 1;
      v_errors := v_errors || format('หัวข้องาน "%s": %s', r ->> 'name', sqlerrm);
    end;
  end loop;

  -- tasks
  for r in select * from jsonb_array_elements(coalesce(v_data -> 'tasks', '[]'::jsonb)) loop
    begin
      if exists (select 1 from public.tasks t where t.id = (r ->> 'id')::uuid) then
        v_tsk_skip := v_tsk_skip + 1;
      else
        insert into public.tasks (id, owner_id, title, description, status, category_id, priority, year,
                                  due_date, progress, position, carried_from_year, started_at, completed_at,
                                  version, is_deleted, created_at, updated_at, duration_minutes,
                                  title_preset_id, document_url, review_of_task_id)
        values ((r ->> 'id')::uuid, (r ->> 'owner_id')::uuid, r ->> 'title', r ->> 'description', r ->> 'status',
                coalesce(v_map ->> (r ->> 'category_id'), r ->> 'category_id')::uuid,
                (r ->> 'priority')::smallint, (r ->> 'year')::smallint, (r ->> 'due_date')::date,
                (r ->> 'progress')::smallint, coalesce((r ->> 'position')::numeric, 0),
                (r ->> 'carried_from_year')::smallint, (r ->> 'started_at')::timestamptz,
                (r ->> 'completed_at')::timestamptz, coalesce((r ->> 'version')::int, 1),
                coalesce((r ->> 'is_deleted')::boolean, false),
                coalesce((r ->> 'created_at')::timestamptz, now()), coalesce((r ->> 'updated_at')::timestamptz, now()),
                (r ->> 'duration_minutes')::integer,
                (v_tp_map ->> (r ->> 'title_preset_id'))::uuid, -- unknown preset -> ไม่ระบุ
                r ->> 'document_url', -- FR-34: absent in older backups -> null
                -- FR-37: link kept only when the reviewed task is there (it was created earlier)
                (select o.id from public.tasks o where o.id = (r ->> 'review_of_task_id')::uuid));
        v_tsk_ins := v_tsk_ins + 1;
      end if;
    exception when others then
      v_tsk_fail := v_tsk_fail + 1;
      v_errors := v_errors || format('งาน "%s": %s', r ->> 'title', sqlerrm);
    end;
  end loop;

  -- task_history has no stable id across databases: a row is a duplicate when task,
  -- from, to, time and actor all match
  for r in select * from jsonb_array_elements(coalesce(v_data -> 'task_history', '[]'::jsonb)) loop
    begin
      if exists (
        select 1 from public.task_history h
        where h.task_id = (r ->> 'task_id')::uuid
          and h.from_status is not distinct from (r ->> 'from_status')
          and h.to_status = r ->> 'to_status'
          and h.changed_at = (r ->> 'changed_at')::timestamptz
          and h.changed_by = (r ->> 'changed_by')::uuid
      ) then
        v_his_skip := v_his_skip + 1;
      else
        insert into public.task_history (task_id, from_status, to_status, changed_by, changed_at)
        values ((r ->> 'task_id')::uuid, r ->> 'from_status', r ->> 'to_status',
                (r ->> 'changed_by')::uuid, (r ->> 'changed_at')::timestamptz);
        v_his_ins := v_his_ins + 1;
      end if;
    exception when others then
      v_his_fail := v_his_fail + 1;
      if v_his_fail <= 5 then
        v_errors := v_errors || format('ประวัติการย้ายงาน: %s', sqlerrm);
      end if;
    end;
  end loop;

  -- leaves (the overlap trigger still applies)
  for r in select * from jsonb_array_elements(coalesce(v_data -> 'leaves', '[]'::jsonb)) loop
    begin
      if exists (select 1 from public.leaves l where l.id = (r ->> 'id')::uuid) then
        v_lv_skip := v_lv_skip + 1;
      else
        insert into public.leaves (id, owner_id, leave_type, start_date, end_date, note, created_by,
                                   is_deleted, created_at, updated_at)
        values ((r ->> 'id')::uuid, (r ->> 'owner_id')::uuid, r ->> 'leave_type', (r ->> 'start_date')::date,
                (r ->> 'end_date')::date, nullif(r ->> 'note', ''), (r ->> 'created_by')::uuid,
                coalesce((r ->> 'is_deleted')::boolean, false),
                coalesce((r ->> 'created_at')::timestamptz, now()), coalesce((r ->> 'updated_at')::timestamptz, now()));
        v_lv_ins := v_lv_ins + 1;
      end if;
    exception when others then
      v_lv_fail := v_lv_fail + 1;
      select p.display_name into v_who from public.profiles p where p.id = (r ->> 'owner_id')::uuid;
      v_errors := v_errors || format('วันลาของ %s %s ถึง %s: %s',
        coalesce(v_who, 'ผู้ใช้ที่ไม่พบ'), r ->> 'start_date', r ->> 'end_date', sqlerrm);
    end;
  end loop;

  -- task_reviews (needs tasks and profiles first). The notify trigger is skipped so a
  -- restore does not send notifications for old requests.
  perform set_config('app.restoring', 'on', true); -- transaction-local
  for r in select * from jsonb_array_elements(coalesce(v_data -> 'task_reviews', '[]'::jsonb)) loop
    begin
      if exists (select 1 from public.task_reviews x where x.id = (r ->> 'id')::uuid) then
        v_rv_skip := v_rv_skip + 1;
      else
        insert into public.task_reviews (id, task_id, owner_id, reviewer_id, requested_by, requested_at,
                                         status, comment, commented_at, decided_by, decided_at)
        values ((r ->> 'id')::uuid, (r ->> 'task_id')::uuid, (r ->> 'owner_id')::uuid, (r ->> 'reviewer_id')::uuid,
                (r ->> 'requested_by')::uuid, coalesce((r ->> 'requested_at')::timestamptz, now()),
                coalesce(r ->> 'status', 'withdrawn'), nullif(r ->> 'comment', ''),
                (r ->> 'commented_at')::timestamptz, (r ->> 'decided_by')::uuid, (r ->> 'decided_at')::timestamptz);
        v_rv_ins := v_rv_ins + 1;
      end if;
    exception when others then
      v_rv_fail := v_rv_fail + 1;
      if v_rv_fail <= 5 then
        v_errors := v_errors || format('คำขอตรวจงาน: %s', sqlerrm);
      end if;
    end;
  end loop;
  perform set_config('app.restoring', 'off', true);

  -- holidays: the date is the key (the id may differ between databases)
  for r in select * from jsonb_array_elements(coalesce(v_data -> 'holidays', '[]'::jsonb)) loop
    begin
      if exists (select 1 from public.holidays h where h.holiday_date = (r ->> 'holiday_date')::date) then
        v_hol_skip := v_hol_skip + 1;
      else
        insert into public.holidays (holiday_date, name, created_at)
        values ((r ->> 'holiday_date')::date, r ->> 'name', coalesce((r ->> 'created_at')::timestamptz, now()));
        v_hol_ins := v_hol_ins + 1;
      end if;
    exception when others then
      v_hol_fail := v_hol_fail + 1;
      v_errors := v_errors || format('วันหยุด %s "%s": %s', r ->> 'holiday_date', r ->> 'name', sqlerrm);
    end;
  end loop;

  -- settings are never overwritten; only report whether they differ
  select s.fiscal_start_month into v_current_month from public.app_settings s where s.id;
  v_backup_month := (v_data -> 'app_settings' ->> 'fiscal_start_month')::smallint;

  return jsonb_build_object(
    'categories', jsonb_build_object('inserted', v_cat_ins, 'skipped', v_cat_skip, 'failed', v_cat_fail),
    'profiles', jsonb_build_object('inserted', v_pro_ins, 'skipped', v_pro_skip, 'failed', v_pro_fail),
    'tasks', jsonb_build_object('inserted', v_tsk_ins, 'skipped', v_tsk_skip, 'failed', v_tsk_fail),
    'task_history', jsonb_build_object('inserted', v_his_ins, 'skipped', v_his_skip, 'failed', v_his_fail),
    'leaves', jsonb_build_object('inserted', v_lv_ins, 'skipped', v_lv_skip, 'failed', v_lv_fail),
    'holidays', jsonb_build_object('inserted', v_hol_ins, 'skipped', v_hol_skip, 'failed', v_hol_fail),
    'task_title_presets', jsonb_build_object('inserted', v_tp_ins, 'skipped', v_tp_skip, 'failed', v_tp_fail),
    'task_reviews', jsonb_build_object('inserted', v_rv_ins, 'skipped', v_rv_skip, 'failed', v_rv_fail),
    'settings', jsonb_build_object('current_fiscal_start_month', v_current_month,
                                   'backup_fiscal_start_month', v_backup_month,
                                   'same', v_backup_month is null or v_backup_month = v_current_month),
    'errors', to_jsonb(v_errors[1:50])
  );
end;
$$;

revoke all on function public.admin_restore(jsonb) from public, anon, authenticated;
grant execute on function public.admin_restore(jsonb) to service_role;
