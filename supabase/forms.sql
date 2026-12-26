-- قسم «النماذج»: سجل النماذج الصادرة (إقرارات وتعهدات وقرارات فصل)، ودالة تنفيذ أثر قرار الفصل على سجل الطالب.
-- يضيف فقط: جدولًا ودوالَّ ومشغّلًا، ولا يغيّر أي بيانات أو جداول قائمة، وإعادة تشغيله آمنة.
-- شغّله مرة في محرر SQL في Supabase بعد student_leaves.sql و student_suspensions.sql و student_expulsion.sql و staff_perms.sql،
-- ثم أعد تشغيل audit_log.sql و auto_backup.sql.
begin;

do $$ begin
  if to_regprocedure('public.expel_student(uuid, date, text)') is null or to_regprocedure('public.my_role()') is null
     or not exists (select 1 from information_schema.columns where table_schema = 'public' and table_name = 'student_leaves' and column_name = 'kind') then
    raise exception 'شغّل student_leaves.sql و student_suspensions.sql و student_expulsion.sql و staff_perms.sql أولًا، ثم أعد تشغيل هذا الملف';
  end if;
end $$;

create table if not exists public.form_records (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('no_transfer', 'return_pledge', 'suspend_week', 'dismissal', 'responsibility')),
  student_id uuid references public.students (id) on delete set null,
  student_name text not null default '',             -- يبقى إن حُذف الطالب
  class_name text not null default '',               -- صفه وقت الإصدار
  issued_on date not null,
  data jsonb not null default '{}' check (jsonb_typeof(data) = 'object'),
  status text not null,
  status_date date,                                  -- تاريخ التوقيع أو التسليم
  notes text not null default '',
  effect_at timestamptz,                             -- متى نُفّذ أثره على سجل الطالب
  leave_id uuid,                                     -- سجل الفصل المؤقت، بلا مفتاح أجنبي كي لا يتعثر حذفه
  voided_at timestamptz,                             -- قرار لم يُنفَّذ ثم تغيّرت حالة الطالب
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint form_records_status_check check (case kind
    when 'no_transfer' then status in ('بانتظار التوقيع', 'تم التوقيع', 'مرفوض')
    when 'return_pledge' then status in ('تحت الملاحظة', 'ملتزم', 'إنذار نهائي', 'مخالف / فصل نهائي')
    when 'suspend_week' then status in ('قيد الانتظار', 'نعم', 'لا')
    when 'dismissal' then status in ('قيد الإبلاغ', 'تم الإبلاغ وتسليم النسخة', 'لم يحضر ولي الأمر')
    when 'responsibility' then status in ('بانتظار التوقيع', 'تم التوقيع والتسليم', 'مرفوض / يحتاج مراجعة')
    else false end)
);
create index if not exists form_records_kind_idx on public.form_records (kind, issued_on);
create index if not exists form_records_student_idx on public.form_records (student_id);

-- 'edit': مدير النظام والمسجّل ومن مُنح الشاشة (my_role)؛ 'view': المدير عدا المشرف العام والجهة المشرفة
create or replace function public.forms_role() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select case
      when public.my_role() in ('superadmin', 'registrar') then 'edit'
      when public.my_role() = 'manager' and not coalesce((to_jsonb(p) ->> 'read_only')::boolean, false)
        and coalesce(to_jsonb(p) ->> 'role_title', '') <> 'general_supervisor' then 'view'
      else '' end
    from public.profiles p where p.id = auth.uid()), '')
$$;
revoke execute on function public.forms_role() from public, anon;
grant execute on function public.forms_role() to authenticated;

create or replace function public.form_records_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- الاستعادة من نسخة احتياطية تُدخل السجل كما كان (forms_restore وحدها تضبط هذا)
  if coalesce(current_setting('forms.restore', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    new.created_by_name := coalesce((select nullif(full_name, '') from public.profiles where id = auth.uid()), '');
    select s.full_name, s.class_name into new.student_name, new.class_name from public.students s where s.id = new.student_id;
    new.student_name := coalesce(new.student_name, '');
    new.class_name := coalesce(new.class_name, '');
    new.effect_at := null; new.leave_id := null; new.voided_at := null;
  elsif new.student_id is null and old.student_id is not null then
    return new;   -- حذف الطالب: لا يُعدّ تعديلًا للنموذج
  end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;
revoke all on function public.form_records_stamp() from public, anon, authenticated;
drop trigger if exists form_records_stamp on public.form_records;
create trigger form_records_stamp before insert or update on public.form_records for each row execute function public.form_records_stamp();

alter table public.form_records enable row level security;
revoke all on public.form_records from anon, authenticated;
grant select, delete on public.form_records to authenticated;
grant insert (kind, student_id, issued_on, data, status, status_date, notes),
  update (issued_on, data, status, status_date, notes) on public.form_records to authenticated;

drop policy if exists form_records_read on public.form_records;
create policy form_records_read on public.form_records for select to authenticated using (public.forms_role() <> '');
drop policy if exists form_records_add on public.form_records;
create policy form_records_add on public.form_records for insert to authenticated with check (public.forms_role() = 'edit');
drop policy if exists form_records_edit on public.form_records;
create policy form_records_edit on public.form_records for update to authenticated
  using (public.forms_role() = 'edit') with check (public.forms_role() = 'edit');
drop policy if exists form_records_remove on public.form_records;
create policy form_records_remove on public.form_records for delete to authenticated using (public.forms_role() = 'edit');

-- قرار فصل نهائي لم يُنفَّذ يخص حالة الطالب وقت إصداره: إن تغيّرت من غيره أُلغي، كي لا يُنفَّذ بعد أشهر
create or replace function public.form_records_void() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  update public.form_records set voided_at = now()
  where student_id = new.id and kind = 'dismissal' and effect_at is null and voided_at is null;
  return null;
end $$;
revoke all on function public.form_records_void() from public, anon, authenticated;
drop trigger if exists form_records_void on public.students;
create trigger form_records_void after update of status on public.students
  for each row when (old.status is distinct from new.status) execute function public.form_records_void();

-- أثر القرار على سجل الطالب، مرة واحدة. ترجع: leave | expelled | done (نُفّذ من قبل) | void (أُلغي) | none (لا أثر)
create or replace function public.form_apply(p_id uuid, p_seen timestamptz) returns text
language plpgsql security definer set search_path = public as $$
declare r public.form_records; st text; a date; b date; lid uuid; why text;
begin
  if public.forms_role() <> 'edit' then raise exception 'غير مصرح'; end if;
  select * into r from public.form_records where id = p_id for update;
  if not found then raise exception 'هذا السجل محذوف. حدّث الصفحة.'; end if;
  if r.kind not in ('suspend_week', 'dismissal') then return 'none'; end if;
  if r.effect_at is not null then return 'done'; end if;
  if r.voided_at is not null then return 'void'; end if;
  if r.student_id is null then raise exception 'الطالب حُذف من السجلات'; end if;
  -- يُنفَّذ القرار كما عُرض على من أكّده، لا كما صار بعده
  if r.updated_at is distinct from p_seen then raise exception 'تغيّر السجل بعد أن عُرض عليك. راجعه ثم نفّذ.'; end if;
  select status into st from public.students where id = r.student_id for update;
  a := nullif(r.data ->> 'from_day', '')::date;
  why := btrim(coalesce(r.data ->> 'reasons', ''));
  if a is null then raise exception 'حدّد تاريخ الفصل أولًا'; end if;
  if r.kind = 'suspend_week' then
    b := nullif(r.data ->> 'to_day', '')::date;
    if b is null or b < a then raise exception 'حدّد مدة الفصل أولًا'; end if;
    if st not in ('final', 'reserve') then raise exception 'الفصل المؤقت لطالب مسجَّل (نهائي أو احتياط) فقط'; end if;
    insert into public.student_leaves (student_id, kind, from_day, to_day, reason, created_by)
    values (r.student_id, 'suspension', a, b, why, coalesce((select nullif(full_name, '') from public.profiles where id = auth.uid()), ''))
    returning id into lid;
    update public.form_records set effect_at = now(), leave_id = lid where id = p_id;
    return 'leave';
  end if;
  if a > (now() at time zone 'Africa/Cairo')::date then raise exception 'لم يحل تاريخ بدء الفصل بعد'; end if;
  -- قبل تغيير الحالة، كي لا يُلغي المشغّل هذا القرار نفسه
  update public.form_records set effect_at = now() where id = p_id;
  if st = 'expelled' then return 'none'; end if;
  perform public.expel_student(r.student_id, a, why);
  return 'expelled';
end $$;
revoke all on function public.form_apply(uuid, timestamptz) from public, anon;
grant execute on function public.form_apply(uuid, timestamptz) to authenticated;

-- استعادة من ملف النسخة: تُضاف السجلات الناقصة كما كانت، ولا يُمس سجل قائم
create or replace function public.forms_restore(p_table text, p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  -- دور الحساب من profiles لا my_role(): من مُنح الشاشة يعمل فيها ولا يستعيد نسخًا
  if coalesce((select role from public.profiles where id = auth.uid()), '') <> 'superadmin' then raise exception 'غير مصرح'; end if;
  if p_table <> 'form_records' then raise exception 'جدول غير مسموح'; end if;
  perform set_config('forms.restore', 'on', true);
  -- طالب حُذف بعد النسخة: يعود السجل باسمه وصفه دون ربط
  p_rows := (select coalesce(jsonb_agg(case when exists (select 1 from public.students s where s.id::text = r ->> 'student_id') then r else r - 'student_id' end), '[]'::jsonb)
    from jsonb_array_elements(p_rows) r);
  insert into public.form_records select * from jsonb_populate_recordset(null::public.form_records, p_rows) on conflict (id) do nothing;
  get diagnostics n = row_count;
  perform set_config('forms.restore', 'off', true);
  return n;
end $$;
revoke all on function public.forms_restore(text, jsonb) from public, anon;
grant execute on function public.forms_restore(text, jsonb) to authenticated;

-- سجل التعديلات، إن كان مُجهَّزًا
do $$ begin
  if to_regprocedure('public.audit_row()') is not null then
    drop trigger if exists audit_row on public.form_records;
    create trigger audit_row after insert or update or delete on public.form_records for each row execute function public.audit_row('id');
  end if;
end $$;

commit;
