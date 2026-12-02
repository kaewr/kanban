-- BR-57 changed (FR-31 part 1, 2 Dec 2026): minutes are required whenever a task enters
-- "done" (created there or moved in), not only when created there. Function bodies and a
-- relaxed range check only: no row is changed.
--  1. duration_minutes may be 0 (a reviewer's approval; the owner then fills it in).
--     Relaxing the check cannot invalidate existing rows (they are null or 1..525600).
--  2. save_board_changes: >= 1 for tasks created in done or moved into done in this save.
--     Same as 20261130140454_task_title_preset_on_tasks.sql otherwise.
--  3. review_decide: approval sets duration_minutes = 0. Same as 20261123074724_review_tags.sql
--     otherwise.

alter table public.tasks drop constraint tasks_duration_minutes_range;
alter table public.tasks add constraint tasks_duration_minutes_range
  check (duration_minutes is null or duration_minutes between 0 and 525600);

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

    if v_op = 'create' then
      insert into public.tasks (
        id, owner_id, title, description, status, category_id, priority, year,
        due_date, progress, position, started_at, completed_at, reviewer_id, duration_minutes,
        title_preset_id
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
        v_preset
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

create or replace function public.review_decide(p_review_id uuid, p_action text, p_comment text default null)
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

  return jsonb_build_object('ok', true, 'status', v_to);
end;
$$;

revoke execute on function public.review_decide(uuid, text, text) from public, anon;
grant execute on function public.review_decide(uuid, text, text) to authenticated;
