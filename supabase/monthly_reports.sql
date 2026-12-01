-- التقرير الشهري الشامل: ما لا يحسبه النظام ويُكتب لكل شهر (الإجازات الطارئة، التعميمات، الملاحظات، التقرير المالي،
-- ملاحظات الباصات، احتياجات المدرسة، والأرقام المعدَّلة يدويًا). الباقي يُحسب في الموقع وقت العرض.
-- يعدّله المدير العام، ويراه المدير. شغّل هذا الملف مرة في محرر SQL في Supabase. لا يغيّر أي بيانات موجودة.

create table if not exists public.monthly_reports (
  month text primary key check (month ~ '^\d{4}-\d{2}$'),  -- YYYY-MM
  data jsonb not null default '{}',
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.monthly_reports enable row level security;
revoke all on public.monthly_reports from anon;
grant select, insert, update, delete on public.monthly_reports to authenticated;

drop policy if exists monthly_reports_edit on public.monthly_reports;
create policy monthly_reports_edit on public.monthly_reports
  for all to authenticated
  using (public.my_role() = 'superadmin') with check (public.my_role() = 'superadmin');
drop policy if exists monthly_reports_read on public.monthly_reports;
create policy monthly_reports_read on public.monthly_reports
  for select to authenticated using (public.my_role() = 'manager');
