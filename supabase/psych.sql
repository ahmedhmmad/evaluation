-- الدعم النفسي (وحدة الإرشاد النفسي والتوجيه الطلابي): الاستشارات، المتابعة، الجلسات الفردية، حصص التوجيه الجمعي.
-- دور جديد «مرشد نفسي» (counselor) يُدخل ويعدّل، والمدير يطّلع ويعتمد، ومدير النظام كل شيء.
-- السجلات سرية: قواعدها تقرأ دور الحساب من profiles مباشرة لا من my_role()، فلا تفتحها «صلاحيات الموظفين».
-- شغّل students.sql وmanager.sql وstaff_perms.sql قبله، ثم هذا الملف في محرر SQL في Supabase.
-- يمكن إعادة تشغيله بأمان: يضيف فقط، ولا يغيّر أي بيانات قائمة.
begin;

do $$ begin
  if to_regclass('public.students') is null or to_regprocedure('public.my_role()') is null then
    raise exception 'شغّل schema.sql وstudents.sql أولًا، ثم أعد تشغيل هذا الملف';
  end if;
end $$;

alter table public.profiles drop constraint if exists profiles_role_check;
alter table public.profiles add constraint profiles_role_check
  check (role in ('pending', 'viewer', 'teacher', 'registrar', 'supervisor', 'manager', 'superadmin', 'attclerk', 'counselor'));   -- keep in step with attendance_clerk.sql

-- دور إضافي: حساب يبقى على دوره (معلم مثلًا) ويعمل في القسم كالمرشد. لا يضعه إلا مدير النظام (قاعدة profiles_update)
alter table public.profiles add column if not exists psych_counselor boolean not null default false;

-- دور إضافي: حساب يبقى على دوره (معلم مثلًا) ويعمل في القسم كالمرشد. لا يضعه إلا مدير النظام (قاعدة profiles_update)
alter table public.profiles add column if not exists psych_counselor boolean not null default false;

create table if not exists public.psych_consultations (
  id uuid primary key default gen_random_uuid(),
  student_id uuid references public.students (id) on delete set null,
  student_name text not null default '',   -- اسمه وصفه وقت التسجيل، فيبقى السجل بعد نقله أو حذفه
  class_name text not null default '',
  day date not null,
  kind text not null check (kind in ('individual', 'group', 'family', 'urgent', 'followup')),
  problem text not null default '' check (length(problem) <= 4000),
  note text not null default '' check (length(note) <= 4000),
  source text not null check (source in ('self', 'teacher', 'admin', 'parent', 'observed')),
  created_by uuid,
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.psych_followups (
  id uuid primary key default gen_random_uuid(),
  student_id uuid references public.students (id) on delete set null,
  student_name text not null default '',
  class_name text not null default '',
  day date not null,
  problem text not null check (problem in ('psych', 'social', 'educational', 'behavior', 'health', 'other')),
  note text not null default '' check (length(note) <= 4000),
  created_by uuid,
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.psych_sessions (
  id uuid primary key default gen_random_uuid(),
  student_id uuid references public.students (id) on delete set null,
  student_name text not null default '',
  class_name text not null default '',
  day date not null,
  domain text not null check (domain in ('psych', 'social', 'educational', 'behavior', 'health')),
  goal text not null default '' check (length(goal) <= 4000),
  techniques text not null default '' check (length(techniques) <= 4000),
  process text not null default '' check (length(process) <= 4000),   -- سير الجلسة
  recommendations text not null default '' check (length(recommendations) <= 4000),
  status text not null default 'draft' check (status in ('draft', 'review', 'approved')),
  sent_by text not null default '',
  approver_note text not null default '',
  approved_by text not null default '',
  approved_at timestamptz,
  created_by uuid,
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create table if not exists public.psych_groups (
  id uuid primary key default gen_random_uuid(),
  day date not null,
  class_names text[] not null check (cardinality(class_names) between 1 and 30),
  topic text not null default '' check (length(topic) <= 4000),
  goals text not null default '' check (length(goals) <= 4000),
  tools text not null default '' check (length(tools) <= 4000),
  points text not null default '' check (length(points) <= 4000),
  recommendations text not null default '' check (length(recommendations) <= 4000),
  status text not null default 'draft' check (status in ('draft', 'review', 'approved')),
  sent_by text not null default '',
  approver_note text not null default '',
  approved_by text not null default '',
  approved_at timestamptz,
  created_by uuid,
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists psych_consultations_day_idx on public.psych_consultations (day);
create index if not exists psych_followups_day_idx on public.psych_followups (day);
create index if not exists psych_sessions_day_idx on public.psych_sessions (day);
create index if not exists psych_groups_day_idx on public.psych_groups (day);

-- دور الحساب في القسم: admin أو counselor أو director، وفارغ لمن ليس له فيه شيء
create or replace function public.psych_role() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((
    select case
      when p.role = 'superadmin' then 'admin'
      when p.role = 'counselor' then 'counselor'
      when p.role = 'manager' and coalesce(to_jsonb(p) ->> 'read_only', 'false') <> 'true'
        and coalesce(to_jsonb(p) ->> 'role_title', '') <> 'general_supervisor' then 'director'
      when p.psych_counselor and p.role not in ('manager', 'pending') then 'counselor'
      else '' end
    from public.profiles p where p.id = auth.uid()), '')
$$;
revoke execute on function public.psych_role() from public, anon;
grant execute on function public.psych_role() to authenticated;

create or replace function public.psych_name() returns text
language sql stable security definer set search_path = public as $$
  select coalesce((select nullif(full_name, '') from public.profiles where id = auth.uid()), '')
$$;
revoke execute on function public.psych_name() from public, anon, authenticated;

-- من سجّل واسم الطالب وصفه تكتبها القاعدة
create or replace function public.psych_stamp() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  -- الاستعادة من نسخة احتياطية تُدخل السجل كما كان (psych_restore وحدها تضبط هذا)
  if coalesce(current_setting('psych.restore', true), '') = 'on' then return new; end if;
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    new.created_by_name := public.psych_name();
  end if;
  if tg_table_name <> 'psych_groups' then
    -- حذف الطالب يفرّغ student_id فيبقى الاسم والصف كما حُفظا
    if tg_op = 'INSERT' or (new.student_id is not null and new.student_id is distinct from old.student_id) then
      select s.full_name, s.class_name into new.student_name, new.class_name from public.students s where s.id = new.student_id;
      new.student_name := coalesce(new.student_name, '');
      new.class_name := coalesce(new.class_name, '');
    end if;
    if tg_op = 'UPDATE' and new.student_id is null and old.student_id is not null then return new; end if;
  end if;
  new.updated_at := clock_timestamp();
  return new;
end $$;
revoke all on function public.psych_stamp() from public, anon, authenticated;

do $$ declare t text; docs boolean; begin
  foreach t in array array['psych_consultations', 'psych_followups', 'psych_sessions', 'psych_groups'] loop
    execute format('drop trigger if exists psych_stamp on public.%I', t);
    execute format('create trigger psych_stamp before insert or update on public.%I for each row execute function public.psych_stamp()', t);
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant select, delete on public.%I to authenticated', t);
    -- ما أُرسل أو اعتُمد لا يُعدَّل ولا يُحذف
    docs := t in ('psych_sessions', 'psych_groups');
    execute format('drop policy if exists %I on public.%I', t || '_read', t);
    execute format('create policy %I on public.%I for select to authenticated using (public.psych_role() <> '''')', t || '_read', t);
    execute format('drop policy if exists %I on public.%I', t || '_add', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (public.psych_role() in (''counselor'', ''admin''))', t || '_add', t);
    execute format('drop policy if exists %I on public.%I', t || '_edit', t);
    execute format('create policy %I on public.%I for update to authenticated using (public.psych_role() in (''counselor'', ''admin'')%s) with check (public.psych_role() in (''counselor'', ''admin''))',
      t || '_edit', t, case when docs then ' and status = ''draft''' else '' end);
    execute format('drop policy if exists %I on public.%I', t || '_remove', t);
    execute format('create policy %I on public.%I for delete to authenticated using (public.psych_role() in (''counselor'', ''admin'')%s)',
      t || '_remove', t, case when docs then ' and status = ''draft''' else '' end);
  end loop;
end $$;

grant insert (student_id, day, kind, problem, note, source), update (day, kind, problem, note, source) on public.psych_consultations to authenticated;
grant insert (student_id, day, problem, note), update (day, problem, note) on public.psych_followups to authenticated;
grant insert (student_id, day, domain, goal, techniques, process, recommendations), update (day, domain, goal, techniques, process, recommendations) on public.psych_sessions to authenticated;
grant insert (day, class_names, topic, goals, tools, points, recommendations), update (day, class_names, topic, goals, tools, points, recommendations) on public.psych_groups to authenticated;

-- المرشد يأخذ من الطالب اسمه وصفه فقط
create or replace function public.psych_students() returns table (id uuid, full_name text, class_name text)
language sql stable security definer set search_path = public as $$
  select s.id, s.full_name, s.class_name from public.students s where public.psych_role() <> '' order by s.full_name
$$;
revoke execute on function public.psych_students() from public, anon;
grant execute on function public.psych_students() to authenticated;

create or replace function public.set_psych_status(p_kind text, p_id uuid, p_to text, p_note text default '', p_seen timestamptz default null)
returns void
language plpgsql security definer set search_path = public as $$
declare
  t text := case p_kind when 'session' then 'psych_sessions' when 'group' then 'psych_groups' end;
  me text := public.psych_role();
  cur record;
begin
  if t is null then raise exception 'نوع غير معروف'; end if;
  execute format('select status, updated_at from public.%I where id = $1 for update', t) into cur using p_id;
  if cur.status is null then raise exception 'السجل غير موجود. حدّث الصفحة.'; end if;
  if cur.updated_at is distinct from p_seen then raise exception 'تغيّر السجل بعد أن فتحته. حدّث الصفحة.'; end if;
  if cur.status = 'draft' and p_to = 'review' and me in ('counselor', 'admin') then
    execute format('update public.%I set status = $2, sent_by = $3, approver_note = '''' where id = $1', t) using p_id, p_to, public.psych_name();
  elsif cur.status = 'review' and p_to = 'approved' and me in ('director', 'admin') then
    execute format('update public.%I set status = $2, approved_by = $3, approved_at = now(), approver_note = '''' where id = $1', t) using p_id, p_to, public.psych_name();
  elsif cur.status in ('review', 'approved') and p_to = 'draft' and me in ('director', 'admin') then
    if btrim(coalesce(p_note, '')) = '' then raise exception 'اكتب ملاحظة تبيّن المطلوب تعديله'; end if;
    execute format('update public.%I set status = $2, approver_note = $3, approved_by = '''', approved_at = null where id = $1', t) using p_id, p_to, left(btrim(p_note), 4000);
  else
    raise exception 'غير مصرح بهذه الخطوة';
  end if;
end $$;
revoke execute on function public.set_psych_status(text, uuid, text, text, timestamptz) from public, anon;
grant execute on function public.set_psych_status(text, uuid, text, text, timestamptz) to authenticated;

-- استعادة من ملف النسخة: تُضاف السجلات الناقصة كما كانت، ولا يُمس سجل قائم
create or replace function public.psych_restore(p_table text, p_rows jsonb) returns int
language plpgsql security definer set search_path = public as $$
declare n int;
begin
  if public.psych_role() <> 'admin' then raise exception 'غير مصرح'; end if;
  if p_table not in ('psych_consultations', 'psych_followups', 'psych_sessions', 'psych_groups') then raise exception 'جدول غير مسموح'; end if;
  perform set_config('psych.restore', 'on', true);
  if p_table <> 'psych_groups' then
    -- طالب حُذف بعد النسخة: يعود السجل باسمه وصفه دون ربط
    p_rows := (select coalesce(jsonb_agg(case when exists (select 1 from public.students s where s.id::text = r ->> 'student_id') then r else r - 'student_id' end), '[]'::jsonb)
      from jsonb_array_elements(p_rows) r);
  end if;
  execute format('insert into public.%I select * from jsonb_populate_recordset(null::public.%I, $1) on conflict (id) do nothing', p_table, p_table) using p_rows;
  get diagnostics n = row_count;
  perform set_config('psych.restore', 'off', true);
  return n;
end $$;
revoke execute on function public.psych_restore(text, jsonb) from public, anon;
grant execute on function public.psych_restore(text, jsonb) to authenticated;

commit;
