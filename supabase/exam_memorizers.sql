-- محفّظو القرآن (فئتهم «محفظون» في بيانات العاملين) والاختبارات:
-- 1) يشكّل المحفّظ اختبارًا من شاشة «الاختبارات»: العنوان والتاريخ والطلاب من أي صف والمصححين (من المحفّظين) واللجنة وشرائح التقدير.
--    يرى ويعدّل ويحذف ما أنشأه هو فقط (owner_id)، ويرصد درجات ما كُلّف به عبر my_exams() و exam_save_grades() (exam_teachers.sql).
-- 2) ليس للمحفّظ رصد درجات المواد الدراسية (ولا مادة القرآن): grade_mine() في teacher_grades.sql ترفضه.
-- شغّل هذا الملف مرة في محرر SQL في Supabase، بعد student_exams.sql و exam_teachers.sql، ثم أعد تشغيل teacher_grades.sql. آمن لإعادة التشغيل.

alter table public.student_exams add column if not exists owner_id uuid;  -- المحفّظ الذي أنشأ الاختبار (فارغ: أنشأته الإدارة)

-- هل الحساب الحالي محفّظ؟
create or replace function public.my_is_memorizer() returns boolean
language sql stable security definer set search_path = public as $$
  select exists (select 1 from teachers t where t.id = public.my_teacher_id() and t.category = 'محفظون')
$$;
grant execute on function public.my_is_memorizer() to authenticated;

-- المحفّظ: اختباراته التي أنشأها
drop policy if exists student_exams_memo_read on public.student_exams;
create policy student_exams_memo_read on public.student_exams for select to authenticated
  using (public.my_is_memorizer() and owner_id = public.my_teacher_id());
drop policy if exists student_exams_memo_insert on public.student_exams;
create policy student_exams_memo_insert on public.student_exams for insert to authenticated
  with check (public.my_is_memorizer() and owner_id = public.my_teacher_id());
drop policy if exists student_exams_memo_update on public.student_exams;
create policy student_exams_memo_update on public.student_exams for update to authenticated
  using (public.my_is_memorizer() and owner_id = public.my_teacher_id())
  with check (public.my_is_memorizer() and owner_id = public.my_teacher_id());
drop policy if exists student_exams_memo_delete on public.student_exams;
create policy student_exams_memo_delete on public.student_exams for delete to authenticated
  using (public.my_is_memorizer() and owner_id = public.my_teacher_id());

-- طلاب المدرسة لاختيارهم في الاختبار (الاسم، الصف، تاريخ الميلاد، مكان الميلاد فقط)
create or replace function public.exam_students() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object(
      'id', x.id, 'full_name', x.full_name, 'class_name', x.class_name, 'birth_date', x.birth_date, 'status', x.status,
      'details', jsonb_build_object('birth_place', x.details ->> 'birth_place')) order by x.class_name, x.full_name), '[]'::jsonb)
  from students x
  where public.my_is_memorizer() and x.status in ('final', 'reserve')
$$;
grant execute on function public.exam_students() to authenticated;

-- العاملون في التدريس (الاسم والفئة فقط): منهم يُختار المصححون (المحفّظون)، وبهم يُعرف مدرس المادة في الكشف
create or replace function public.exam_staff() returns jsonb
language sql stable security definer set search_path = public as $$
  select coalesce(jsonb_agg(jsonb_build_object('id', t.id, 'name', t.name, 'category', t.category, 'user_id', t.user_id) order by t.name), '[]'::jsonb)
  from teachers t
  where public.my_is_memorizer() and t.category in ('هيئة تدريس', 'محفظون') and not coalesce((to_jsonb(t) ->> 'not_staff')::boolean, false)
$$;
grant execute on function public.exam_staff() to authenticated;
