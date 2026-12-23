-- Discipline register (سجل المخالفات / سجل الضبط): a student's violations and warnings with the date, the violation and the action taken.
-- Edited by the superadmin and the registrar; read by the manager and the supervisor.
-- Run this file once in the Supabase SQL Editor, after registrar.sql, manager.sql, attendance_supervisor.sql and parent_links.sql. It does not change existing data.
-- It also adds parent_discipline(), which shows the violations on the parent page (parent.html).

create table if not exists public.discipline_records (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null references public.students (id) on delete cascade,
  day date not null default current_date,
  kind text not null default 'violation' check (kind in ('violation', 'warning')),   -- مخالفة أو إنذار
  violation text not null default '',
  action text not null default '',
  created_by text not null default '',
  created_at timestamptz not null default now()
);
create index if not exists discipline_records_student_idx on public.discipline_records (student_id, day);
create index if not exists discipline_records_day_idx on public.discipline_records (day);

alter table public.discipline_records enable row level security;
revoke all on public.discipline_records from anon;
grant select, insert, update, delete on public.discipline_records to authenticated;

drop policy if exists discipline_edit on public.discipline_records;
create policy discipline_edit on public.discipline_records
  for all to authenticated
  using (public.my_role() in ('superadmin', 'registrar')) with check (public.my_role() in ('superadmin', 'registrar'));
drop policy if exists discipline_read on public.discipline_records;
create policy discipline_read on public.discipline_records
  for select to authenticated using (public.my_role() in ('manager', 'supervisor'));

-- ما يراه ولي الأمر (parent.html): مخالفات أبنائه وإنذاراتهم منذ بداية العام الدراسي (سبتمبر)، بلا اسم من سجّلها
create or replace function public.parent_discipline(p_token text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare
  k text; kids jsonb;
  y0 date := make_date(extract(year from (now() at time zone 'Africa/Cairo'))::int - case when extract(month from (now() at time zone 'Africa/Cairo')) < 9 then 1 else 0 end, 9, 1);
begin
  select guardian_key into k from parent_links where token = p_token and active;
  if k is null then return jsonb_build_object('error', 'غير مسموح'); end if;
  select coalesce(jsonb_agg(jsonb_build_object('name', s.full_name,
      'records', (select coalesce(jsonb_agg(jsonb_build_object('day', d.day, 'kind', d.kind, 'violation', d.violation, 'action', d.action) order by d.day desc, d.created_at desc), '[]'::jsonb)
                  from discipline_records d where d.student_id = s.id and d.day >= y0))), '[]'::jsonb)
  into kids from students s where s.status in ('final', 'reserve') and public.parent_key(s.details, s.phone, s.id) = k;
  return jsonb_build_object('kids', kids);
end $$;
revoke all on function public.parent_discipline(text) from public;
grant execute on function public.parent_discipline(text) to anon, authenticated;
