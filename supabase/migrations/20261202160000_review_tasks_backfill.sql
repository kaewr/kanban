-- FR-37 backfill (approved 2 Dec 2026): review tasks for reviews made before v1.8.0, following the
-- same rules as the live triggers (20261202150000_review_tasks.sql):
--   - the reviewer approved               -> "ตรวจ: <title>" in done, finished when approved
--   - not approved, reviewer still the latest one asked:
--       owner finished the task            -> done, finished when the owner finished it
--       task still open (not deleted)      -> in_progress (the review goes on)
--   - replaced by another reviewer, or task deleted, without approval -> nothing
-- A request the owner withdrew (moved the task on themselves) still counts, as live: the review
-- task was created when it was requested and follows the task.
-- INSERT ONLY: new tasks and their task_history rows. No existing row is changed. Minutes are
-- left empty (shown as 0). Re-running inserts nothing (a live review task already exists).

with pairs as (
  select r.task_id,
         r.reviewer_id,
         min(r.requested_at) as first_at,
         max(r.decided_at) filter (where r.status = 'approved') as approved_at
  from public.task_reviews r
  group by r.task_id, r.reviewer_id
),
latest as (
  select distinct on (r.task_id) r.task_id, r.reviewer_id
  from public.task_reviews r
  order by r.task_id, r.requested_at desc, r.id desc
),
plan as (
  select p.task_id,
         p.reviewer_id,
         p.first_at,
         case
           when p.approved_at is not null then 'done'
           when l.reviewer_id = p.reviewer_id and t.status = 'done' and not t.is_deleted then 'done'
           when l.reviewer_id = p.reviewer_id and t.status <> 'done' and not t.is_deleted then 'in_progress'
         end as status,
         case
           when p.approved_at is not null then p.approved_at
           when t.status = 'done' then coalesce(t.completed_at, now())
         end as done_at,
         t.title, t.category_id, t.priority, t.due_date, t.title_preset_id, t.document_url,
         o.display_name as owner_name
  from pairs p
  join public.tasks t on t.id = p.task_id
  join latest l on l.task_id = p.task_id
  join public.profiles rv on rv.id = p.reviewer_id
  left join public.profiles o on o.id = t.owner_id
  where not exists (
      select 1 from public.tasks m
      where m.review_of_task_id = p.task_id and m.owner_id = p.reviewer_id and not m.is_deleted
    )
),
rows as (
  select pl.*,
         public.board_year_of(pl.reviewer_id, coalesce(pl.done_at, pl.first_at)) as year
  from plan pl
  where pl.status is not null
),
numbered as (
  select r.*,
         coalesce((
           select max(t.position) from public.tasks t
           where t.owner_id = r.reviewer_id and t.year = r.year and t.status = r.status and not t.is_deleted
         ), 0)
         + 1024 * row_number() over (partition by r.reviewer_id, r.year, r.status order by coalesce(r.done_at, r.first_at), r.task_id)
           as position
  from rows r
),
inserted as (
  insert into public.tasks (owner_id, title, description, status, category_id, priority, year, due_date,
                            position, started_at, completed_at, title_preset_id, document_url, review_of_task_id)
  select n.reviewer_id, left('ตรวจ: ' || n.title, 200), 'ของ ' || coalesce(n.owner_name, '—'), n.status,
         n.category_id, n.priority, n.year, n.due_date, n.position, n.first_at,
         case when n.status = 'done' then greatest(n.done_at, n.first_at) end,
         n.title_preset_id, n.document_url, n.task_id
  from numbered n
  returning id, owner_id, status, started_at, completed_at
)
insert into public.task_history (task_id, from_status, to_status, changed_by, changed_at)
select i.id, null, 'in_progress', i.owner_id, i.started_at from inserted i
union all
select i.id, 'in_progress', 'done', i.owner_id, i.completed_at from inserted i where i.status = 'done';
