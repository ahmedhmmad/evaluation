-- الأرشيف: وثائق المدرسة المحفوظة (شاشة «الأرشيف» #/archive).
-- ثلاثة أنواع من الوثائق:
--   snapshot: لقطة من النظام — تقرير أُنشئ في الموقع (مثل تقرير شهر) وحُفظت ورقته المطبوعة كما هي (html) فلا تتغير بعدها.
--   upload:   ملف مرفوع من خارج النظام (PDF أو صورة) في Cloudflare R2 عبر دالة staff-files (إجراءات archive_*).
--   minutes:  محضر اجتماع يُكتب في نموذج داخل الموقع: مسودة ← بانتظار الاعتماد ← معتمد ومؤرشف.
-- كل وثيقة معتمدة مقفلة: لا يتغير منها شيء (القاعدة نفسها ترفض)، ولا تُحذف فعليًا بل تُخفى مع سبب الحذف ومن حذفها.
-- الصلاحيات لكل تصنيف: عرض، إضافة، اعتماد، حذف — لكل دور (المدير، المشرف التربوي، المسجِّل، المعلمون، المحفظون).
-- مدير النظام له كل شيء دائمًا، والجهة المشرفة (مشاهدة فقط) لا تكتب شيئًا.
-- تصنيف «يرى المحضر من حضره فقط»: من له العرض وحده يرى وثائقه التي هو من حضورها فقط.
-- شغّل هذا الملف مرة في محرر SQL في Supabase (بعد teacher_papers.sql و outside_accounts.sql). لا يغيّر أي بيانات موجودة.

create table if not exists public.archive_categories (
  id uuid primary key default gen_random_uuid(),
  key text unique,                                   -- التصنيفات الافتراضية: monthly, minutes, circulars, mail, exams
  name text not null,
  icon text not null default 'archive',
  color text not null default '#647CB0',
  sort int not null default 100,
  active boolean not null default true,
  attendees_only boolean not null default false,
  perms jsonb not null default '{"view":[],"add":[],"approve":[],"delete":[]}'::jsonb,
  created_at timestamptz not null default now()
);

create table if not exists public.archive_docs (
  id uuid primary key default gen_random_uuid(),
  year int not null default extract(year from now())::int,
  seq int,
  code text not null default '',                     -- الرقم الأرشيفي: أ/2026/0042
  category_id uuid not null references public.archive_categories (id),
  parent_id uuid references public.archive_docs (id) on delete cascade,   -- مرفق محضر
  kind text not null check (kind in ('snapshot', 'upload', 'minutes')),
  status text not null default 'approved' check (status in ('draft', 'pending', 'approved')),
  title text not null,
  period text not null default '',                   -- الشهر 2026-11 (للتقارير الشهرية)
  doc_date date,
  tags text[] not null default '{}',
  note text not null default '',
  source text not null default '',                   -- اسم التقرير ووصفه (للقطات)
  meta jsonb not null default '{}'::jsonb,           -- المراسلات: dir, ref, party, letter_date — المحضر: بياناته كاملة
  attendees uuid[] not null default '{}',            -- العاملون الحاضرون (لتصنيف «من حضره فقط»)
  html text,                                         -- اللقطة: ورقة التقرير كاملة
  file_key text,
  file_name text,
  mime text,
  size bigint,
  file_ok boolean not null default false,
  created_by uuid default auth.uid(),
  created_name text not null default '',
  created_at timestamptz not null default now(),
  approved_name text not null default '',
  approved_at timestamptz,
  deleted_at timestamptz,
  deleted_name text not null default '',
  delete_reason text not null default ''
);
create index if not exists archive_docs_cat_idx on public.archive_docs (category_id, created_at desc);
create index if not exists archive_docs_parent_idx on public.archive_docs (parent_id);

create table if not exists public.archive_log (
  id bigserial primary key,
  doc_id uuid not null references public.archive_docs (id) on delete cascade,
  action text not null,                              -- create, submit, approve, edit, delete, view, download, print
  by_uid uuid default auth.uid(),
  by_name text not null default '',
  at timestamptz not null default now()
);
create index if not exists archive_log_doc_idx on public.archive_log (doc_id, at);

-- التصنيفات الافتراضية (لا تُعاد إضافتها إن وُجدت)
insert into public.archive_categories (key, name, icon, color, sort, attendees_only, perms) values
  ('monthly', 'التقارير الشهرية', 'report', '#647CB0', 1, false, '{"view":["manager","supervisor"],"add":[],"approve":[],"delete":[]}'),
  ('minutes', 'محاضر الاجتماعات', 'meeting', '#A57D30', 2, true, '{"view":["manager","supervisor","registrar","teacher","memorizer"],"add":["supervisor"],"approve":["manager"],"delete":[]}'),
  ('circulars', 'التعاميم والقرارات', 'decision', '#A65F58', 3, false, '{"view":["manager","supervisor","registrar","teacher","memorizer"],"add":[],"approve":[],"delete":[]}'),
  ('mail', 'المراسلات', 'mail', '#408675', 4, false, '{"view":["manager"],"add":["registrar"],"approve":[],"delete":[]}'),
  ('exams', 'الاختبارات والنتائج', 'exam', '#745F98', 5, false, '{"view":["manager","supervisor"],"add":["supervisor"],"approve":[],"delete":[]}')
on conflict (key) do nothing;

-- دور المستخدم في مصفوفة الصلاحيات: superadmin, manager, supervisor, registrar, teacher, memorizer
create or replace function public.archive_role() returns text
language sql stable security definer set search_path = public as $$
  select case r
    when 'teacher' then case when exists (select 1 from teachers t where t.id = public.my_teacher_id() and t.category = 'محفظون') then 'memorizer' else 'teacher' end
    else r end
  from (select public.my_role() as r) x
$$;

-- هل له هذا الإجراء في التصنيف؟ p_act: view, add, approve, delete
create or replace function public.archive_can(p_cat uuid, p_act text) returns boolean
language sql stable security definer set search_path = public as $$
  select case
    when public.my_role() = 'superadmin' then true
    when p_act <> 'view' and coalesce(public.my_read_only(), false) then false
    else coalesce((select (c.perms -> p_act) ? public.archive_role() or (p_act = 'view' and ((c.perms -> 'add') ? public.archive_role() or (c.perms -> 'approve') ? public.archive_role()))
                   from archive_categories c where c.id = p_cat and (c.active or p_act = 'view')), false)
  end
$$;

-- هل يرى هذه الوثيقة؟ (التصنيف، ثم «من حضره فقط»)
create or replace function public.archive_doc_visible(p_cat uuid, p_attendees uuid[], p_by uuid) returns boolean
language sql stable security definer set search_path = public as $$
  select public.my_role() = 'superadmin' or (
    public.archive_can(p_cat, 'view') and (
      not coalesce((select attendees_only from archive_categories where id = p_cat), false)
      or public.archive_can(p_cat, 'add') or public.archive_can(p_cat, 'approve') or public.archive_can(p_cat, 'delete')
      or p_by = auth.uid() or public.my_teacher_id() = any (coalesce(p_attendees, '{}'))))
$$;

create or replace function public.archive_my_name() returns text
language sql stable security definer set search_path = public as $$
  select coalesce(nullif(p.full_name, ''), split_part(u.email, '@', 1), '')
  from auth.users u left join profiles p on p.id = u.id where u.id = auth.uid()
$$;

-- قبل الإضافة: الرقم الأرشيفي، صاحب الوثيقة، والحالة
create or replace function public.archive_docs_ins() returns trigger
language plpgsql security definer set search_path = public as $$
begin
  new.created_by := auth.uid();
  new.created_name := coalesce(public.archive_my_name(), '');
  new.created_at := now();
  new.deleted_at := null; new.deleted_name := ''; new.delete_reason := '';
  new.file_ok := false;
  new.year := extract(year from now())::int;
  perform pg_advisory_xact_lock(hashtext('archive_seq_' || new.year));
  select coalesce(max(seq), 0) + 1 into new.seq from archive_docs where year = new.year;
  new.code := 'أ/' || new.year || '/' || lpad(new.seq::text, 4, '0');
  if new.kind <> 'minutes' then new.status := 'approved'; end if;
  if new.kind = 'minutes' and new.status = 'approved' and not public.archive_can(new.category_id, 'approve') then new.status := 'pending'; end if;
  if new.status = 'approved' then new.approved_name := new.created_name; new.approved_at := now();
  else new.approved_name := ''; new.approved_at := null; end if;
  return new;
end $$;
drop trigger if exists archive_docs_ins on public.archive_docs;
create trigger archive_docs_ins before insert on public.archive_docs for each row execute function public.archive_docs_ins();

-- قبل التعديل: المعتمد مقفل، والحذف إخفاء بسبب، والاعتماد لمن له الاعتماد
create or replace function public.archive_docs_upd() returns trigger
language plpgsql security definer set search_path = public as $$
declare reason text;
begin
  if old.deleted_at is not null then raise exception 'هذه الوثيقة محذوفة'; end if;
  -- حذف (إخفاء)
  if new.deleted_at is not null then
    if not public.archive_can(old.category_id, 'delete') then raise exception 'ليست لديك صلاحية حذف وثائق هذا التصنيف'; end if;
    if coalesce(trim(new.delete_reason), '') = '' then raise exception 'اكتب سبب الحذف'; end if;
    reason := trim(new.delete_reason);
    new := old; -- لا يتغير شيء غير الحذف
    new.deleted_at := now(); new.deleted_name := coalesce(public.archive_my_name(), ''); new.delete_reason := reason;
    return new;
  end if;
  -- اكتمال رفع الملف: يسجّله صاحب الوثيقة مرة واحدة
  if old.status = 'approved' then
    if new.file_ok and not old.file_ok and old.created_by = auth.uid() then new := old; new.file_ok := true; return new; end if;
    raise exception 'الوثيقة مؤرشفة (نسخة ثابتة) ولا تُعدَّل';
  end if;
  -- مسودة أو بانتظار الاعتماد: يعدّلها صاحبها (ما دامت له الإضافة) أو من له الاعتماد
  if not ((old.created_by = auth.uid() and public.archive_can(old.category_id, 'add')) or public.archive_can(old.category_id, 'approve')) then
    raise exception 'ليست لديك صلاحية تعديل هذه الوثيقة';
  end if;
  if new.category_id <> old.category_id and not public.archive_can(new.category_id, 'add') then raise exception 'ليست لديك صلاحية الإضافة إلى هذا التصنيف'; end if;
  new.id := old.id; new.year := old.year; new.seq := old.seq; new.code := old.code; new.kind := old.kind; new.parent_id := old.parent_id;
  new.created_by := old.created_by; new.created_name := old.created_name; new.created_at := old.created_at;
  new.file_key := old.file_key; new.html := old.html;
  new.deleted_name := ''; new.delete_reason := '';
  if new.file_ok is distinct from old.file_ok and not (new.file_ok and old.created_by = auth.uid()) then new.file_ok := old.file_ok; end if;
  if new.status = 'approved' then
    if not public.archive_can(old.category_id, 'approve') then raise exception 'الاعتماد لمن له صلاحية اعتماد هذا التصنيف'; end if;
    new.approved_name := coalesce(public.archive_my_name(), ''); new.approved_at := now();
  else new.approved_name := ''; new.approved_at := null; end if;
  return new;
end $$;
drop trigger if exists archive_docs_upd on public.archive_docs;
create trigger archive_docs_upd before update on public.archive_docs for each row execute function public.archive_docs_upd();

-- سجل الوثيقة: الإنشاء والإرسال والاعتماد والتعديل والحذف تلقائيًا
create or replace function public.archive_docs_log() returns trigger
language plpgsql security definer set search_path = public as $$
declare a text;
begin
  if tg_op = 'INSERT' then a := case when new.status = 'approved' and new.kind <> 'minutes' then 'create' when new.status = 'approved' then 'approve' else 'create' end;
  elsif new.deleted_at is not null and old.deleted_at is null then a := 'delete';
  elsif new.status = 'approved' and old.status <> 'approved' then a := 'approve';
  elsif new.status = 'pending' and old.status <> 'pending' then a := 'submit';
  elsif new.file_ok and not old.file_ok then return null;
  else a := 'edit'; end if;
  insert into archive_log (doc_id, action, by_uid, by_name) values (new.id, a, auth.uid(), coalesce(public.archive_my_name(), ''));
  return null;
end $$;
drop trigger if exists archive_docs_log on public.archive_docs;
create trigger archive_docs_log after insert or update on public.archive_docs for each row execute function public.archive_docs_log();

alter table public.archive_categories enable row level security;
alter table public.archive_docs enable row level security;
alter table public.archive_log enable row level security;
revoke all on public.archive_categories, public.archive_docs, public.archive_log from anon;
grant select, insert, update, delete on public.archive_categories to authenticated;
grant select, insert, update on public.archive_docs to authenticated;
grant select, insert on public.archive_log to authenticated;
grant usage, select on sequence public.archive_log_id_seq to authenticated;

drop policy if exists archive_categories_read on public.archive_categories;
create policy archive_categories_read on public.archive_categories for select to authenticated using (public.my_role() <> 'pending');
drop policy if exists archive_categories_admin on public.archive_categories;
create policy archive_categories_admin on public.archive_categories for all to authenticated
  using (public.my_role() = 'superadmin') with check (public.my_role() = 'superadmin');

drop policy if exists archive_docs_read on public.archive_docs;
create policy archive_docs_read on public.archive_docs for select to authenticated
  using ((deleted_at is null or public.my_role() = 'superadmin') and public.archive_doc_visible(category_id, attendees, created_by));
drop policy if exists archive_docs_add on public.archive_docs;
create policy archive_docs_add on public.archive_docs for insert to authenticated
  with check (public.archive_can(category_id, 'add'));
drop policy if exists archive_docs_edit on public.archive_docs;
create policy archive_docs_edit on public.archive_docs for update to authenticated
  using (public.archive_doc_visible(category_id, attendees, created_by)) with check (true);

drop policy if exists archive_log_read on public.archive_log;
create policy archive_log_read on public.archive_log for select to authenticated
  using (exists (select 1 from public.archive_docs d where d.id = doc_id));
drop policy if exists archive_log_add on public.archive_log;
create policy archive_log_add on public.archive_log for insert to authenticated
  with check (by_uid = auth.uid() and action in ('view', 'download', 'print') and exists (select 1 from public.archive_docs d where d.id = doc_id));

revoke execute on function public.archive_role(), public.archive_can(uuid, text), public.archive_doc_visible(uuid, uuid[], uuid), public.archive_my_name() from public, anon;
grant execute on function public.archive_role(), public.archive_can(uuid, text), public.archive_doc_visible(uuid, uuid[], uuid), public.archive_my_name() to authenticated;
