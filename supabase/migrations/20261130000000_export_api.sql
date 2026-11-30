-- واجهة تصدير للقراءة فقط تسحب منها أكاديمية سفراء القرآن بيانات طلاب الركيزة. العقد: docs/export-api.md
-- لا تغيّر أي سلوك قائم: لا عمود جديد ولا تعديل على الجداول الأصلية ولا على RLS ولا على أي دالة موجودة.
-- كل ما يلزم التصدير يُحفظ في مخطط «export» غير المكشوف لـ PostgREST، وتملؤه حراس AFTER لا تُفشل حفظ الموقع أبدًا
-- (أي خطأ فيها يُسجَّل في export.trigger_errors ويمضي الحفظ كما كان).
-- الدوال العامة: public.export_* (مفتاح anon + الترويسة x-integration-key)، والإدارة: public.export_admin_* (المدير العام).
-- شغّله مرة في محرر SQL في Supabase بعد student_expulsion.sql. يعيد التشغيل بأمان.

create extension if not exists pgcrypto;
create schema if not exists export;
revoke all on schema export from public, anon, authenticated;

-- ───────────── الجداول ─────────────
create table if not exists export.integration_keys (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  key_hash text not null unique,                 -- sha256 hex؛ المفتاح نفسه لا يُخزَّن
  scopes text[] not null default '{}',           -- teachers, programs, students, attendance, changes
  active boolean not null default true,
  created_at timestamptz not null default now(),
  created_by text not null default '',
  last_used_at timestamptz,
  revoked_at timestamptz
);
create table if not exists export.request_log (
  id bigserial primary key,
  key_id uuid not null references export.integration_keys (id) on delete cascade,
  fn text not null, at timestamptz not null default now(), rows int not null default 0, ok boolean not null default true
);
create index if not exists request_log_key_at on export.request_log (key_id, at);

create table if not exists export.programs (
  id uuid primary key, kind text not null check (kind in ('course', 'hifz_circle')), name text not null,
  active boolean not null default true, updated_at timestamptz not null default now(), deleted_at timestamptz
);
-- البرنامج الحالي بمعرّف ثابت. حلقات التحفيظ تُضاف لاحقًا صفوفًا بـ kind='hifz_circle' دون تغيير العقد.
insert into export.programs (id, kind, name) values ('5a6b0c1e-0000-4000-8000-000000000001', 'course', 'قراءة عربية')
  on conflict (id) do nothing;

create table if not exists export.sections (
  id uuid primary key default gen_random_uuid(),
  program_id uuid not null references export.programs (id),
  name text not null,
  teacher_id uuid, teacher_name text not null default '',
  days text[], start_time time, end_time time,   -- غير محفوظة في الموقع حاليًا: null
  active boolean not null default true,
  updated_at timestamptz not null default now(), deleted_at timestamptz
);
-- كل اسم عرفته الشعبة يدل على معرّفها؛ إعادة التسمية تضيف اسمًا ولا تنشئ شعبة
create table if not exists export.section_names (
  name text primary key, section_id uuid not null references export.sections (id)
);

create table if not exists export.enrollments (
  id uuid primary key default gen_random_uuid(),
  student_id uuid not null,                      -- بلا مفتاح أجنبي: يبقى بعد حذف الطالب
  program_id uuid not null references export.programs (id),
  section_id uuid not null references export.sections (id),
  status text not null check (status in ('active', 'withdrawn', 'expelled', 'completed', 'transferred')),
  enrolled_at timestamptz not null default now(), ended_at timestamptz, reason text,
  updated_at timestamptz not null default now()
);
create index if not exists enrollments_student on export.enrollments (student_id);
create unique index if not exists enrollments_one_open on export.enrollments (student_id) where ended_at is null;

-- آخر تغيير يخص التصدير لكل سجل (لا عمود updated_at يُضاف للجداول الأصلية)
create table if not exists export.touch (
  kind text not null, id uuid not null, at timestamptz not null default now(), primary key (kind, id)
);
create index if not exists touch_kind_at on export.touch (kind, at, id);

create table if not exists export.tombstones (
  kind text not null, id uuid not null,          -- student | attendance | teacher
  deleted_at timestamptz not null default now(), deleted_by text not null default '',
  snapshot jsonb not null default '{}', primary key (kind, id)
);
create table if not exists export.merges (
  dup_id uuid primary key, keep_id uuid not null, at timestamptz not null default now(), by text not null default ''
);
create table if not exists export.student_changes (
  seq bigserial primary key, student_id uuid not null, event text not null, field text,
  old jsonb, new jsonb, at timestamptz not null default now(), by text not null default ''
);
create index if not exists student_changes_student on export.student_changes (student_id);
create table if not exists export.trigger_errors (
  id bigserial primary key, at timestamptz not null default now(), src text, err text
);

-- لا وصول REST لأي جدول هنا، وRLS مفعّل بلا سياسة كحاجز ثانٍ
do $$ declare t text; begin
  for t in select tablename from pg_tables where schemaname = 'export' loop
    execute format('alter table export.%I enable row level security', t);
    execute format('revoke all on export.%I from public, anon, authenticated', t);
  end loop;
end $$;

-- ───────────── أدوات ─────────────
create or replace function export.schema_version() returns int language sql immutable as $$ select 1 $$;

create or replace function export.who() returns text language sql stable security definer set search_path = public as $$
  select coalesce((select coalesce(nullif(full_name, ''), email, '') from profiles where id = auth.uid()), 'system')
$$;

-- جوال سعودي بصيغة 00966…؛ غير ذلك أرقام كما هي، والفارغ null
create or replace function export.phone(p text) returns text language plpgsql immutable as $$
declare d text := regexp_replace(translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩', '0123456789'), '\D', '', 'g');
begin
  if d = '' then return null; end if;
  if d like '00966%' then return d; end if;
  if d like '966%' then return '00' || d; end if;
  if d like '05%' and length(d) = 10 then return '00966' || substr(d, 2); end if;
  if d like '5%' and length(d) = 9 then return '00966' || d; end if;
  return d;
end $$;

create or replace function export.att_id(p_student uuid, p_day date) returns uuid language sql immutable as $$
  select md5('att:' || p_student::text || ':' || p_day::text)::uuid
$$;

create or replace function export.cur_enc(ts timestamptz, id uuid) returns text language sql immutable as $$
  select translate(encode(convert_to(to_char(ts at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"') || '|' || id::text, 'utf8'), 'base64'), E'\n', '')
$$;

create or replace function export.cur_dec(c text, out ts timestamptz, out id uuid) language plpgsql immutable as $$
declare s text;
begin
  if coalesce(c, '') = '' then ts := '-infinity'; id := '00000000-0000-0000-0000-000000000000'; return; end if;
  s := convert_from(decode(c, 'base64'), 'utf8');
  ts := split_part(s, '|', 1)::timestamptz; id := split_part(s, '|', 2)::uuid;
exception when others then
  raise sqlstate 'PT400' using message = 'invalid cursor';
end $$;

create or replace function export.lim(p int) returns int language sql immutable as $$
  select least(greatest(coalesce(p, 500), 1), 1000)
$$;

create or replace function export.bump(p_kind text, p_id uuid) returns void language sql as $$
  insert into export.touch (kind, id, at) values (p_kind, p_id, now())
  on conflict (kind, id) do update set at = greatest(export.touch.at, excluded.at)
$$;

create or replace function export.log_change(p_student uuid, p_event text, p_field text, p_old jsonb, p_new jsonb) returns void
language sql as $$
  insert into export.student_changes (student_id, event, field, old, new, by) values (p_student, p_event, p_field, p_old, p_new, export.who());
  select export.bump('student', p_student);
$$;

-- ───────────── المفتاح والنطاق وحد المعدل ─────────────
create or replace function export.assert_key(p_scope text) returns uuid
language plpgsql security definer set search_path = export, public, extensions as $$
declare raw text; k export.integration_keys; n int;
begin
  begin raw := current_setting('request.headers', true)::json ->> 'x-integration-key';
  exception when others then raw := null; end;
  if coalesce(raw, '') = '' then raise sqlstate 'PT401' using message = 'missing x-integration-key'; end if;
  select * into k from export.integration_keys where key_hash = encode(digest(raw, 'sha256'), 'hex');
  if k.id is null then raise sqlstate 'PT401' using message = 'invalid integration key'; end if;
  if not k.active or k.revoked_at is not null then raise sqlstate 'PT403' using message = 'integration key revoked'; end if;
  if p_scope is not null and not (p_scope = any (k.scopes)) then
    raise sqlstate 'PT403' using message = 'key lacks scope: ' || p_scope;
  end if;
  select count(*) into n from export.request_log where key_id = k.id and at > now() - interval '1 minute';
  if n >= 120 then raise sqlstate 'PT429' using message = 'rate limit: 120 requests per minute per key'; end if;
  update export.integration_keys set last_used_at = now() where id = k.id;
  return k.id;
end $$;

create or replace function export.done(p_key uuid, p_fn text, p_rows int) returns void language sql as $$
  insert into export.request_log (key_id, fn, rows) values (p_key, p_fn, coalesce(p_rows, 0))
$$;

-- ───────────── الشعب من settings.classes ─────────────
create or replace function export.teacher_by_name(p text) returns uuid language sql stable security definer set search_path = public as $$
  select case when count(*) = 1 then (array_agg(id))[1] end from teachers where trim(name) = trim(coalesce(p, '')) and trim(coalesce(p, '')) <> ''
$$;

create or replace function export.section_for_name(p_name text) returns uuid language plpgsql as $$
declare sid uuid;
begin
  select section_id into sid from export.section_names where name = p_name;
  if sid is null then
    insert into export.sections (program_id, name) values ('5a6b0c1e-0000-4000-8000-000000000001', p_name) returning id into sid;
    insert into export.section_names (name, section_id) values (p_name, sid);
  end if;
  return sid;
end $$;

create or replace function export.sync_sections(p_old jsonb, p_new jsonb) returns void
language plpgsql security definer set search_path = export, public as $$
declare
  new_list jsonb := case when jsonb_typeof(p_new) = 'object' then coalesce(p_new -> 'list', '[]') else '[]' end;
  old_names text[]; added text[]; removed text[]; e jsonb; sid uuid; t uuid; prev uuid;
begin
  select coalesce(array_agg(s.name), '{}') into old_names
    from export.sections s where s.deleted_at is null;
  select coalesce(array_agg(x ->> 'name'), '{}') into added
    from jsonb_array_elements(new_list) x
   where jsonb_typeof(x) = 'object' and coalesce(x ->> 'name', '') <> ''
     and not exists (select 1 from export.section_names n where n.name = x ->> 'name');
  select coalesce(array_agg(s.name), '{}') into removed
    from export.sections s where s.deleted_at is null
     and not exists (select 1 from jsonb_array_elements(new_list) x
                     join export.section_names n on n.name = x ->> 'name' where n.section_id = s.id);
  -- اسم واحد اختفى وآخر ظهر في الحفظ نفسه: إعادة تسمية، المعرّف نفسه
  if array_length(added, 1) = 1 and array_length(removed, 1) = 1 then
    select id into sid from export.sections where name = removed[1] and deleted_at is null;
    insert into export.section_names (name, section_id) values (added[1], sid) on conflict (name) do nothing;
    update export.sections set name = added[1], updated_at = now() where id = sid;
  else
    update export.sections set active = false, deleted_at = now(), updated_at = now()
     where deleted_at is null and name = any (removed);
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
    if found then
      if prev is not null then perform export.bump('teacher', prev); end if;
      if t is not null then perform export.bump('teacher', t); end if;
    end if;
  end loop;
end $$;

-- ───────────── تسجيل الطالب (يُشتق من الحالة والشعبة) ─────────────
create or replace function export.sync_enrollment(s public.students) returns void
language plpgsql security definer set search_path = export, public as $$
declare
  want boolean := s.status in ('final', 'reserve') and coalesce(s.class_name, '') <> '';
  cur export.enrollments; sid uuid; first boolean; nid uuid; st text; why text; ended timestamptz := now();
begin
  select * into cur from export.enrollments where student_id = s.id and ended_at is null;
  if want then
    sid := export.section_for_name(s.class_name);
    if cur.id is null then
      first := not exists (select 1 from export.enrollments where student_id = s.id);
      insert into export.enrollments (student_id, program_id, section_id, status, enrolled_at)
        values (s.id, (select program_id from export.sections where id = sid), sid, 'active',
                case when first then coalesce(s.finalized_at, s.created_at, now()) else now() end)
        returning id into nid;
      if first then perform export.log_change(s.id, 'created', null, null, jsonb_build_object('enrollment_id', nid, 'section_id', sid));
      else perform export.log_change(s.id, 'updated', 'enrollment', null, jsonb_build_object('enrollment_id', nid, 'section_id', sid)); end if;
    elsif cur.section_id <> sid then
      update export.enrollments set status = 'transferred', ended_at = now(), updated_at = now(),
             reason = 'نقل إلى ' || s.class_name where id = cur.id;
      insert into export.enrollments (student_id, program_id, section_id, status)
        values (s.id, (select program_id from export.sections where id = sid), sid, 'active') returning id into nid;
      perform export.log_change(s.id, 'transferred', 'section_id',
        jsonb_build_object('enrollment_id', cur.id, 'section_id', cur.section_id),
        jsonb_build_object('enrollment_id', nid, 'section_id', sid));
    end if;
  elsif cur.id is not null then
    if s.status = 'expelled' then
      st := 'expelled'; why := s.details -> 'expulsion' ->> 'reason';
      begin ended := coalesce((s.details -> 'expulsion' ->> 'from')::date::timestamptz, now()); exception when others then ended := now(); end;
    elsif s.status = 'dropped' then st := 'withdrawn'; why := coalesce(s.details -> 'dropout_log' -> -1 ->> 'reason', 'منقطع');
    else st := 'withdrawn'; why := 'أُلغي التسجيل في الشعبة';
    end if;
    update export.enrollments set status = st, ended_at = ended, reason = why, updated_at = now() where id = cur.id;
    perform export.log_change(s.id, st, 'status', jsonb_build_object('enrollment_id', cur.id, 'status', 'active'),
                              jsonb_build_object('enrollment_id', cur.id, 'status', st, 'reason', why));
  end if;
end $$;

-- ───────────── الحراس (AFTER، لا تُفشل حفظ الموقع) ─────────────
create or replace function export.on_student() returns trigger
language plpgsql security definer set search_path = export, public as $$
declare f text; ev text; outname text; o jsonb; n jsonb; known boolean;
begin
  begin
    if tg_op = 'DELETE' then
      if exists (select 1 from export.enrollments where student_id = old.id) then
        update export.enrollments set status = 'withdrawn', ended_at = now(), reason = 'حُذف سجل الطالب', updated_at = now()
         where student_id = old.id and ended_at is null;
        insert into export.tombstones (kind, id, deleted_by, snapshot)
          values ('student', old.id, export.who(), jsonb_build_object('full_name', old.full_name, 'national_id', old.national_id,
                  'phone', export.phone(old.whatsapp), 'guardian_phone', export.phone(old.phone)))
          on conflict (kind, id) do update set deleted_at = now(), deleted_by = excluded.deleted_by, snapshot = excluded.snapshot;
        perform export.log_change(old.id, 'deleted', null, null, null);
      end if;
      return null;
    end if;

    known := tg_op = 'UPDATE' and exists (select 1 from export.enrollments where student_id = new.id);
    perform export.sync_enrollment(new);
    if known then
      foreach f in array array['full_name', 'birth_date', 'gender', 'national_id', 'phone', 'whatsapp', 'guardian_name', 'guardian_relation'] loop
        o := to_jsonb(old) -> f; n := to_jsonb(new) -> f;
        continue when o is not distinct from n;
        ev := case when f = 'national_id' then 'national_id_changed'
                   when f in ('phone', 'whatsapp', 'guardian_name', 'guardian_relation') then 'contact_changed' else 'updated' end;
        outname := case f when 'phone' then 'guardian_phone' when 'whatsapp' then 'phone' else f end;
        if f in ('phone', 'whatsapp') then o := to_jsonb(export.phone(o #>> '{}')); n := to_jsonb(export.phone(n #>> '{}')); end if;
        perform export.log_change(new.id, ev, outname, o, n);
      end loop;
    end if;
  exception when others then
    insert into export.trigger_errors (src, err) values ('students ' || tg_op, sqlerrm);
  end;
  return null;
end $$;

create or replace function export.on_attendance() returns trigger
language plpgsql security definer set search_path = export, public as $$
begin
  begin
    if tg_op in ('DELETE', 'UPDATE') and (tg_op = 'DELETE' or (old.student_id, old.day) is distinct from (new.student_id, new.day)) then
      insert into export.tombstones (kind, id, deleted_by, snapshot)
        values ('attendance', export.att_id(old.student_id, old.day), export.who(),
                jsonb_build_object('student_id', old.student_id, 'date', old.day, 'class_name', old.class_name, 'status', old.status))
        on conflict (kind, id) do update set deleted_at = now(), deleted_by = excluded.deleted_by, snapshot = excluded.snapshot;
    end if;
    if tg_op in ('INSERT', 'UPDATE') then
      delete from export.tombstones where kind = 'attendance' and id = export.att_id(new.student_id, new.day);
      perform export.bump('attendance', export.att_id(new.student_id, new.day));
    end if;
  exception when others then
    insert into export.trigger_errors (src, err) values ('attendance ' || tg_op, sqlerrm);
  end;
  return null;
end $$;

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
    end if;
  exception when others then
    insert into export.trigger_errors (src, err) values ('teachers ' || tg_op, sqlerrm);
  end;
  return null;
end $$;

create or replace function export.on_staff_profile() returns trigger
language plpgsql security definer set search_path = export, public as $$
begin
  begin perform export.bump('teacher', new.staff_id);
  exception when others then insert into export.trigger_errors (src, err) values ('staff_profiles', sqlerrm); end;
  return null;
end $$;

create or replace function export.on_settings() returns trigger
language plpgsql security definer set search_path = export, public as $$
begin
  begin
    if new.classes is distinct from old.classes then perform export.sync_sections(old.classes, new.classes); end if;
  exception when others then insert into export.trigger_errors (src, err) values ('settings', sqlerrm); end;
  return null;
end $$;

drop trigger if exists zz_export_students on public.students;
create trigger zz_export_students after insert or update or delete on public.students
  for each row execute function export.on_student();
drop trigger if exists zz_export_attendance on public.attendance;
create trigger zz_export_attendance after insert or update or delete on public.attendance
  for each row execute function export.on_attendance();
drop trigger if exists zz_export_teachers on public.teachers;
create trigger zz_export_teachers after insert or update or delete on public.teachers
  for each row execute function export.on_teacher();
drop trigger if exists zz_export_staff_profiles on public.staff_profiles;
create trigger zz_export_staff_profiles after insert or update on public.staff_profiles
  for each row execute function export.on_staff_profile();
drop trigger if exists zz_export_settings on public.settings;
create trigger zz_export_settings after update of classes on public.settings
  for each row execute function export.on_settings();

-- ───────────── تعبئة أولى (مرة واحدة) ─────────────
do $$ begin
  perform export.sync_sections(null, (select classes from public.settings where id = 1));
  if not exists (select 1 from export.enrollments) then
    perform export.sync_enrollment(s) from public.students s where s.status in ('final', 'reserve') and coalesce(s.class_name, '') <> '';
  end if;
end $$;

-- ───────────── بناء العناصر ─────────────
create or replace function export.student_json(p_id uuid) returns jsonb
language sql stable security definer set search_path = export, public as $$
  with s as (select * from public.students where id = p_id),
       t as (select * from export.tombstones where kind = 'student' and id = p_id),
       m as (select keep_id from export.merges where dup_id = p_id),
       e as (select coalesce(jsonb_agg(jsonb_build_object('id', id, 'program_id', program_id, 'section_id', section_id, 'status', status,
                     'enrolled_at', enrolled_at, 'ended_at', ended_at, 'reason', reason) order by enrolled_at), '[]') as a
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
    'extra', coalesce((select jsonb_build_object('registration_status', status, 'guardian_relation', nullif(guardian_relation, '')) from s), '{}'),
    'updated_at', (select at from export.touch where kind = 'student' and id = p_id),
    'deleted', exists (select 1 from t),
    'deleted_at', (select deleted_at from t),
    'delete_reason', (select case when exists (select 1 from m) then 'merged' else 'deleted' end from t),
    'merged_into', (select keep_id from m))
$$;

-- ───────────── دوال الواجهة (anon + مفتاح التكامل) ─────────────
create or replace function public.export_ping() returns jsonb
language plpgsql security definer set search_path = export, public as $$
declare k uuid := export.assert_key(null);
begin
  perform export.done(k, 'ping', 0);
  return jsonb_build_object('ok', true, 'server_time', now(), 'schema_version', export.schema_version());
end $$;

create or replace function public.export_teachers(p_updated_since timestamptz default null, p_limit int default 500, p_cursor text default null) returns jsonb
language plpgsql security definer set search_path = export, public as $$
declare k uuid := export.assert_key('teachers'); c record; lim int := export.lim(p_limit); items jsonb;
begin
  c := export.cur_dec(p_cursor);
  with live as (
    select t.id, jsonb_build_object('id', t.id, 'full_name', t.name, 'phone', export.phone(p.data ->> 'phone'),
             'gender', case p.data ->> 'gender' when 'ذكر' then 'male' when 'أنثى' then 'female' end,
             'active', t.visible and exists (select 1 from export.sections s where s.teacher_id = t.id and s.deleted_at is null),
             'deleted', false) as j,
           greatest(t.updated_at, x.at) as u
      from public.teachers t left join public.staff_profiles p on p.staff_id = t.id
      left join export.touch x on x.kind = 'teacher' and x.id = t.id
  ), gone as (
    select id, jsonb_build_object('id', id, 'full_name', snapshot ->> 'full_name', 'phone', null, 'gender', null, 'active', false, 'deleted', true) as j,
           deleted_at as u
      from export.tombstones where kind = 'teacher' and not exists (select 1 from public.teachers t where t.id = tombstones.id)
  ), r as (
    select * from (select * from live union all select * from gone) a
     where (u, id) > (c.ts, c.id) and (p_updated_since is null or u > p_updated_since)
     order by u, id limit lim + 1
  )
  select coalesce(jsonb_agg(j || jsonb_build_object('updated_at', u, '_c', export.cur_enc(u, id)) order by u, id), '[]') into items from r;
  return export.page(k, 'teachers', items, lim);
end $$;

-- يقص الصفحة ويضع next_cursor، ويسجّل الطلب
create or replace function export.page(p_key uuid, p_fn text, p_items jsonb, p_lim int) returns jsonb
language plpgsql as $$
declare more boolean := jsonb_array_length(p_items) > p_lim; page jsonb; nxt text;
begin
  select coalesce(jsonb_agg(x - '_c' order by i), '[]'), max(case when i = least(jsonb_array_length(p_items), p_lim) then x ->> '_c' end)
    into page, nxt
    from jsonb_array_elements(p_items) with ordinality as e(x, i) where i <= p_lim;
  perform export.done(p_key, p_fn, jsonb_array_length(page));
  return jsonb_build_object('items', page, 'next_cursor', case when more then nxt end, 'has_more', more,
                            'server_time', now(), 'schema_version', export.schema_version());
end $$;

create or replace function public.export_programs(p_updated_since timestamptz default null, p_limit int default 500, p_cursor text default null) returns jsonb
language plpgsql security definer set search_path = export, public as $$
declare k uuid := export.assert_key('programs'); c record; lim int := export.lim(p_limit); items jsonb;
begin
  c := export.cur_dec(p_cursor);
  with r as (
    select p.id, greatest(p.updated_at, coalesce((select max(updated_at) from export.sections s where s.program_id = p.id), p.updated_at)) as u,
           jsonb_build_object('id', p.id, 'kind', p.kind, 'name', p.name,
             'sections', coalesce((select jsonb_agg(jsonb_build_object('id', s.id, 'name', s.name, 'teacher_id', s.teacher_id,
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

-- الطلاب: كل من سُجِّل في شعبة يومًا (المبدئي الذي لم يُسجَّل لا يُصدَّر)، ومعهم المحذوفون
create or replace function public.export_students(p_updated_since timestamptz default null, p_limit int default 200, p_cursor text default null) returns jsonb
language plpgsql security definer set search_path = export, public as $$
declare k uuid := export.assert_key('students'); c record; lim int := export.lim(p_limit); items jsonb;
begin
  c := export.cur_dec(p_cursor);
  with ids as (
    select x.id, x.at as u from export.touch x
     where x.kind = 'student' and exists (select 1 from export.enrollments e where e.student_id = x.id)
       and (x.at, x.id) > (c.ts, c.id) and (p_updated_since is null or x.at > p_updated_since)
     order by x.at, x.id limit lim + 1
  )
  select coalesce(jsonb_agg(export.student_json(id) || jsonb_build_object('_c', export.cur_enc(u, id)) order by u, id), '[]') into items from ids;
  return export.page(k, 'students', items, lim);
end $$;

create or replace function public.export_attendance_daily(p_from date, p_to date, p_updated_since timestamptz default null,
                                                          p_limit int default 1000, p_cursor text default null) returns jsonb
language plpgsql security definer set search_path = export, public as $$
declare k uuid := export.assert_key('attendance'); c record; lim int := export.lim(p_limit); items jsonb;
begin
  if p_from is null or p_to is null or p_to < p_from then raise sqlstate 'PT400' using message = 'p_from and p_to are required (p_from <= p_to)'; end if;
  if p_to - p_from > 366 then raise sqlstate 'PT400' using message = 'range is limited to 366 days'; end if;
  c := export.cur_dec(p_cursor);
  with live as (
    select export.att_id(a.student_id, a.day) as id, greatest(a.updated_at, x.at) as u,
           jsonb_build_object('student_id', a.student_id, 'date', a.day, 'status', a.status, 'note', nullif(a.note, ''),
                              'recorded_by', nullif(a.recorded_by, ''), 'deleted', false, 'class_name', a.class_name) as j
      from public.attendance a left join export.touch x on x.kind = 'attendance' and x.id = export.att_id(a.student_id, a.day)
     where a.day between p_from and p_to
  ), gone as (
    select t.id, t.deleted_at as u,
           jsonb_build_object('student_id', (t.snapshot ->> 'student_id')::uuid, 'date', (t.snapshot ->> 'date')::date,
                              'status', t.snapshot ->> 'status', 'note', null, 'recorded_by', null, 'deleted', true,
                              'class_name', t.snapshot ->> 'class_name') as j
      from export.tombstones t where t.kind = 'attendance' and (t.snapshot ->> 'date')::date between p_from and p_to
  ), r as (
    select * from (select * from live union all select * from gone) a
     where (u, id) > (c.ts, c.id) and (p_updated_since is null or u > p_updated_since)
     order by u, id limit lim + 1
  ), z as (
    select r.id, r.u, (r.j - 'class_name') || jsonb_build_object(
             'id', r.id,
             'section_id', n.section_id,
             'enrollment_id', (select e.id from export.enrollments e where e.student_id = (r.j ->> 'student_id')::uuid
                                 and e.section_id = n.section_id and e.enrolled_at::date <= (r.j ->> 'date')::date
                                 and (e.ended_at is null or e.ended_at::date >= (r.j ->> 'date')::date)
                               order by e.enrolled_at desc limit 1)) as j
      from r left join export.section_names n on n.name = r.j ->> 'class_name'
  )
  select coalesce(jsonb_agg(j || jsonb_build_object('updated_at', u, '_c', export.cur_enc(u, id)) order by u, id), '[]') into items from z;
  return export.page(k, 'attendance_daily', items, lim);
end $$;

create or replace function public.export_student_changes(p_since_seq bigint default 0, p_limit int default 1000) returns jsonb
language plpgsql security definer set search_path = export, public as $$
declare k uuid := export.assert_key('changes'); lim int := export.lim(p_limit); items jsonb; more boolean; last bigint;
begin
  with r as (select * from export.student_changes where seq > coalesce(p_since_seq, 0) order by seq limit lim + 1)
  select coalesce(jsonb_agg(jsonb_build_object('seq', seq, 'student_id', student_id, 'event', event, 'field', field,
                                               'old', old, 'new', new, 'at', at, 'by', by) order by seq), '[]') into items from r;
  more := jsonb_array_length(items) > lim;
  if more then items := items - lim; end if;
  last := (items -> -1 ->> 'seq')::bigint;
  perform export.done(k, 'student_changes', jsonb_array_length(items));
  return jsonb_build_object('items', items, 'last_seq', coalesce(last, p_since_seq), 'has_more', more,
                            'server_time', now(), 'schema_version', export.schema_version());
end $$;

-- ───────────── الإدارة (المدير العام من الموقع) ─────────────
create or replace function public.export_admin_create_key(p_name text, p_scopes text[]) returns jsonb
language plpgsql security definer set search_path = export, public, extensions as $$
declare raw text; kid uuid;
begin
  if coalesce(public.my_role(), '') <> 'superadmin' then raise exception 'مفاتيح التكامل للمدير العام فقط'; end if;
  if coalesce(trim(p_name), '') = '' then raise exception 'اكتب اسم المفتاح'; end if;
  if p_scopes is null or not (p_scopes <@ array['teachers', 'programs', 'students', 'attendance', 'changes']) then
    raise exception 'نطاقات غير معروفة';
  end if;
  raw := 'rkz_' || encode(gen_random_bytes(24), 'hex');
  insert into export.integration_keys (name, key_hash, scopes, created_by)
    values (trim(p_name), encode(digest(raw, 'sha256'), 'hex'), p_scopes, export.who()) returning id into kid;
  return jsonb_build_object('id', kid, 'key', raw);   -- يُعرض مرة واحدة ولا يُسترجع بعدها
end $$;

create or replace function public.export_admin_revoke_key(p_id uuid) returns void
language plpgsql security definer set search_path = export, public as $$
begin
  if coalesce(public.my_role(), '') <> 'superadmin' then raise exception 'مفاتيح التكامل للمدير العام فقط'; end if;
  update export.integration_keys set active = false, revoked_at = coalesce(revoked_at, now()) where id = p_id;
end $$;

create or replace function public.export_admin_overview(p_log_limit int default 100) returns jsonb
language plpgsql security definer set search_path = export, public as $$
begin
  if coalesce(public.my_role(), '') <> 'superadmin' then raise exception 'مفاتيح التكامل للمدير العام فقط'; end if;
  return jsonb_build_object(
    'keys', coalesce((select jsonb_agg(jsonb_build_object('id', id, 'name', name, 'scopes', scopes, 'active', active, 'created_at', created_at,
              'created_by', created_by, 'last_used_at', last_used_at, 'revoked_at', revoked_at) order by created_at desc) from export.integration_keys), '[]'),
    'log', coalesce((select jsonb_agg(jsonb_build_object('key', k.name, 'fn', l.fn, 'at', l.at, 'rows', l.rows) order by l.at desc)
              from (select * from export.request_log order by at desc limit least(greatest(coalesce(p_log_limit, 100), 1), 500)) l
              join export.integration_keys k on k.id = l.key_id), '[]'),
    'trigger_errors', coalesce((select jsonb_agg(jsonb_build_object('at', at, 'src', src, 'err', err) order by at desc)
              from (select * from export.trigger_errors order by at desc limit 20) e), '[]'));
end $$;

-- دمج مكرَّرين: يسجّل أن p_dup هو p_keep ولا يمسّ بيانات الموقع؛ يُحذف المكرّر بعدها من الموقع كالمعتاد
create or replace function public.export_admin_mark_merged(p_dup uuid, p_keep uuid) returns void
language plpgsql security definer set search_path = export, public as $$
begin
  if coalesce(public.my_role(), '') <> 'superadmin' then raise exception 'للمدير العام فقط'; end if;
  if p_dup = p_keep or not exists (select 1 from public.students where id = p_keep) then raise exception 'اختر سجلين مختلفين والباقي موجود'; end if;
  insert into export.merges (dup_id, keep_id, by) values (p_dup, p_keep, export.who())
    on conflict (dup_id) do update set keep_id = excluded.keep_id, at = now(), by = excluded.by;
  perform export.log_change(p_dup, 'merged', 'merged_into', null, to_jsonb(p_keep));
  perform export.bump('student', p_keep);
end $$;

-- ───────────── الصلاحيات ─────────────
revoke all on all functions in schema export from public, anon, authenticated;
do $$ declare f text; begin
  foreach f in array array['export_ping()',
    'export_teachers(timestamptz, int, text)', 'export_programs(timestamptz, int, text)', 'export_students(timestamptz, int, text)',
    'export_attendance_daily(date, date, timestamptz, int, text)', 'export_student_changes(bigint, int)'] loop
    execute format('revoke all on function public.%s from public, authenticated', f);
    execute format('grant execute on function public.%s to anon', f);
  end loop;
  foreach f in array array['export_admin_create_key(text, text[])', 'export_admin_revoke_key(uuid)',
    'export_admin_overview(int)', 'export_admin_mark_merged(uuid, uuid)'] loop
    execute format('revoke all on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

notify pgrst, 'reload schema';
