-- واجهة التصدير لسفراء القرآن، الإصدار 2: التحفيظ والمحفّظون (بعد 20261130000000_export_api.sql)
-- 1) برنامج ثانٍ «تحفيظ القرآن الكريم» (kind = hifz_circle) بجانب «قراءة عربية»: لكل شعبة حلقة بمعرّف ثابت مشتق من معرّف الشعبة،
--    محفّظها صاحب أكثر حصص القرآن في الشعبة في جدول الحصص، وأيامها أيام تلك الحصص. الطالب المسجَّل في شعبة له تسجيلان: الشعبة وحلقتها.
-- 2) export_teachers يصدّر المحفّظين فقط: فئة «محفظون»، أو من كل حصصه في الجدول قرآن. لا يُصدَّر أي معلم أو إداري،
--    ومربّو الفصول لا يظهرون (teacher_id لشعب «قراءة عربية» = null). الجوال من teachers.whatsapp.
-- 3) extra للطالب: memorizes_quran و quran_parts من استمارة التسجيل. schema_version = 2.
-- لا يغيّر أي سلوك قائم في الموقع. شغّله مرة في محرر SQL. يعيد التشغيل بأمان.

create or replace function export.schema_version() returns int language sql immutable as $$ select 2 $$;

insert into export.programs (id, kind, name) values ('5a6b0c1e-0000-4000-8000-000000000002', 'hifz_circle', 'تحفيظ القرآن الكريم')
  on conflict (id) do nothing;

-- تسجيل مفتوح واحد لكل طالب في كل برنامج
drop index if exists export.enrollments_one_open;
create unique index if not exists enrollments_one_open_per_program on export.enrollments (student_id, program_id) where ended_at is null;

-- كل من صُدِّر محفّظًا يومًا: يبقى في التصدير (غير نشط) إن تغيّرت فئته، ويظهر محذوفًا إن حُذف
create table if not exists export.memorizers (teacher_id uuid primary key, first_seen timestamptz not null default now());
alter table export.memorizers enable row level security;
revoke all on export.memorizers from public, anon, authenticated;

create or replace function export.is_quran(p_subject text) returns boolean language sql stable set search_path = public as $$
  select public.api_norm(public.api_fix_subject(p_subject)) = public.api_norm('قرآن')
$$;

create or replace function export.is_memorizer(p_id uuid) returns boolean
language sql stable security definer set search_path = export, public as $$
  select exists (select 1 from public.teachers t where t.id = p_id and t.category = 'محفظون')
      or (exists (select 1 from public.timetable_sessions q where q.teacher_id = p_id and q.status <> 'removed')
          and not exists (select 1 from public.timetable_sessions q where q.teacher_id = p_id and q.status <> 'removed' and not export.is_quran(q.subject)))
$$;

create or replace function export.hifz_id(p_section uuid) returns uuid language sql immutable as $$
  select md5('hifz:' || p_section::text)::uuid
$$;

-- شعب «قراءة عربية» من settings.classes: تقتصر على برنامجها (الحلقات تتبعها في refresh_hifz)
create or replace function export.sync_sections(p_old jsonb, p_new jsonb) returns void
language plpgsql security definer set search_path = export, public as $$
declare
  course constant uuid := '5a6b0c1e-0000-4000-8000-000000000001';
  new_list jsonb := case when jsonb_typeof(p_new) = 'object' then coalesce(p_new -> 'list', '[]') else '[]' end;
  added text[]; removed text[]; e jsonb; sid uuid; t uuid; prev uuid;
begin
  select coalesce(array_agg(x ->> 'name'), '{}') into added
    from jsonb_array_elements(new_list) x
   where jsonb_typeof(x) = 'object' and coalesce(x ->> 'name', '') <> ''
     and not exists (select 1 from export.section_names n where n.name = x ->> 'name');
  select coalesce(array_agg(s.name), '{}') into removed
    from export.sections s where s.program_id = course and s.deleted_at is null
     and not exists (select 1 from jsonb_array_elements(new_list) x
                     join export.section_names n on n.name = x ->> 'name' where n.section_id = s.id);
  -- اسم واحد اختفى وآخر ظهر في الحفظ نفسه: إعادة تسمية، المعرّف نفسه
  if array_length(added, 1) = 1 and array_length(removed, 1) = 1 then
    select id into sid from export.sections where program_id = course and name = removed[1] and deleted_at is null;
    insert into export.section_names (name, section_id) values (added[1], sid) on conflict (name) do nothing;
    update export.sections set name = added[1], updated_at = now() where id = sid;
  else
    update export.sections set active = false, deleted_at = now(), updated_at = now()
     where program_id = course and deleted_at is null and name = any (removed);
  end if;
  for e in select x from jsonb_array_elements(new_list) x where jsonb_typeof(x) = 'object' and coalesce(x ->> 'name', '') <> '' loop
    sid := export.section_for_name(e ->> 'name');
    t := export.teacher_by_name(e ->> 'teacher');
    select teacher_id into prev from export.sections where id = sid;
    update export.sections
       set name = e ->> 'name', teacher_id = t, teacher_name = coalesce(e ->> 'teacher', ''),
           active = true, deleted_at = null, updated_at = now()
     where id = sid and (name, teacher_id, teacher_name, active, deleted_at is null)
           is distinct from (e ->> 'name', t, coalesce(e ->> 'teacher', ''), true, true);
  end loop;
end $$;

-- حلقة شعبة واحدة من جدول الحصص
create or replace function export.refresh_hifz(p_section uuid) returns void
language plpgsql security definer set search_path = export, public as $$
declare c export.sections; hid uuid := export.hifz_id(p_section); tid uuid; dn int[]; ds text[]; prev uuid; act boolean;
begin
  select * into c from export.sections where id = p_section and program_id = '5a6b0c1e-0000-4000-8000-000000000001';
  if c.id is null then return; end if;
  with q as (
    select q.teacher_id, q.day from public.timetable_sessions q
     where q.status <> 'removed' and export.is_quran(q.subject)
       and q.class_name in (select n.name from export.section_names n where n.section_id = p_section)
  )
  select (select teacher_id from q where teacher_id is not null group by teacher_id order by count(*) desc, teacher_id limit 1),
         (select array_agg(d order by d) from (select distinct day from q) z(d))
    into tid, dn;
  ds := (select array_agg((array['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'])[d + 1] order by d) from unnest(dn) d);
  act := c.deleted_at is null and tid is not null;
  select teacher_id into prev from export.sections where id = hid;
  insert into export.sections (id, program_id, name, teacher_id, days, active, deleted_at)
    values (hid, '5a6b0c1e-0000-4000-8000-000000000002', c.name, tid, ds, act, c.deleted_at)
  on conflict (id) do update set name = excluded.name, teacher_id = excluded.teacher_id, days = excluded.days,
         active = excluded.active, deleted_at = excluded.deleted_at, updated_at = now()
   where (export.sections.name, export.sections.teacher_id, export.sections.days, export.sections.active, export.sections.deleted_at)
         is distinct from (excluded.name, excluded.teacher_id, excluded.days, excluded.active, excluded.deleted_at);
  if found then
    if prev is not null then perform export.bump('teacher', prev); end if;
    if tid is not null then
      perform export.bump('teacher', tid);
      insert into export.memorizers (teacher_id) values (tid) on conflict do nothing;
    end if;
  end if;
end $$;

create or replace function export.sync_hifz() returns void
language plpgsql security definer set search_path = export, public as $$
begin
  perform export.refresh_hifz(id) from export.sections where program_id = '5a6b0c1e-0000-4000-8000-000000000001';
  insert into export.memorizers (teacher_id) select t.id from public.teachers t where export.is_memorizer(t.id) on conflict do nothing;
end $$;

-- التسجيل في البرنامجين: الشعبة («قراءة عربية») وحلقتها (التحفيظ)
create or replace function export.sync_enrollment(s public.students) returns void
language plpgsql security definer set search_path = export, public as $$
declare
  want boolean := s.status in ('final', 'reserve') and coalesce(s.class_name, '') <> '';
  any_before boolean := exists (select 1 from export.enrollments where student_id = s.id);
  csid uuid; p uuid; cur export.enrollments; sid uuid; first_p boolean; nid uuid; st text; why text; ended timestamptz;
begin
  if want then
    csid := export.section_for_name(s.class_name);
    if not exists (select 1 from export.sections where id = export.hifz_id(csid)) then perform export.refresh_hifz(csid); end if;
  end if;
  foreach p in array array['5a6b0c1e-0000-4000-8000-000000000001', '5a6b0c1e-0000-4000-8000-000000000002']::uuid[] loop
    cur := null;
    select * into cur from export.enrollments where student_id = s.id and program_id = p and ended_at is null;
    if want then
      sid := case when p = '5a6b0c1e-0000-4000-8000-000000000001' then csid else export.hifz_id(csid) end;
      if cur.id is null then
        first_p := not exists (select 1 from export.enrollments where student_id = s.id and program_id = p);
        insert into export.enrollments (student_id, program_id, section_id, status, enrolled_at)
          values (s.id, p, sid, 'active', case when first_p then coalesce(s.finalized_at, s.created_at, now()) else now() end)
          returning id into nid;
        if not any_before then
          perform export.log_change(s.id, 'created', null, null, jsonb_build_object('enrollment_id', nid, 'program_id', p, 'section_id', sid));
          any_before := true;
        else
          perform export.log_change(s.id, 'updated', 'enrollment', null, jsonb_build_object('enrollment_id', nid, 'program_id', p, 'section_id', sid));
        end if;
      elsif cur.section_id <> sid then
        update export.enrollments set status = 'transferred', ended_at = now(), updated_at = now(),
               reason = 'نقل إلى ' || s.class_name where id = cur.id;
        insert into export.enrollments (student_id, program_id, section_id, status) values (s.id, p, sid, 'active') returning id into nid;
        perform export.log_change(s.id, 'transferred', 'section_id',
          jsonb_build_object('enrollment_id', cur.id, 'program_id', p, 'section_id', cur.section_id),
          jsonb_build_object('enrollment_id', nid, 'program_id', p, 'section_id', sid));
      end if;
    elsif cur.id is not null then
      ended := now();
      if s.status = 'expelled' then
        st := 'expelled'; why := s.details -> 'expulsion' ->> 'reason';
        begin ended := coalesce((s.details -> 'expulsion' ->> 'from')::date::timestamptz, now()); exception when others then ended := now(); end;
      elsif s.status = 'dropped' then st := 'withdrawn'; why := coalesce(s.details -> 'dropout_log' -> -1 ->> 'reason', 'منقطع');
      else st := 'withdrawn'; why := 'أُلغي التسجيل في الشعبة';
      end if;
      update export.enrollments set status = st, ended_at = ended, reason = why, updated_at = now() where id = cur.id;
      perform export.log_change(s.id, st, 'status', jsonb_build_object('enrollment_id', cur.id, 'program_id', p, 'status', 'active'),
                                jsonb_build_object('enrollment_id', cur.id, 'program_id', p, 'status', st, 'reason', why));
    end if;
  end loop;
end $$;

-- الحراس: الشعب ← حلقاتها، وجدول الحصص ← الحلقات والمحفّظون، وتعديل الموظف ← هل صار محفّظًا
create or replace function export.on_settings() returns trigger
language plpgsql security definer set search_path = export, public as $$
begin
  begin
    if new.classes is distinct from old.classes then
      perform export.sync_sections(old.classes, new.classes);
      perform export.sync_hifz();
    end if;
  exception when others then insert into export.trigger_errors (src, err) values ('settings', sqlerrm); end;
  return null;
end $$;

create or replace function export.on_timetable() returns trigger
language plpgsql security definer set search_path = export, public as $$
begin
  begin perform export.sync_hifz();
  exception when others then insert into export.trigger_errors (src, err) values ('timetable_sessions', sqlerrm); end;
  return null;
end $$;

drop trigger if exists zz_export_timetable on public.timetable_sessions;
create trigger zz_export_timetable after insert or update or delete on public.timetable_sessions
  for each statement execute function export.on_timetable();

create or replace function export.on_teacher() returns trigger
language plpgsql security definer set search_path = export, public as $$
begin
  begin
    if tg_op = 'DELETE' then
      insert into export.tombstones (kind, id, deleted_by, snapshot)
        values ('teacher', old.id, export.who(), jsonb_build_object('full_name', old.name))
        on conflict (kind, id) do update set deleted_at = now(), snapshot = excluded.snapshot;
    else
      perform export.bump('teacher', new.id);
      if export.is_memorizer(new.id) then insert into export.memorizers (teacher_id) values (new.id) on conflict do nothing; end if;
    end if;
  exception when others then
    insert into export.trigger_errors (src, err) values ('teachers ' || tg_op, sqlerrm);
  end;
  return null;
end $$;

-- المحفّظون فقط
create or replace function public.export_teachers(p_updated_since timestamptz default null, p_limit int default 500, p_cursor text default null) returns jsonb
language plpgsql security definer set search_path = export, public as $$
declare k uuid := export.assert_key('teachers'); c record; lim int := export.lim(p_limit); items jsonb;
begin
  c := export.cur_dec(p_cursor);
  with live as (
    select t.id, jsonb_build_object('id', t.id, 'full_name', t.name,
             'phone', coalesce(export.phone(t.whatsapp), export.phone(p.data ->> 'phone')),
             'gender', case p.data ->> 'gender' when 'ذكر' then 'male' when 'أنثى' then 'female' end,
             'active', t.visible and export.is_memorizer(t.id)
                       and exists (select 1 from export.sections s where s.teacher_id = t.id and s.active
                                     and s.program_id = '5a6b0c1e-0000-4000-8000-000000000002'),
             'deleted', false) as j,
           greatest(t.updated_at, x.at) as u
      from public.teachers t
      join export.memorizers m on m.teacher_id = t.id
      left join public.staff_profiles p on p.staff_id = t.id
      left join export.touch x on x.kind = 'teacher' and x.id = t.id
  ), gone as (
    select b.id, jsonb_build_object('id', b.id, 'full_name', b.snapshot ->> 'full_name', 'phone', null, 'gender', null, 'active', false, 'deleted', true) as j,
           b.deleted_at as u
      from export.tombstones b join export.memorizers m on m.teacher_id = b.id
     where b.kind = 'teacher' and not exists (select 1 from public.teachers t where t.id = b.id)
  ), r as (
    select * from (select * from live union all select * from gone) a
     where (u, id) > (c.ts, c.id) and (p_updated_since is null or u > p_updated_since)
     order by u, id limit lim + 1
  )
  select coalesce(jsonb_agg(j || jsonb_build_object('updated_at', u, '_c', export.cur_enc(u, id)) order by u, id), '[]') into items from r;
  return export.page(k, 'teachers', items, lim);
end $$;

-- البرامج: مربّو الفصول لا يُصدَّرون (teacher_id لشعب «قراءة عربية» = null)
create or replace function public.export_programs(p_updated_since timestamptz default null, p_limit int default 500, p_cursor text default null) returns jsonb
language plpgsql security definer set search_path = export, public as $$
declare k uuid := export.assert_key('programs'); c record; lim int := export.lim(p_limit); items jsonb;
begin
  c := export.cur_dec(p_cursor);
  with r as (
    select p.id, greatest(p.updated_at, coalesce((select max(updated_at) from export.sections s where s.program_id = p.id), p.updated_at)) as u,
           jsonb_build_object('id', p.id, 'kind', p.kind, 'name', p.name,
             'sections', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name,
                    'teacher_id', case when p.kind = 'hifz_circle' then s.teacher_id end,
                    'days', to_jsonb(s.days), 'start_time', s.start_time, 'end_time', s.end_time,
                    'active', s.active and s.deleted_at is null, 'deleted', s.deleted_at is not null) order by s.name)
                    from export.sections s where s.program_id = p.id), '[]'),
             'deleted', p.deleted_at is not null) as j
      from export.programs p
  ), f as (
    select * from r where (u, id) > (c.ts, c.id) and (p_updated_since is null or u > p_updated_since) order by u, id limit lim + 1
  )
  select coalesce(jsonb_agg(j || jsonb_build_object('updated_at', u, '_c', export.cur_enc(u, id)) order by u, id), '[]') into items from f;
  return export.page(k, 'programs', items, lim);
end $$;

-- extra: الحفظ من استمارة التسجيل
create or replace function export.student_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = export, public as $$
  with s as (select * from public.students where id = p_id),
       t as (select * from export.tombstones where kind = 'student' and id = p_id),
       m as (select keep_id from export.merges where dup_id = p_id),
       e as (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'program_id', program_id, 'section_id', section_id, 'status', status,
                     'enrolled_at', enrolled_at, 'ended_at', ended_at, 'reason', reason) order by enrolled_at, program_id), '[]') as a
             from export.enrollments where student_id = p_id)
  select jsonb_build_object(
    'id', p_id,
    'full_name', coalesce((select full_name from s), (select snapshot ->> 'full_name' from t)),
    'national_id', coalesce((select nullif(national_id, '') from s), (select snapshot ->> 'national_id' from t)),
    'birth_date', (select birth_date from s),
    'gender', (select case gender when 'ذكر' then 'male' when 'أنثى' then 'female' when 'male' then 'male' when 'female' then 'female' end from s),
    'phone', coalesce((select export.phone(whatsapp) from s), (select snapshot ->> 'phone' from t)),
    'guardian_name', (select nullif(guardian_name, '') from s),
    'guardian_phone', coalesce((select export.phone(phone) from s), (select snapshot ->> 'guardian_phone' from t)),
    'enrollments', (select a from e),
    'extra', coalesce((select jsonb_build_object('registration_status', status, 'guardian_relation', nullif(guardian_relation, ''),
                                                 'memorizes_quran', memorizes_quran, 'quran_parts', quran_parts) from s), '{}'),
    'updated_at', (select at from export.touch where kind = 'student' and id = p_id),
    'deleted', exists (select 1 from t),
    'deleted_at', (select deleted_at from t),
    'delete_reason', (select case when exists (select 1 from m) then 'merged' else 'deleted' end from t),
    'merged_into', (select keep_id from m))
$$;

revoke all on all functions in schema export from public, anon, authenticated;
revoke all on function public.export_teachers(timestamptz, int, text) from public, authenticated;
revoke all on function public.export_programs(timestamptz, int, text) from public, authenticated;
grant execute on function public.export_teachers(timestamptz, int, text) to anon;
grant execute on function public.export_programs(timestamptz, int, text) to anon;

-- تعبئة: الحلقات والمحفّظون، ثم تسجيل الحلقة لكل طالب مسجَّل في شعبة
do $$ begin
  perform export.sync_hifz();
  perform export.sync_enrollment(s) from public.students s where s.status in ('final', 'reserve') and coalesce(s.class_name, '') <> '';
end $$;

notify pgrst, 'reload schema';
