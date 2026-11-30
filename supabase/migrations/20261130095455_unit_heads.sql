-- FR-21 / BR-60 (30 Nov 2026): unit heads (role 'head').
-- A head reads and edits the boards of people in their own unit (like an admin, FR-11),
-- reads their leaves and dashboard numbers, and has no admin pages.
-- Additive: new role value, one helper, new permissive policies (the existing ones are
-- untouched, so nothing anyone could do before is taken away), one unit renamed.

-- ---------------------------------------------------------------------------
-- Role: 'head' joins 'user' and 'admin'. The check only gets wider, so every existing
-- row still passes.
-- ---------------------------------------------------------------------------
alter table public.profiles drop constraint profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('user', 'head', 'admin'));

-- ---------------------------------------------------------------------------
-- BR-60: is the caller the head of p_owner's unit?
-- security definer + empty search_path like is_admin(): policies on profiles cannot
-- read profiles under the caller's RLS without recursion.
-- Admin accounts are never managed by a head, even inside the same unit.
-- A head on the default password has no head rights (same rule as BR-59).
-- ---------------------------------------------------------------------------
create or replace function public.is_unit_head_of(p_owner uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.profiles h
    join public.profiles o on o.unit_id = h.unit_id
    where h.id = auth.uid()
      and h.role = 'head'
      and h.is_active
      and not h.must_change_password
      and h.unit_id is not null
      and o.id = p_owner
      and o.role <> 'admin'
  );
$$;

revoke execute on function public.is_unit_head_of(uuid) from public, anon;
grant execute on function public.is_unit_head_of(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- profiles: a head reads the profiles of their unit (board picker, dashboard people).
-- ---------------------------------------------------------------------------
create policy "profiles_select_unit_head"
  on public.profiles for select to authenticated
  using ((select public.is_unit_head_of(id)));

-- ---------------------------------------------------------------------------
-- tasks: read, create and update the unit's tasks (no DELETE grant exists; soft delete).
-- ---------------------------------------------------------------------------
create policy "tasks_select_unit_head"
  on public.tasks for select to authenticated
  using ((select public.is_unit_head_of(owner_id)));

create policy "tasks_insert_unit_head"
  on public.tasks for insert to authenticated
  with check ((select public.is_unit_head_of(owner_id)));

create policy "tasks_update_unit_head"
  on public.tasks for update to authenticated
  using ((select public.is_unit_head_of(owner_id)))
  with check ((select public.is_unit_head_of(owner_id)));

-- ---------------------------------------------------------------------------
-- task_history: read, and append moves as themselves (changed_by = caller).
-- ---------------------------------------------------------------------------
create policy "task_history_select_unit_head"
  on public.task_history for select to authenticated
  using (
    exists (
      select 1 from public.tasks t
      where t.id = task_history.task_id
        and (select public.is_unit_head_of(t.owner_id))
    )
  );

create policy "task_history_insert_unit_head"
  on public.task_history for insert to authenticated
  with check (
    changed_by = (select auth.uid())
    and exists (
      select 1 from public.tasks t
      where t.id = task_history.task_id
        and (select public.is_unit_head_of(t.owner_id))
    )
  );

-- ---------------------------------------------------------------------------
-- task_reviews: what save_board_changes does for an owner (read, open a clean request,
-- withdraw it). Decisions stay with the reviewer (review_decide()).
-- ---------------------------------------------------------------------------
create policy "task_reviews_select_unit_head"
  on public.task_reviews for select to authenticated
  using ((select public.is_unit_head_of(owner_id)));

create policy "task_reviews_insert_unit_head"
  on public.task_reviews for insert to authenticated
  with check (
    requested_by = (select auth.uid())
    and status = 'open'
    and comment is null and commented_at is null
    and decided_by is null and decided_at is null
    and (select public.is_unit_head_of(owner_id))
  );

create policy "task_reviews_withdraw_unit_head"
  on public.task_reviews for update to authenticated
  using (status = 'open' and (select public.is_unit_head_of(owner_id)))
  with check (status = 'withdrawn' and decided_by = (select auth.uid()));

-- ---------------------------------------------------------------------------
-- leaves: read only (dashboard leave table, leave calendar).
-- ---------------------------------------------------------------------------
create policy "leaves_select_unit_head"
  on public.leaves for select to authenticated
  using ((select public.is_unit_head_of(owner_id)));

-- ---------------------------------------------------------------------------
-- Unit name as the faculty uses it (approved 30 Nov 2026). People keep their unit:
-- profiles reference units by id.
-- ---------------------------------------------------------------------------
update public.units set name = 'งานบริหารทั่วไป'
where id = 'administration' and name = 'งานบริหาร';
