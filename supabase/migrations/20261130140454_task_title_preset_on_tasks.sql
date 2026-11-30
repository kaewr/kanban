-- BR-51 (changed) / BR-63 / BR-64 (30 Nov 2026): a task remembers its title preset
-- ("หัวข้องาน"), presets are shared (unit_id null) or belong to one unit, and unit heads
-- manage their own unit's presets.
--
-- Existing tasks: only the new column tasks.title_preset_id is written, for the 217 tasks
-- reviewed and approved on 30 Nov 2026 (listed by id below), and only where it is still
-- empty. Triggers on tasks are switched off for that one statement, so updated_at, version
-- and the activity log stay exactly as they were. No task is deleted or otherwise changed.
-- Presets: 2 removed (approved: "แบบฟอร์มนิสิต", "ตรวจสอบ"), 9 added, academic ones get
-- unit_id = 'academic', order follows how often each is used.

-- ---------------------------------------------------------------------------
-- 1. Presets per unit. Names are unique within the shared list and within a unit, and a
--    unit preset may not repeat a shared name (checked by trigger). Same name in two units
--    is allowed (the admin page flags it).
-- ---------------------------------------------------------------------------
alter table public.task_title_presets
  add column unit_id text references public.units (id) on delete restrict;

drop index public.task_title_presets_name_key;
create unique index task_title_presets_scope_name_key
  on public.task_title_presets (coalesce(unit_id, ''), lower(name));
create index task_title_presets_unit_id_idx on public.task_title_presets (unit_id);

create or replace function public.task_title_presets_check_name()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if new.unit_id is null then
    if exists (select 1 from public.task_title_presets p
               where p.unit_id is not null and lower(p.name) = lower(new.name) and p.id <> new.id) then
      raise exception 'ชื่อหัวข้อนี้มีอยู่แล้วในหัวข้อของงาน' using errcode = '23505';
    end if;
  elsif exists (select 1 from public.task_title_presets p
                where p.unit_id is null and lower(p.name) = lower(new.name) and p.id <> new.id) then
    raise exception 'ชื่อหัวข้อนี้มีอยู่แล้วในหัวข้อกลาง' using errcode = '23505';
  end if;
  return new;
end;
$$;

create trigger task_title_presets_check_name
  before insert or update of name, unit_id on public.task_title_presets
  for each row execute function public.task_title_presets_check_name();

-- BR-64: is the caller the (active, password changed) head of this unit?
create or replace function public.is_head_of_unit(p_unit text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select p_unit is not null and exists (
    select 1 from public.profiles h
    where h.id = auth.uid()
      and h.role = 'head'
      and h.is_active
      and not h.must_change_password
      and h.unit_id = p_unit
  );
$$;

revoke execute on function public.is_head_of_unit(text) from public, anon;
grant execute on function public.is_head_of_unit(text) to authenticated;

-- Heads write only their unit's presets (admins keep the existing policies for all).
create policy "task_title_presets_insert_unit_head"
  on public.task_title_presets for insert to authenticated
  with check ((select public.is_head_of_unit(unit_id)));

create policy "task_title_presets_update_unit_head"
  on public.task_title_presets for update to authenticated
  using ((select public.is_head_of_unit(unit_id)))
  with check ((select public.is_head_of_unit(unit_id)));

create policy "task_title_presets_delete_unit_head"
  on public.task_title_presets for delete to authenticated
  using ((select public.is_head_of_unit(unit_id)));

-- ---------------------------------------------------------------------------
-- 2. The approved preset list (no task refers to a preset yet at this point).
-- ---------------------------------------------------------------------------
delete from public.task_title_presets where unit_id is null and name in ('แบบฟอร์มนิสิต', 'ตรวจสอบ');

insert into public.task_title_presets (name, unit_id, sort_order)
select v.name, v.unit_id, v.sort_order
from (values
  ('จัดอบรม / กิจกรรม', null, 1),
  ('ให้คำปรึกษา', null, 2),
  ('เดินทางไปปฏิบัติงาน', null, 3),
  ('พัฒนาตนเอง / ผลงานวิชาการ', null, 4),
  ('ขออนุมัติงบประมาณ', null, 5),
  ('บันทึกข้อความ', null, 6),
  ('การประชุม', null, 7),
  ('งานประสานงาน', null, 8),
  ('งานทะเบียนนิสิต', 'academic', 1),
  ('งานข้อสอบ', 'academic', 2),
  ('สหกิจศึกษา / ฝึกงาน', 'academic', 3),
  ('งานปฏิบัติการ (Lab)', 'academic', 4),
  ('งานบัณฑิตศึกษา / วิทยานิพนธ์', 'academic', 5),
  ('งานหลักสูตร', 'academic', 6),
  ('โครงการวิจัย / บริการวิชาการ', 'academic', 7)
) as v(name, unit_id, sort_order)
where not exists (select 1 from public.task_title_presets p where lower(p.name) = lower(v.name));

-- Existing presets of the list: the approved unit and order (other presets untouched).
update public.task_title_presets p
set unit_id = v.unit_id, sort_order = v.sort_order
from (values
  ('จัดอบรม / กิจกรรม', null::text, 1),
  ('ให้คำปรึกษา', null, 2),
  ('เดินทางไปปฏิบัติงาน', null, 3),
  ('พัฒนาตนเอง / ผลงานวิชาการ', null, 4),
  ('ขออนุมัติงบประมาณ', null, 5),
  ('บันทึกข้อความ', null, 6),
  ('การประชุม', null, 7),
  ('งานประสานงาน', null, 8),
  ('งานทะเบียนนิสิต', 'academic', 1),
  ('งานข้อสอบ', 'academic', 2),
  ('สหกิจศึกษา / ฝึกงาน', 'academic', 3),
  ('งานปฏิบัติการ (Lab)', 'academic', 4),
  ('งานบัณฑิตศึกษา / วิทยานิพนธ์', 'academic', 5),
  ('งานหลักสูตร', 'academic', 6),
  ('โครงการวิจัย / บริการวิชาการ', 'academic', 7)
) as v(name, unit_id, sort_order)
where lower(p.name) = lower(v.name);

-- ---------------------------------------------------------------------------
-- 3. tasks.title_preset_id. Removing a preset turns its tasks into "ไม่ระบุ".
-- ---------------------------------------------------------------------------
alter table public.tasks
  add column title_preset_id uuid references public.task_title_presets (id) on delete set null;
create index tasks_title_preset_id_idx on public.tasks (title_preset_id) where title_preset_id is not null;

-- A preset being removed clears tasks.title_preset_id through the foreign key (a trigger,
-- so depth > 1). That is not an edit of the task: keep updated_at and log nothing.
create or replace function public.tasks_touch_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if pg_trigger_depth() > 1
     and (to_jsonb(new) - 'title_preset_id') = (to_jsonb(old) - 'title_preset_id') then
    return new;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

revoke execute on function public.tasks_touch_updated_at() from public, anon, authenticated;

drop trigger tasks_set_updated_at on public.tasks;
create trigger tasks_set_updated_at
  before update on public.tasks
  for each row execute function public.tasks_touch_updated_at();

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
-- 4. Backfill (approved 30 Nov 2026): 217 tasks by id. Only title_preset_id is written,
--    only where empty, only when the task and the preset exist. Triggers are off for this
--    statement so updated_at, version and board_activity are untouched.
-- ---------------------------------------------------------------------------
alter table public.tasks disable trigger tasks_set_updated_at;
alter table public.tasks disable trigger tasks_log_activity;

update public.tasks t
set title_preset_id = p.id
from (values
  ('8a829677-bec5-4761-ba49-bdd61e77b060', 'งานทะเบียนนิสิต')
  ,('6f098087-ba65-4ac2-b0ed-e2729201dbfd', 'งานบัณฑิตศึกษา / วิทยานิพนธ์')
  ,('909b7615-d695-4ee7-9777-e947669156df', 'งานทะเบียนนิสิต')
  ,('e890c1e4-5a82-4b47-a0eb-7f1121a430f0', 'โครงการวิจัย / บริการวิชาการ')
  ,('6436758d-2067-4057-97b2-bdef34a56ae3', 'งานบัณฑิตศึกษา / วิทยานิพนธ์')
  ,('c818bc16-44b0-41b9-a2db-bf4f84c54bde', 'บันทึกข้อความ')
  ,('cba8c063-c32d-430b-9ab2-7d21b98d6ff9', 'งานทะเบียนนิสิต')
  ,('d3ec0489-cdae-4db3-a449-26241e7df2a5', 'โครงการวิจัย / บริการวิชาการ')
  ,('73a103f8-5f06-4d2f-9ec0-38045f9d5121', 'เดินทางไปปฏิบัติงาน')
  ,('2d5c5ca1-5115-4c7b-886a-7c572dbb862f', 'ให้คำปรึกษา')
  ,('56705faf-9fec-45b4-a35d-2e72b8436952', 'โครงการวิจัย / บริการวิชาการ')
  ,('8de21178-cd00-4aec-8905-50351ac5bcda', 'บันทึกข้อความ')
  ,('94c2d0d9-e847-4d6e-b505-2e67fd413c62', 'งานปฏิบัติการ (Lab)')
  ,('accfd635-c1e3-49f8-86af-17244cba9901', 'งานประสานงาน')
  ,('7931ddfe-476d-4099-8ff9-8a2a8422c003', 'จัดอบรม / กิจกรรม')
  ,('2170fedc-15ac-4aef-bbaa-e803133dedc2', 'งานปฏิบัติการ (Lab)')
  ,('2434c721-210a-4706-801b-57e1a83dc6c3', 'งานทะเบียนนิสิต')
  ,('250d316a-008e-4d87-9c52-096c12ef3e10', 'จัดอบรม / กิจกรรม')
  ,('3c402be2-095e-4dc2-8ebf-23d5eab8922a', 'จัดอบรม / กิจกรรม')
  ,('5943ce5a-5d47-48ee-896c-22477edb6f80', 'จัดอบรม / กิจกรรม')
  ,('78d5ef04-f8fd-4562-9d29-fddead51739c', 'จัดอบรม / กิจกรรม')
  ,('98afc219-ad1f-42b1-97ef-a535814ed509', 'จัดอบรม / กิจกรรม')
  ,('9caf811f-42e2-4f68-b6aa-50cf8710b971', 'เดินทางไปปฏิบัติงาน')
  ,('d0595779-dfa6-49a3-aafe-3f519eb5d427', 'จัดอบรม / กิจกรรม')
  ,('d10c7b30-6290-4bd1-8256-2b53f46b849e', 'จัดอบรม / กิจกรรม')
  ,('d165550f-06f7-4070-8d99-c7df9f42a7a3', 'เดินทางไปปฏิบัติงาน')
  ,('e69bbd57-6eb2-48f7-a10a-7ec5a5b64443', 'เดินทางไปปฏิบัติงาน')
  ,('fe312013-4e95-4739-90f8-01f8a38014f7', 'เดินทางไปปฏิบัติงาน')
  ,('ff72770e-4436-49cb-ae34-b217a6a2541e', 'งานข้อสอบ')
  ,('b77e951b-009e-4e83-b4cf-0a9fdab7ac54', 'เดินทางไปปฏิบัติงาน')
  ,('c633b4e7-b356-47a5-abd3-12361a90c49e', 'ขออนุมัติงบประมาณ')
  ,('1caa60ed-f9f3-45f9-93a0-873d480d67d1', 'พัฒนาตนเอง / ผลงานวิชาการ')
  ,('2300f45d-1c28-4012-a57c-c0170a05c622', 'พัฒนาตนเอง / ผลงานวิชาการ')
  ,('3fae8b58-2661-44ff-8814-f2e4f4d349f5', 'สหกิจศึกษา / ฝึกงาน')
  ,('5880ff6c-de92-475d-ac51-f1f2779815fa', 'สหกิจศึกษา / ฝึกงาน')
  ,('6eba141a-63ef-4f14-a81e-a902e2100539', 'งานทะเบียนนิสิต')
  ,('70ef7dc7-c682-4f8a-9b83-2202d78d9ca3', 'พัฒนาตนเอง / ผลงานวิชาการ')
  ,('bdcc8973-df43-4dcd-876a-e879da2fbe17', 'สหกิจศึกษา / ฝึกงาน')
  ,('fc235516-fa4e-4227-857e-06a455a908e3', 'ให้คำปรึกษา')
  ,('edd93e4b-f1df-4059-9d74-4bdf53d7787a', 'สหกิจศึกษา / ฝึกงาน')
  ,('f0e73a38-5ff7-4d7f-a3a4-e40334daea6f', 'จัดอบรม / กิจกรรม')
  ,('c47562b6-89a7-4490-a1b0-8f817936790a', 'สหกิจศึกษา / ฝึกงาน')
  ,('df7d94db-73bd-4ecf-a00e-1bb29e2a2f45', 'จัดอบรม / กิจกรรม')
  ,('e149af45-e709-43c4-b305-f3e3913ffe1e', 'สหกิจศึกษา / ฝึกงาน')
  ,('e778cf37-7e03-4195-a52d-ec05cd67d93a', 'พัฒนาตนเอง / ผลงานวิชาการ')
  ,('6e8167a8-ce30-4245-9f30-3c2ea9986031', 'จัดอบรม / กิจกรรม')
  ,('26ea3cb9-8b4a-4fdc-b859-334bd190f39a', 'สหกิจศึกษา / ฝึกงาน')
  ,('3c11ddde-aeda-4bc9-94fc-f6a005c72f85', 'งานข้อสอบ')
  ,('11392923-3d18-4559-93dc-f04c46a18c9b', 'งานข้อสอบ')
  ,('2921fb55-2811-4a0c-a228-19c0dc851551', 'งานทะเบียนนิสิต')
  ,('83577f63-7d59-41fc-af7c-c7d3c83e10b1', 'งานข้อสอบ')
  ,('a840a8f3-cfa9-4fa0-8d5e-4ade9b1923e5', 'งานข้อสอบ')
  ,('caf4a181-d9e9-4bee-9511-792d3ee2361e', 'งานข้อสอบ')
  ,('f2956567-1cd2-4e22-827a-83e828bb1734', 'งานข้อสอบ')
  ,('5ca19d12-c309-45dd-bdaa-2c1814d0aeba', 'สหกิจศึกษา / ฝึกงาน')
  ,('44ccff71-5295-468e-97dd-86bf4b97fd05', 'จัดอบรม / กิจกรรม')
  ,('9294f7f4-e218-46ab-944f-9abd721a0952', 'สหกิจศึกษา / ฝึกงาน')
  ,('c5eda1dd-17be-440a-a95a-ae5168c003ca', 'งานหลักสูตร')
  ,('c0c9df40-a718-4ae2-97c0-3648218ffc65', 'งานหลักสูตร')
  ,('03e37d94-b7be-48f5-94f1-4711ceef5bfd', 'งานหลักสูตร')
  ,('62dc6e79-001a-463a-b433-82106553ad9b', 'งานหลักสูตร')
  ,('725ecae0-51ae-4ecf-801b-0cbc846561f1', 'งานหลักสูตร')
  ,('72a2df4a-6f4c-4af1-963f-162776f69b88', 'งานทะเบียนนิสิต')
  ,('a80a1ca6-642b-471d-b0dd-af1283bdb3cb', 'งานทะเบียนนิสิต')
  ,('ac63b0bc-8eca-4543-a0cf-bc589a4d0d26', 'งานหลักสูตร')
  ,('88c7d4ec-53dc-4930-81ca-e38844bd3ec9', 'สหกิจศึกษา / ฝึกงาน')
  ,('8de3d33d-ef77-4534-b342-985858c4280b', 'โครงการวิจัย / บริการวิชาการ')
  ,('a0d4bff0-bd5e-4e32-9b77-d18177f3fdf0', 'งานทะเบียนนิสิต')
  ,('9fd85954-49d2-46f8-982c-f53de29fd78c', 'งานทะเบียนนิสิต')
  ,('0ed183bf-9e73-4707-8cab-f8082bdb53a9', 'งานบัณฑิตศึกษา / วิทยานิพนธ์')
  ,('9bae65c8-0a7c-4ccd-93af-6050bfde82af', 'งานข้อสอบ')
  ,('2d12a189-ac06-49cc-85cb-c27c05fa784d', 'งานบัณฑิตศึกษา / วิทยานิพนธ์')
  ,('0cbb8153-74de-4a09-bc8b-ee9a6f5f998d', 'จัดอบรม / กิจกรรม')
  ,('a613b877-9ca2-4884-8f20-719e32dcb1fe', 'งานบัณฑิตศึกษา / วิทยานิพนธ์')
  ,('eebfd4c3-6ee8-4d32-ab70-c0e6ee50b8df', 'งานข้อสอบ')
  ,('953e7d19-e175-4551-9180-19ddb987c877', 'งานบัณฑิตศึกษา / วิทยานิพนธ์')
  ,('967080e0-61e6-4024-87bd-fa15e54e1d73', 'งานข้อสอบ')
  ,('efdbbfcb-4e3d-4e93-badf-3d124c6e1614', 'พัฒนาตนเอง / ผลงานวิชาการ')
  ,('dfdafbdd-30e9-4f5b-8378-43a68d7b37a0', 'การประชุม')
  ,('c3c86db8-8d40-488f-bbaf-df31e27a2856', 'การประชุม')
  ,('ad1940ec-a8f8-4c45-9f5a-897ac878d66e', 'งานปฏิบัติการ (Lab)')
  ,('7e72d035-8c9f-426c-9292-7cee06322ae1', 'จัดอบรม / กิจกรรม')
  ,('06e61e9b-edee-47af-abee-5e52ebc3c4cd', 'จัดอบรม / กิจกรรม')
  ,('768100f8-5dd5-41e9-acdc-760c56828870', 'จัดอบรม / กิจกรรม')
  ,('5f7674c2-8e9d-4ad7-9b8d-ffe45cb6a587', 'งานปฏิบัติการ (Lab)')
  ,('fe3a6d99-4792-4aa7-a916-b200905c3fee', 'การประชุม')
  ,('efe0872b-2dfc-4a1b-a4e4-0c57c64a10a9', 'งานปฏิบัติการ (Lab)')
  ,('8ecd1832-feb5-48d0-82fb-7139a3ee286d', 'การประชุม')
  ,('e0b6b85a-2406-41b9-8d35-c043ec0f3853', 'งานปฏิบัติการ (Lab)')
  ,('323b0168-edef-414d-90b2-5dd777f0d91c', 'งานทะเบียนนิสิต')
  ,('a6db9b75-6839-4d2c-89bf-7be532b1bb88', 'ให้คำปรึกษา')
  ,('b3d19bac-165c-4538-83cb-fa65b2b4c490', 'งานทะเบียนนิสิต')
  ,('8cb26ff4-0d45-4949-8015-7d5b143e0ff9', 'งานทะเบียนนิสิต')
  ,('324d3d0c-0439-4c74-b4b2-1d851a422d43', 'ให้คำปรึกษา')
  ,('5890726e-a556-45e9-bc90-be7a1faf0142', 'ให้คำปรึกษา')
  ,('b6f9dfac-12d6-45df-a7fd-24dd6f443928', 'สหกิจศึกษา / ฝึกงาน')
  ,('c0a12771-a556-402f-b4c7-28621e5f4600', 'เดินทางไปปฏิบัติงาน')
  ,('3fdc93b2-3e2b-4b64-a223-739c4f8e7c0f', 'พัฒนาตนเอง / ผลงานวิชาการ')
  ,('3ef8c5c9-8751-43e3-996a-e3ba257c3f6e', 'โครงการวิจัย / บริการวิชาการ')
  ,('3f1c500c-7839-4b55-bdd5-a2c4f24775c6', 'งานบัณฑิตศึกษา / วิทยานิพนธ์')
  ,('dbdfa978-3d06-42fe-aa62-a323dfdf4608', 'งานทะเบียนนิสิต')
  ,('6251a3f4-71f5-4f9f-93e3-3a4bd24e4310', 'งานข้อสอบ')
  ,('f7c2aad4-da37-49a8-9e89-9756e8b56a54', 'งานข้อสอบ')
  ,('45e9b929-7e4e-45be-8166-aa6d57168c1a', 'งานข้อสอบ')
  ,('696fefaa-d92d-4fb3-b9ae-9818d9cbbe18', 'งานข้อสอบ')
  ,('12906dff-df74-4b11-a5a9-0b7504f4ad35', 'งานข้อสอบ')
  ,('0bab7c54-2d83-41ed-be50-e39301e1993e', 'โครงการวิจัย / บริการวิชาการ')
  ,('1cf41b43-e8c6-4183-a441-8daa9c6d1f89', 'โครงการวิจัย / บริการวิชาการ')
  ,('5bc4352c-a837-432d-a5cc-538d49562b20', 'บันทึกข้อความ')
  ,('60ea024a-a0f8-4e7c-931c-97ebe36d157f', 'บันทึกข้อความ')
  ,('5d0a8e4c-824a-4604-a7e2-e39a6164c896', 'บันทึกข้อความ')
  ,('ee52f255-9584-467d-9606-b42ec62fccf7', 'เดินทางไปปฏิบัติงาน')
  ,('c72035ff-9046-4a7a-8897-545ede24c1cb', 'งานทะเบียนนิสิต')
  ,('42e0d628-88a8-492d-9648-24a3d7426058', 'งานทะเบียนนิสิต')
  ,('3ef17e7c-07e8-4c6e-ad0f-7192130830fc', 'งานทะเบียนนิสิต')
  ,('a4f19c28-b481-4414-87a2-d14f74411473', 'งานทะเบียนนิสิต')
  ,('9524aa2d-5b23-4d7a-9700-00cc17ab115e', 'งานข้อสอบ')
  ,('10df097f-c4f0-4d0d-bb86-5901c518b5d4', 'งานทะเบียนนิสิต')
  ,('b912720b-7979-4c46-a57f-9bbfd48ad62a', 'งานข้อสอบ')
  ,('3e32b70f-7f1d-4af5-9c1a-df417dc3fa45', 'งานข้อสอบ')
  ,('75027778-5cc9-408a-b029-7c710990b509', 'งานข้อสอบ')
  ,('85d05131-0135-4b28-8ae6-115f8515c1e6', 'งานข้อสอบ')
  ,('cf16236c-1987-4598-b2be-9280cacbabbe', 'งานข้อสอบ')
  ,('6200b284-a4fe-4fd4-94ba-41fa9737caa0', 'การประชุม')
  ,('8839f9a1-623f-41d6-bac0-43ce3921acc7', 'งานบัณฑิตศึกษา / วิทยานิพนธ์')
  ,('a09b23c5-eda9-43a6-b00c-6d80858977eb', 'งานทะเบียนนิสิต')
  ,('6ba531b2-6349-4f76-b8b0-c2f9bb5df0c4', 'งานทะเบียนนิสิต')
  ,('6b964500-c618-4704-995f-460aede0c744', 'จัดอบรม / กิจกรรม')
  ,('bc3b5018-88cc-43ed-a451-90c384bdc171', 'งานทะเบียนนิสิต')
  ,('b5786c29-6855-4c25-876d-6d700e2bc45e', 'จัดอบรม / กิจกรรม')
  ,('b75d8390-d592-44cc-8c02-85c7cd9e4f92', 'บันทึกข้อความ')
  ,('1b790914-c953-4f50-a456-7a337f649fb9', 'งานปฏิบัติการ (Lab)')
  ,('2896c388-828d-4c2a-a803-f375a69c6193', 'จัดอบรม / กิจกรรม')
  ,('3090a229-557d-404d-9de7-cf8348b13200', 'งานปฏิบัติการ (Lab)')
  ,('fb9ec4cf-8b53-4858-9265-67ebd9799c88', 'งานทะเบียนนิสิต')
  ,('0e18d422-6006-43ff-bd65-5476d093efde', 'พัฒนาตนเอง / ผลงานวิชาการ')
  ,('0eebb824-4d19-4a0a-8bc1-7588530ae0b4', 'งานทะเบียนนิสิต')
  ,('3e2927f6-416a-4e12-978f-de41d34bcd81', 'พัฒนาตนเอง / ผลงานวิชาการ')
  ,('6c856860-3e79-4aed-bdb6-b1521f137419', 'งานทะเบียนนิสิต')
  ,('bc710591-43bc-4d29-9f2d-f9edb51ba365', 'งานทะเบียนนิสิต')
  ,('f385a2aa-bc7c-4de3-80e7-d6057f0ea58a', 'ให้คำปรึกษา')
  ,('3b2790d6-37bf-411f-b83b-054d51128c9c', 'งานประสานงาน')
  ,('6ff295e1-facb-4f20-bf5c-bb3febc8bfa4', 'สหกิจศึกษา / ฝึกงาน')
  ,('dcdee5cd-6ad3-422f-bdf4-4f3d89f075c8', 'จัดอบรม / กิจกรรม')
  ,('58b0a01d-0415-4eab-8652-4ce54ed7a458', 'งานข้อสอบ')
  ,('17028cca-ac72-4caf-b18f-84790a4fdda4', 'ให้คำปรึกษา')
  ,('9ea94ec9-7e42-45e3-9cc1-769938c0ac9d', 'จัดอบรม / กิจกรรม')
  ,('81f89b44-3c81-4b1a-b53e-78147ed7894e', 'งานปฏิบัติการ (Lab)')
  ,('44be7baa-6559-45d4-88e4-6985543a4c6c', 'งานทะเบียนนิสิต')
  ,('dce0ad37-6ab0-468b-91a5-3d41752eb471', 'สหกิจศึกษา / ฝึกงาน')
  ,('cc664974-8cd5-42d0-a292-1920f474a277', 'งานบัณฑิตศึกษา / วิทยานิพนธ์')
  ,('11fa7db6-fdba-48ef-8e99-dad005aebb9d', 'จัดอบรม / กิจกรรม')
  ,('60f6fb49-5b26-4290-8de0-883dca521767', 'งานบัณฑิตศึกษา / วิทยานิพนธ์')
  ,('f0f2b2f7-667b-448c-ba1c-92f3365876fc', 'งานทะเบียนนิสิต')
  ,('dbb27d69-8fe5-45f7-8716-050058bfd4d3', 'งานทะเบียนนิสิต')
  ,('5845c75b-48a6-4532-8d12-10236daa185f', 'งานทะเบียนนิสิต')
  ,('24039d95-226e-4042-b99d-7c04ec38bda1', 'งานทะเบียนนิสิต')
  ,('475b686a-a15e-44ac-b6f3-b7dd049b5d2c', 'งานทะเบียนนิสิต')
  ,('5a640fe7-76e6-4e63-84a0-20bf480b8ca3', 'งานทะเบียนนิสิต')
  ,('b3a3569f-0892-40c8-bf0f-c5a3426b55d3', 'งานทะเบียนนิสิต')
  ,('e0883926-e945-4691-83b4-9318d1d80094', 'งานทะเบียนนิสิต')
  ,('022e6ecd-10b6-4278-9244-b70bad7f7c0f', 'งานปฏิบัติการ (Lab)')
  ,('15c8657c-7738-4c39-b1a3-709f6f361037', 'สหกิจศึกษา / ฝึกงาน')
  ,('d56827ef-1fee-4730-89a1-b883166b0e7b', 'งานทะเบียนนิสิต')
  ,('11785695-afea-4087-b0bc-6015ff03ed1a', 'งานทะเบียนนิสิต')
  ,('9381f8a4-1b2a-47c8-b8f9-545fee57dcd7', 'ให้คำปรึกษา')
  ,('9ef7594a-880b-4bcd-a5d9-957d0d3e71fb', 'ให้คำปรึกษา')
  ,('3a529268-b025-4f70-a957-7eb17e138021', 'บันทึกข้อความ')
  ,('970128fc-ada7-4b60-ba12-4e01855fe974', 'ให้คำปรึกษา')
  ,('6e6e814a-46ea-4d7e-8bb4-1acb3d2a1e4c', 'งานทะเบียนนิสิต')
  ,('43c85c70-d413-4cc0-b152-6174daaa0d82', 'โครงการวิจัย / บริการวิชาการ')
  ,('7edd4020-b35a-459d-a218-aa7c544213a5', 'จัดอบรม / กิจกรรม')
  ,('7e424086-8c8d-4be5-9e71-11b6a5c45a74', 'งานปฏิบัติการ (Lab)')
  ,('7599c1ab-078c-4b27-a8b0-48ec01eddad3', 'งานปฏิบัติการ (Lab)')
  ,('d02ff383-0b7a-4e1d-8080-41673dd1972f', 'งานบัณฑิตศึกษา / วิทยานิพนธ์')
  ,('cd238cb5-16ed-47ae-a28c-2151ca2b7a8a', 'งานบัณฑิตศึกษา / วิทยานิพนธ์')
  ,('4c0dffc6-00ce-478c-a732-21950e5aa8d5', 'งานทะเบียนนิสิต')
  ,('630f0593-2092-4702-986f-075594e0e531', 'ให้คำปรึกษา')
  ,('6013bc34-8875-4930-bb75-d011bb98ca92', 'สหกิจศึกษา / ฝึกงาน')
  ,('2bd55ee1-5f79-460e-b63d-b58b27cf5250', 'งานทะเบียนนิสิต')
  ,('2f11e1f7-b16c-4f26-964e-318bcee27b4f', 'งานทะเบียนนิสิต')
  ,('0136bf90-7f88-4a43-8cd9-719f385b6812', 'สหกิจศึกษา / ฝึกงาน')
  ,('31433d02-d2ab-49ac-9d27-56e1688aaeb0', 'ขออนุมัติงบประมาณ')
  ,('10231a07-6b6e-47fc-bdde-254e8961037c', 'ขออนุมัติงบประมาณ')
  ,('4e6e5aed-a9a2-4486-8f8f-de79775583ba', 'ขออนุมัติงบประมาณ')
  ,('94a0f4c7-8e5a-4a3e-813b-8c3cdac4955b', 'ขออนุมัติงบประมาณ')
  ,('ac250258-2402-4b6d-ad22-585c3e9c9c71', 'ขออนุมัติงบประมาณ')
  ,('e5812bed-04b7-4b12-b751-cdcd8155bbc6', 'ขออนุมัติงบประมาณ')
  ,('eca236a1-44c2-4333-b26a-e756456035ee', 'ขออนุมัติงบประมาณ')
  ,('b7b0cd87-b5c4-4fc5-97cd-0b1954f70709', 'จัดอบรม / กิจกรรม')
  ,('c0913b10-2c67-41a2-9d17-ba2c5974982a', 'สหกิจศึกษา / ฝึกงาน')
  ,('bcbdbc43-98b0-473f-9c0b-4d5e15595d5d', 'จัดอบรม / กิจกรรม')
  ,('e47a7534-ffd9-453d-889c-0f64d845688b', 'สหกิจศึกษา / ฝึกงาน')
  ,('1eae7ed2-b610-459f-962d-cf131e23c99e', 'งานประสานงาน')
  ,('763a70d4-254b-4311-ba18-89e64f7bd3d9', 'จัดอบรม / กิจกรรม')
  ,('5c534eda-185d-4562-8eec-dc5aed72ddcf', 'จัดอบรม / กิจกรรม')
  ,('895ea7f6-cf0f-49fd-b198-24c0266e686e', 'เดินทางไปปฏิบัติงาน')
  ,('483ed028-54b4-44b6-b11e-ef1318ada1f5', 'สหกิจศึกษา / ฝึกงาน')
  ,('039b55ed-bf0c-4ee5-8890-3788cba4985f', 'เดินทางไปปฏิบัติงาน')
  ,('15416553-3ff9-416c-bde7-b7de49754d4e', 'เดินทางไปปฏิบัติงาน')
  ,('bbe82455-4c4f-4901-b378-57f2f292fb5d', 'การประชุม')
  ,('4ed87e8a-1d90-4d6e-bf9d-f6f923621917', 'สหกิจศึกษา / ฝึกงาน')
  ,('df6fe5ff-49a2-4d90-8dd5-091a9cda3536', 'งานหลักสูตร')
  ,('1d23fed2-0dfa-485e-8805-18095ab4cf2d', 'งานข้อสอบ')
  ,('2b41dc37-b85b-44be-b9ad-5a976bbeb9d7', 'งานประสานงาน')
  ,('48fdb1a6-06ed-40a0-b5e1-18ec03470077', 'ขออนุมัติงบประมาณ')
  ,('b1336b24-4172-4c53-b17a-6f1f83ef2d75', 'เดินทางไปปฏิบัติงาน')
  ,('ed62eb7f-4aa3-4f21-940c-f6e5159979dc', 'การประชุม')
  ,('6c0476dc-29ae-41bb-95c9-28b611eeec2f', 'บันทึกข้อความ')
  ,('92a5d007-3f4d-494a-8d49-7c1731932425', 'งานหลักสูตร')
  ,('ffebd578-e8d9-48ba-9519-065086b5f653', 'ให้คำปรึกษา')
  ,('ee3dee52-fe2d-4932-8719-6a2c2f5ad70d', 'งานบัณฑิตศึกษา / วิทยานิพนธ์')
  ,('02b96d24-90de-492d-94a3-1fa51e2d4a54', 'ให้คำปรึกษา')
  ,('e336ba7f-fc42-4246-8054-a319c20b1b10', 'สหกิจศึกษา / ฝึกงาน')
  ,('7ae4efaf-7e11-4219-b4d6-485f5476c521', 'งานปฏิบัติการ (Lab)')
  ,('54d925b6-87c9-4599-a7c1-e0e1b8a53d02', 'ให้คำปรึกษา')
  ,('0e3b0b35-b0cf-4d52-8651-82897a3d6525', 'พัฒนาตนเอง / ผลงานวิชาการ')
) as v(task_id, preset_name)
join public.task_title_presets p on lower(p.name) = lower(v.preset_name)
where t.id = v.task_id::uuid
  and t.title_preset_id is null
  and (p.unit_id is null or p.unit_id = (select o.unit_id from public.profiles o where o.id = t.owner_id));

alter table public.tasks enable trigger tasks_log_activity;
alter table public.tasks enable trigger tasks_set_updated_at;

-- ---------------------------------------------------------------------------
-- 5. save_board_changes: also saves title_preset_id (BR-63). Same as
--    20261124031229_duration_required_only_direct.sql otherwise.
--    - key absent (a page opened before this release) -> the stored value is kept
--    - a preset removed meanwhile -> saved as empty ("ไม่ระบุ")
--    - a newly chosen preset must be shared or of the board owner's unit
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

    -- BR-57: minutes worked, only while done; required when a task is created in done.
    v_duration := case when v_status = 'done' then nullif(v_item ->> 'duration_minutes', '')::integer end;
    if v_op = 'create' and v_status = 'done' and v_duration is null
       and (v_item -> 'moves' -> 0 ->> 'from') is null
       and coalesce(v_item -> 'moves' -> 0 ->> 'to', 'done') = 'done' then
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

-- ---------------------------------------------------------------------------
-- 6. admin_restore: presets keep their id and unit, and tasks keep their preset
--    (mapped like categories). Same as 20261123144831_admin_restore_reviews.sql otherwise.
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
                                  title_preset_id)
        values ((r ->> 'id')::uuid, (r ->> 'owner_id')::uuid, r ->> 'title', r ->> 'description', r ->> 'status',
                coalesce(v_map ->> (r ->> 'category_id'), r ->> 'category_id')::uuid,
                (r ->> 'priority')::smallint, (r ->> 'year')::smallint, (r ->> 'due_date')::date,
                (r ->> 'progress')::smallint, coalesce((r ->> 'position')::numeric, 0),
                (r ->> 'carried_from_year')::smallint, (r ->> 'started_at')::timestamptz,
                (r ->> 'completed_at')::timestamptz, coalesce((r ->> 'version')::int, 1),
                coalesce((r ->> 'is_deleted')::boolean, false),
                coalesce((r ->> 'created_at')::timestamptz, now()), coalesce((r ->> 'updated_at')::timestamptz, now()),
                (r ->> 'duration_minutes')::integer,
                (v_tp_map ->> (r ->> 'title_preset_id'))::uuid); -- unknown preset -> ไม่ระบุ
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
