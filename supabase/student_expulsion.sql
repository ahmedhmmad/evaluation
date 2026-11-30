-- «مفصول»: الفصل النهائي للطالب، حالة تسجيل بجانب المبدئي والاحتياط والنهائي والمنقطع.
-- الطالب المفصول تسقط عنه صفة الطالب: يخرج من شعبته وباصه (يُحذف اشتراكه في المواصلات، ويُحفظ الباص في سجله)،
-- ومن كشوف الحضور وعدد الشعبة وكل ما يعدّ الطلاب (كلها تأخذ النهائي والاحتياط فقط)، ولا تُطلب منه رسوم بعده.
-- ما سُجِّل له في الحضور من يوم الفصل فما بعده يُحذف؛ وما قبله وإيصالاته تبقى كما هي.
-- لا يدخل «مفصول» ولا يخرج منها إلا من خلال الدالتين هنا:
--   expel_student   — المدير العام والمسجِّل (أصحاب الفصل المؤقت)
--   unexpel_student — إلغاء قرار الفصل: المدير العام فقط، ويعود تسجيلًا مبدئيًا بلا شعبة ولا باص يُراجَع ويُعتمد من جديد
-- شغّل هذا الملف مرة في محرر SQL في Supabase بعد student_dropout.sql. لا يغيّر بيانات موجودة.

alter table public.students drop constraint if exists students_status_check;
alter table public.students add constraint students_status_check
  check (status in ('pending', 'reserve', 'final', 'dropped', 'expelled'));

create or replace function public.expel_student(p_id uuid, p_from date, p_reason text) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x students; bus uuid; who text; d jsonb;
begin
  if coalesce(public.my_role(), '') not in ('superadmin', 'registrar') then
    raise exception 'الفصل النهائي للمدير العام والمسجِّل فقط';
  end if;
  if coalesce(trim(p_reason), '') = '' then raise exception 'اكتب سبب الفصل'; end if;
  if p_from is null then raise exception 'اختر تاريخ الفصل'; end if;
  select * into x from students where id = p_id for update;
  if x.id is null then raise exception 'الطالب غير موجود'; end if;
  if x.status not in ('final', 'reserve') then raise exception 'الفصل النهائي لطالب مسجَّل (نهائي أو احتياط) فقط'; end if;
  select group_id into bus from transport_members where student_id = p_id;
  select coalesce(nullif(full_name, ''), email, '') into who from profiles where id = auth.uid();
  d := coalesce(x.details, '{}'::jsonb) || jsonb_build_object('expulsion', jsonb_build_object(
         'at', now(), 'from', p_from, 'by', coalesce(who, ''), 'reason', trim(p_reason),
         'prev', x.status, 'cls', coalesce(x.class_name, ''), 'bus', coalesce(bus::text, '')));
  perform set_config('app.expel', '1', true);
  update students set status = 'expelled', class_name = '', finalized_at = null, details = d where id = p_id;
  delete from transport_members where student_id = p_id;
  delete from attendance where student_id = p_id and day >= p_from;
  return d;
end $$;

create or replace function public.unexpel_student(p_id uuid) returns jsonb
language plpgsql security definer set search_path = public as $$
declare x students; who text; d jsonb; e jsonb;
begin
  if coalesce(public.my_role(), '') <> 'superadmin' then raise exception 'إلغاء الفصل النهائي للمدير العام فقط'; end if;
  select * into x from students where id = p_id for update;
  if x.id is null or x.status <> 'expelled' then raise exception 'الطالب ليس مفصولًا'; end if;
  select coalesce(nullif(full_name, ''), email, '') into who from profiles where id = auth.uid();
  e := coalesce(x.details -> 'expulsion', '{}'::jsonb) || jsonb_build_object('undone_at', now(), 'undone_by', coalesce(who, ''));
  d := (coalesce(x.details, '{}'::jsonb) - 'expulsion')
       || jsonb_build_object('bus_wish', coalesce(e ->> 'bus', ''),
                             'expulsion_log', coalesce(x.details -> 'expulsion_log', '[]'::jsonb) || jsonb_build_array(e));
  perform set_config('app.expel', '1', true);
  update students set status = 'pending', details = d where id = p_id;
  return d;
end $$;

revoke all on function public.expel_student(uuid, date, text) from public, anon;
revoke all on function public.unexpel_student(uuid) from public, anon;
grant execute on function public.expel_student(uuid, date, text) to authenticated;
grant execute on function public.unexpel_student(uuid) to authenticated;

-- حارس: لا تُغيَّر الحالة إلى «مفصول» أو منها بتعديل مباشر من الموقع (محرر SQL بلا مستخدم مسموح له)
create or replace function public.students_expel_guard() returns trigger
language plpgsql security definer set search_path = public as $$
declare was boolean := false;
begin
  if tg_op = 'UPDATE' then was := old.status = 'expelled'; end if;
  if was = (new.status = 'expelled') then return new; end if;
  if auth.uid() is not null and coalesce(current_setting('app.expel', true), '') <> '1' then
    raise exception 'الفصل النهائي وإلغاؤه من شاشة «الفصل» في شئون الطلاب فقط';
  end if;
  return new;
end $$;

drop trigger if exists students_expel_guard on public.students;
create trigger students_expel_guard before insert or update of status on public.students
  for each row execute function public.students_expel_guard();
