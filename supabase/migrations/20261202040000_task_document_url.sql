-- FR-34 (2 Dec 2026): optional document link on every task. Adds a nullable column (no
-- default, existing rows stay null) and teaches save_board_changes / admin_restore about it.
--  - Only http(s) links up to 2,000 characters (no javascript: or data: links on cards).
--  - save_board_changes: key absent (a page or draft from before this release) keeps the stored
--    value. Same as 20261202021541_duration_required_into_done.sql otherwise.
--  - admin_restore: restores the link when the backup has it. Same as
--    20261130140454_task_title_preset_on_tasks.sql otherwise.

alter table public.tasks add column document_url text
  constraint tasks_document_url_check
  check (document_url is null or (document_url ~* '^https?://[^[:space:]]+$' and length(document_url) <= 2000));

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
                                  title_preset_id, document_url)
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
                r ->> 'document_url'); -- FR-34: absent in older backups -> null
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
