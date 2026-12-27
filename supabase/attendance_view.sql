-- صلاحية «الحضور والغياب: اطلاع وتقارير فقط» لحساب بعينه (معلم أو مرشد مثلًا)، دون تسجيل أو تعديل.
-- تُحفظ في profiles.att_view ولا يضعها إلا مدير النظام (قاعدة profiles_update). ليست ضمن perms عمدًا:
-- صلاحيات perms ترفع صاحبها إلى مدير النظام داخل الشاشة، وهذه قراءة فقط.
-- شغّله مرة في محرر SQL بعد students.sql و attendance.sql. يضيف فقط ولا يغيّر أي بيانات، وإعادة تشغيله آمنة.
begin;

alter table public.profiles add column if not exists att_view boolean not null default false;

create or replace function public.att_viewer() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce((select att_view and role <> 'pending' from public.profiles where id = auth.uid()), false)
$$;
revoke execute on function public.att_viewer() from public, anon;
grant execute on function public.att_viewer() to authenticated;

drop policy if exists students_att_view_read on public.students;
create policy students_att_view_read on public.students for select to authenticated using (public.att_viewer());

drop policy if exists attendance_att_view_read on public.attendance;
create policy attendance_att_view_read on public.attendance for select to authenticated using (public.att_viewer());

commit;
