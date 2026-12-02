-- FR-40 / BR-74 (v1.11.0, 2 Dec 2026): finished work in the archive is locked for everyone but
-- admins: column, start, finish, due date and year cannot change (other fields and deleting can).
-- The archive rule is BR-68's: done, finished before the last 7 Bangkok days (or no finish time).
-- Function body only (create or replace): no table or data change. Same as
-- 20261202150000_review_tasks.sql otherwise.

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

    -- BR-74: finished work in the archive (done before the board's last 7 days, Bangkok dates)
    -- keeps its column, dates and year; text, category, priority, preset, link and minutes can
    -- change, and it can be deleted. Admins may change anything.
    if v_op = 'update' and not public.is_admin() then
      select * into v_row from public.tasks t where t.id = v_id;
      if v_row.status = 'done' and (
           v_row.completed_at is null
           or v_row.completed_at < (((now() at time zone 'Asia/Bangkok')::date - 6)::timestamp at time zone 'Asia/Bangkok')
         )
         and (
           v_status <> 'done'
           or jsonb_array_length(coalesce(v_item -> 'moves', '[]'::jsonb)) > 0
           or nullif(v_item ->> 'started_at', '')::timestamptz is distinct from v_row.started_at
           or nullif(v_item ->> 'completed_at', '')::timestamptz is distinct from v_row.completed_at
           or nullif(v_item ->> 'due_date', '')::date is distinct from v_row.due_date
           or (v_item ->> 'year')::smallint is distinct from v_row.year
         ) then
        raise exception 'งาน "%" อยู่ในคลังงานเสร็จ แก้สถานะ วันเวลา กำหนดเสร็จ หรือปีไม่ได้ (ติดต่อผู้ดูแลระบบ)', v_item ->> 'title'
          using errcode = 'P0001';
      end if;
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
