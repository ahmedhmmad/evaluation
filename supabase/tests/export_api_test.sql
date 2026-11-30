-- اختبارات واجهة التصدير (supabase/migrations/20261130000000_export_api.sql ثم 20261130000001_export_hifz.sql).
-- تُشغَّل كاملة في محرر SQL في Supabase بعد تشغيل الـmigration. كلها داخل معاملة تُلغى في آخرها: لا تبقى أي بيانات.
-- النجاح: تظهر رسالة «كل الاختبارات نجحت». الفشل: يتوقف عند أول اختبار فاشل ويذكر اسمه.

begin;
set local search_path = public, extensions;

create function pg_temp.ok(cond boolean, what text) returns void language plpgsql as $$
begin if cond is not true then raise exception 'فشل: %', what; end if; end $$;

create function pg_temp.use_key(k text) returns void language sql as $$
  select set_config('request.headers', json_build_object('x-integration-key', k)::text, true)
$$;

-- يُرجع sqlstate الخطأ أو '' إن نجح الاستدعاء
create function pg_temp.state_of(q text) returns text language plpgsql as $$
begin execute q; return ''; exception when others then return sqlstate; end $$;

-- المفاتيح: كامل، وبلا نطاق الحضور، وملغى
insert into export.integration_keys (id, name, key_hash, scopes) values
  ('00000000-0000-4000-8000-0000000000a1', 'test-full', encode(digest('test-full', 'sha256'), 'hex'), array['teachers', 'programs', 'students', 'attendance', 'changes']),
  ('00000000-0000-4000-8000-0000000000a2', 'test-noatt', encode(digest('test-noatt', 'sha256'), 'hex'), array['students']),
  ('00000000-0000-4000-8000-0000000000a3', 'test-revoked', encode(digest('test-revoked', 'sha256'), 'hex'), array['students']);
-- (export_admin_revoke_key يفعل هذا بعد التحقق أن المستخدم مدير عام)
update export.integration_keys set active = false, revoked_at = now() where name = 'test-revoked';

-- ── 1. الحماية ──
select set_config('request.headers', '{}', true);
select pg_temp.ok(pg_temp.state_of('select public.export_ping()') = 'PT401', 'بلا مفتاح ← 401');
select pg_temp.use_key('wrong-key');
select pg_temp.ok(pg_temp.state_of('select public.export_ping()') = 'PT401', 'مفتاح خاطئ ← 401');
select pg_temp.use_key('test-revoked');
select pg_temp.ok(pg_temp.state_of('select public.export_students()') = 'PT403', 'مفتاح ملغى ← 403');
select pg_temp.use_key('test-noatt');
select pg_temp.ok(pg_temp.state_of($q$select public.export_attendance_daily(current_date, current_date)$q$) = 'PT403', 'بلا نطاق الحضور ← 403');
select pg_temp.ok(pg_temp.state_of('select public.export_students()') = '', 'نطاق الطلاب متاح لمفتاحه');

select pg_temp.use_key('test-full');
select pg_temp.ok((public.export_ping() ->> 'ok')::boolean and (public.export_ping() ->> 'schema_version')::int >= 1, 'ping');
select pg_temp.ok((select last_used_at is not null from export.integration_keys where name = 'test-full'), 'last_used_at يتحدث');
select pg_temp.ok((select count(*) from export.request_log where key_id = '00000000-0000-4000-8000-0000000000a1') = 2, 'الطلبات الناجحة تُسجَّل');

-- حد المعدل: 120 طلبًا في الدقيقة
insert into export.request_log (key_id, fn) select '00000000-0000-4000-8000-0000000000a2', 'ping' from generate_series(1, 120);
select pg_temp.use_key('test-noatt');
select pg_temp.ok(pg_temp.state_of('select public.export_ping()') = 'PT429', 'الطلب 121 في الدقيقة ← 429');

-- الصلاحيات: anon ينفّذ دوال الواجهة فقط، ولا يصل لجداول export
select pg_temp.ok(has_function_privilege('anon', 'public.export_students(timestamptz, int, text)', 'execute'), 'anon ينفّذ export_students');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.export_students(timestamptz, int, text)', 'execute'), 'authenticated لا ينفّذ export_students');
select pg_temp.ok(not has_function_privilege('anon', 'export.assert_key(text)', 'execute'), 'anon لا ينفّذ assert_key');
select pg_temp.ok(not has_function_privilege('anon', 'public.export_admin_create_key(text, text[])', 'execute'), 'anon لا يولّد مفاتيح');
select pg_temp.ok(not has_schema_privilege('anon', 'export', 'usage') and not has_schema_privilege('authenticated', 'export', 'usage'), 'مخطط export مغلق');
select pg_temp.ok(not has_table_privilege('anon', 'export.integration_keys', 'select'), 'لا قراءة لجدول المفاتيح');
-- RLS على الجداول الأصلية لم يتغير
select pg_temp.ok((select bool_and(relrowsecurity) from pg_class where oid in ('public.students'::regclass, 'public.attendance'::regclass, 'public.teachers'::regclass)), 'RLS الأصلي ما زال مفعّلًا');
select pg_temp.ok(not has_table_privilege('anon', 'public.students', 'select'), 'anon لا يقرأ students مباشرة');

-- ── بيانات الاختبار ──
select pg_temp.use_key('test-full');
-- محفّظ ومعلم مادة، وحصص للشعبة: قرآن مع المحفّظ (الأحد والثلاثاء) ورياضيات مع المعلم
insert into public.teachers (id, name, category, whatsapp) values
  ('00000000-0000-4000-8000-0000000000b1', 'محفّظ اختبار', 'محفظون', '0561112222'),
  ('00000000-0000-4000-8000-0000000000b2', 'معلم اختبار', 'هيئة تدريس', '0563334444');
insert into public.timetable_sessions (day, period, class_name, teacher_id, subject) values
  (0, 1, 'T-شعبة-أ', '00000000-0000-4000-8000-0000000000b1', 'قرآن'),
  (2, 1, 'T-شعبة-أ', '00000000-0000-4000-8000-0000000000b1', 'قرآن'),
  (1, 2, 'T-شعبة-أ', '00000000-0000-4000-8000-0000000000b2', 'رياضيات');
insert into public.students (id, full_name, national_id, phone, whatsapp, gender, guardian_name, status, class_name) values
  ('00000000-0000-4000-8000-000000000001', 'طالب اختبار 1', 'T-NID-1', '0501111111', '0551111111', 'ذكر', 'ولي 1', 'final', 'T-شعبة-أ'),
  ('00000000-0000-4000-8000-000000000002', 'طالب اختبار 2', 'T-NID-2', '0502222222', '', 'ذكر', 'ولي 2', 'final', 'T-شعبة-أ'),
  ('00000000-0000-4000-8000-000000000003', 'طالب اختبار 3', 'T-NID-3', '0503333333', '', 'ذكر', 'ولي 3', 'final', 'T-شعبة-أ'),
  ('00000000-0000-4000-8000-000000000004', 'طالب مبدئي', 'T-NID-4', '0504444444', '', 'ذكر', 'ولي 4', 'pending', '');

select pg_temp.ok((select count(*) from export.enrollments where student_id = '00000000-0000-4000-8000-000000000001' and status = 'active') = 2, 'تسجيلان للنهائي: الشعبة وحلقتها');
select pg_temp.ok(exists (select 1 from export.enrollments e join export.sections s on s.id = e.section_id
                          where e.student_id = '00000000-0000-4000-8000-000000000001' and e.program_id = '5a6b0c1e-0000-4000-8000-000000000002'
                            and s.teacher_id = '00000000-0000-4000-8000-0000000000b1' and s.days = array['sun', 'tue'] and s.active), 'الحلقة بمحفّظها وأيامها');
select pg_temp.ok(not exists (select 1 from export.enrollments where student_id = '00000000-0000-4000-8000-000000000004'), 'المبدئي لا يُسجَّل');
select pg_temp.ok(exists (select 1 from export.student_changes where student_id = '00000000-0000-4000-8000-000000000001' and event = 'created'), 'حدث created');
select pg_temp.ok((export.student_json('00000000-0000-4000-8000-000000000001') ->> 'guardian_phone') = '00966501111111'
              and (export.student_json('00000000-0000-4000-8000-000000000001') ->> 'phone') = '00966551111111', 'الجوالات بصيغة 00966');

-- ── 2. الترقيم وupdated_since ──
do $$ declare a jsonb; b jsonb; since timestamptz := now() - interval '1 microsecond'; ids text[];
begin
  a := public.export_students(since, 2, null);
  perform pg_temp.ok(jsonb_array_length(a -> 'items') = 2 and (a ->> 'has_more')::boolean and a ->> 'next_cursor' is not null, 'الصفحة الأولى: 2 وhas_more');
  b := public.export_students(since, 2, a ->> 'next_cursor');
  perform pg_temp.ok(jsonb_array_length(b -> 'items') = 1 and not (b ->> 'has_more')::boolean and b -> 'next_cursor' = 'null', 'الصفحة الثانية: 1 وانتهت');
  select array_agg(x ->> 'id') into ids from (select jsonb_array_elements(a -> 'items') x union all select jsonb_array_elements(b -> 'items')) z;
  perform pg_temp.ok(array_length(ids, 1) = 3 and (select count(distinct v) from unnest(ids) v) = 3, 'لا تكرار ولا نقص بين الصفحات');
  perform pg_temp.ok(not ('00000000-0000-4000-8000-000000000004' = any (ids)), 'المبدئي غير مُصدَّر');
  a := public.export_students(now(), 100, null);
  perform pg_temp.ok(jsonb_array_length(a -> 'items') = 0, 'updated_since بعد آخر تغيير ← لا شيء');
  perform pg_temp.ok(pg_temp.state_of($q$select public.export_students(null, 10, 'garbage!!')$q$) = 'PT400', 'مؤشر تالف ← 400');
end $$;

-- ── 3. تعديل الجوال والهوية يحدّث updated_at ويكتب الحدث ──
update export.touch set at = now() - interval '1 day' where kind = 'student' and id = '00000000-0000-4000-8000-000000000001';
update public.students set phone = '0509999999', national_id = 'T-NID-1b' where id = '00000000-0000-4000-8000-000000000001';
select pg_temp.ok((select at = now() from export.touch where kind = 'student' and id = '00000000-0000-4000-8000-000000000001'), 'updated_at تحدّث');
select pg_temp.ok(exists (select 1 from export.student_changes where student_id = '00000000-0000-4000-8000-000000000001' and event = 'contact_changed'
                          and field = 'guardian_phone' and old = '"00966501111111"' and new = '"00966509999999"'), 'حدث contact_changed بالقديم والجديد');
select pg_temp.ok(exists (select 1 from export.student_changes where student_id = '00000000-0000-4000-8000-000000000001' and event = 'national_id_changed'
                          and new = '"T-NID-1b"'), 'حدث national_id_changed');

-- ── 4. النقل: يُغلق القديم ويُفتح جديد ──
update public.students set class_name = 'T-شعبة-ب' where id = '00000000-0000-4000-8000-000000000001';
select pg_temp.ok((select count(*) from export.enrollments where student_id = '00000000-0000-4000-8000-000000000001') = 4, 'أربعة تسجيلات بعد النقل (برنامجان)');
select pg_temp.ok(exists (select 1 from export.enrollments where student_id = '00000000-0000-4000-8000-000000000001' and status = 'transferred' and ended_at is not null and reason is not null), 'القديم transferred');
select pg_temp.ok(exists (select 1 from export.enrollments e join export.sections s on s.id = e.section_id
                          where e.student_id = '00000000-0000-4000-8000-000000000001' and e.status = 'active' and s.name = 'T-شعبة-ب'), 'الجديد active في الشعبة الجديدة');
select pg_temp.ok(exists (select 1 from export.student_changes where student_id = '00000000-0000-4000-8000-000000000001' and event = 'transferred'), 'حدث transferred');

-- إعادة تسمية الشعبة لا تنشئ شعبة جديدة
do $$ declare sid uuid := (select section_id from export.section_names where name = 'T-شعبة-ب');
begin
  perform export.sync_sections(null, jsonb_build_object('list',
    (select jsonb_agg(jsonb_build_object('name', case when s.name = 'T-شعبة-ب' then 'T-شعبة-ب2' else s.name end)) from export.sections s where s.deleted_at is null and s.program_id = '5a6b0c1e-0000-4000-8000-000000000001')));
  perform pg_temp.ok(not exists (select 1 from export.sections where program_id = '5a6b0c1e-0000-4000-8000-000000000002' and deleted_at is not null
                                   and id = export.hifz_id(sid)), 'حفظ الفصول لا يحذف الحلقات');
  perform pg_temp.ok((select section_id from export.section_names where name = 'T-شعبة-ب2') = sid, 'إعادة التسمية تحفظ المعرّف');
end $$;
update public.students set class_name = 'T-شعبة-ب2' where id = '00000000-0000-4000-8000-000000000001';
select pg_temp.ok((select count(*) from export.enrollments where student_id = '00000000-0000-4000-8000-000000000001') = 4, 'الاسم الجديد للشعبة نفسها ليس نقلًا');

-- ── 5. الطرد: تغيير حالة التسجيل لا حذف (كما يفعل expel_student) ──
insert into public.attendance (student_id, day, status, class_name) values
  ('00000000-0000-4000-8000-000000000002', current_date - 2, 'present', 'T-شعبة-أ'),
  ('00000000-0000-4000-8000-000000000002', current_date, 'present', 'T-شعبة-أ');
select set_config('app.expel', '1', true);
update public.students set status = 'expelled', class_name = '',
       details = coalesce(details, '{}') || jsonb_build_object('expulsion', jsonb_build_object('reason', 'سبب اختبار', 'from', current_date))
 where id = '00000000-0000-4000-8000-000000000002';
delete from public.attendance where student_id = '00000000-0000-4000-8000-000000000002' and day >= current_date;
select pg_temp.ok(exists (select 1 from export.enrollments where student_id = '00000000-0000-4000-8000-000000000002' and status = 'expelled' and reason = 'سبب اختبار'), 'التسجيل expelled بسببه');
select pg_temp.ok(exists (select 1 from export.student_changes where student_id = '00000000-0000-4000-8000-000000000002' and event = 'expelled'), 'حدث expelled');
select pg_temp.ok((select (x ->> 'deleted')::boolean = false from jsonb_array_elements(public.export_students(null, 1000, null) -> 'items') x
                   where x ->> 'id' = '00000000-0000-4000-8000-000000000002'), 'المطرود يبقى مُصدَّرًا غير محذوف');

-- ── 6. حذف حضور يوم سابق يظهر في التصدير ──
delete from public.attendance where student_id = '00000000-0000-4000-8000-000000000002' and day = current_date - 2;
do $$ declare a jsonb := public.export_attendance_daily(current_date - 3, current_date, null, 1000, null); r jsonb;
begin
  select x into r from jsonb_array_elements(a -> 'items') x where x ->> 'id' = export.att_id('00000000-0000-4000-8000-000000000002', current_date - 2)::text;
  perform pg_temp.ok(r is not null and (r ->> 'deleted')::boolean, 'حضور اليوم السابق المحذوف ← deleted:true');
  perform pg_temp.ok(r ->> 'date' = (current_date - 2)::text and r ->> 'student_id' = '00000000-0000-4000-8000-000000000002', 'المحذوف يحمل الطالب والتاريخ');
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(a -> 'items') x where x ->> 'date' = current_date::text and (x ->> 'deleted')::boolean), 'حضور يوم الطرد المحذوف ← deleted:true');
end $$;
-- إعادة إدخال اليوم نفسه تُظهر السجل حيًّا بالمعرّف نفسه
insert into public.attendance (student_id, day, status, class_name) values ('00000000-0000-4000-8000-000000000002', current_date - 2, 'absent', 'T-شعبة-أ');
select pg_temp.ok((select (x ->> 'deleted')::boolean = false and x ->> 'status' = 'absent'
                   from jsonb_array_elements(public.export_attendance_daily(current_date - 3, current_date, null, 1000, null) -> 'items') x
                   where x ->> 'id' = export.att_id('00000000-0000-4000-8000-000000000002', current_date - 2)::text), 'إعادة الإدخال بالمعرّف نفسه');

-- ── 7. الدمج ثم حذف المكرّر ──
insert into export.merges (dup_id, keep_id, by) values ('00000000-0000-4000-8000-000000000003', '00000000-0000-4000-8000-000000000001', 'test');
select export.log_change('00000000-0000-4000-8000-000000000003', 'merged', 'merged_into', null, '"00000000-0000-4000-8000-000000000001"');
-- (export_admin_mark_merged يكتب الصفين أعلاه نفسيهما بعد التحقق أن المستخدم مدير عام)
delete from public.students where id = '00000000-0000-4000-8000-000000000003';
do $$ declare r jsonb := export.student_json('00000000-0000-4000-8000-000000000003');
begin
  perform pg_temp.ok((r ->> 'deleted')::boolean and r ->> 'delete_reason' = 'merged' and r ->> 'merged_into' = '00000000-0000-4000-8000-000000000001', 'المدموج: deleted + merged_into');
  perform pg_temp.ok(r ->> 'full_name' = 'طالب اختبار 3' and r ->> 'national_id' = 'T-NID-3', 'لقطة المحذوف محفوظة');
end $$;
select pg_temp.ok(export.student_json('00000000-0000-4000-8000-000000000001') -> 'merged_into' = 'null', 'الباقي يحتفظ بمعرّفه بلا merged_into');

-- ── 8. الحذف والاسترجاع ──
delete from public.students where id = '00000000-0000-4000-8000-000000000002';
select pg_temp.ok((select (x ->> 'deleted')::boolean and x ->> 'delete_reason' = 'deleted' and x ->> 'deleted_at' is not null
                   from jsonb_array_elements(public.export_students(null, 1000, null) -> 'items') x
                   where x ->> 'id' = '00000000-0000-4000-8000-000000000002'), 'المحذوف ← deleted:true');
select pg_temp.ok(exists (select 1 from export.student_changes where student_id = '00000000-0000-4000-8000-000000000002' and event = 'deleted'), 'حدث deleted');
select pg_temp.ok(exists (select 1 from export.enrollments where student_id = '00000000-0000-4000-8000-000000000002'), 'تسجيلات المحذوف باقية');
-- الاسترجاع غير متاح في الموقع (قرار المالك): إعادة الإدخال سجل جديد بمعرّف جديد، والقديم يبقى محذوفًا
insert into public.students (full_name, national_id, phone, status, class_name) values ('طالب اختبار 2', 'T-NID-2', '0502222222', 'final', 'T-شعبة-أ');
select pg_temp.ok((export.student_json('00000000-0000-4000-8000-000000000002') ->> 'deleted')::boolean, 'القديم يبقى محذوفًا بعد إعادة الإدخال');

-- ── 9. سجل الأحداث مرتّب ويُكمل من last_seq ──
do $$ declare a jsonb; b jsonb; s0 bigint := (select min(seq) - 1 from export.student_changes where student_id::text like '00000000-0000-4000-8000-00000000000%');
begin
  a := public.export_student_changes(s0, 3);
  perform pg_temp.ok(jsonb_array_length(a -> 'items') = 3 and (a ->> 'has_more')::boolean, 'سجل الأحداث: صفحة من 3');
  b := public.export_student_changes((a ->> 'last_seq')::bigint, 3);
  perform pg_temp.ok((b -> 'items' -> 0 ->> 'seq')::bigint > (a ->> 'last_seq')::bigint, 'يُكمل بعد last_seq');
end $$;

-- ── 10. البرامج والمحفّظون ──
do $$ declare a jsonb := public.export_programs() -> 'items'; t jsonb := public.export_teachers(null, 1000, null) -> 'items';
begin
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(a) x where x ->> 'kind' = 'course' and x ->> 'name' = 'قراءة عربية'
                             and not exists (select 1 from jsonb_array_elements(x -> 'sections') s where s ->> 'teacher_id' is not null)), '«قراءة عربية» بلا مربي فصل');
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(a) x, jsonb_array_elements(x -> 'sections') s
                             where x ->> 'kind' = 'hifz_circle' and s ->> 'teacher_id' = '00000000-0000-4000-8000-0000000000b1'), 'برنامج التحفيظ بحلقة المحفّظ');
  perform pg_temp.ok(exists (select 1 from jsonb_array_elements(t) x where x ->> 'id' = '00000000-0000-4000-8000-0000000000b1'
                             and (x ->> 'active')::boolean and x ->> 'phone' = '00966561112222'), 'المحفّظ مُصدَّر ونشط بجواله');
  perform pg_temp.ok(not exists (select 1 from jsonb_array_elements(t) x where x ->> 'id' = '00000000-0000-4000-8000-0000000000b2'), 'معلم المادة غير مُصدَّر');
  perform pg_temp.ok((public.export_ping() ->> 'schema_version')::int = 2, 'schema_version = 2');
end $$;

select pg_temp.ok((select count(*) from export.trigger_errors where at = now()) = 0, 'لا أخطاء في الحراس أثناء الاختبار');

do $$ begin raise notice 'كل الاختبارات نجحت'; end $$;
rollback;
