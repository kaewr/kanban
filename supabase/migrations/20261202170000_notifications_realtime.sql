-- FR-38 (v1.9.0, 2 Dec 2026): in-app notifications arrive at once. The bell subscribes to new
-- notifications rows through Supabase Realtime (postgres changes), which applies the existing
-- RLS policy notifications_select_own: each person receives only their own rows.
-- Publication change only: no table or data change. Safe to run again.

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'notifications'
  ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end;
$$;
