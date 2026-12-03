-- الكشف المالي الشهري (الإيرادات والمصروفات من واقع الفواتير): حركة واحدة لكل سطر (وارد أو منصرف) تُكتب لكل شهر،
-- ويحسب الموقع منها كشف الإيرادات والمصروفات التفصيلية وكشف الحركة بالرصيد التراكمي والملخص.
-- يعدّله المدير العام، ويراه المدير. شغّل هذا الملف مرة في محرر SQL في Supabase. لا يغيّر أي بيانات موجودة.

create table if not exists public.financial_reports (
  month text primary key check (month ~ '^\d{4}-\d{2}$'),  -- YYYY-MM
  data jsonb not null default '{}',
  updated_by text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.financial_reports enable row level security;
revoke all on public.financial_reports from anon;
grant select, insert, update, delete on public.financial_reports to authenticated;

drop policy if exists financial_reports_edit on public.financial_reports;
create policy financial_reports_edit on public.financial_reports
  for all to authenticated
  using (public.my_role() = 'superadmin') with check (public.my_role() = 'superadmin');
drop policy if exists financial_reports_read on public.financial_reports;
create policy financial_reports_read on public.financial_reports
  for select to authenticated using (public.my_role() = 'manager');
