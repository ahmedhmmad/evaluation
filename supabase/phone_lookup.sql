-- صفحة «لمن هذا الرقم؟» (phones.html): يكتب المعلم رقمًا أو جزءًا منه أو اسم طالب فيرى الطالب وشعبته وأرقامه
-- (جوال ولي الأمر، الجوال البديل، واتساب الطالب، جوال الطالب). لا تحتاج تسجيل دخول، لكنها تطلب رمز مرور موحّدًا
-- يضعه المسؤول من «الإعدادات والمستخدمون» ويعرفه معلمو الأكاديمية فقط. يُحفظ الرمز مشفّرًا (bcrypt) ولا يظهر بعد حفظه.
-- بعد 10 محاولات خاطئة تتوقف الصفحة 15 دقيقة لكل من يستعملها. النتائج 30 طالبًا على الأكثر في كل بحث.
-- شغّل هذا الملف مرة في محرر SQL في Supabase. لا يغيّر أي بيانات موجودة.
create extension if not exists pgcrypto;

create table if not exists public.phone_lookup_pin (
  id int primary key default 1 check (id = 1),
  pin_hash text,
  set_at timestamptz,
  fails int not null default 0,
  locked_until timestamptz
);
insert into public.phone_lookup_pin (id) values (1) on conflict do nothing;
alter table public.phone_lookup_pin enable row level security;
revoke all on public.phone_lookup_pin from anon, authenticated;

create or replace function public.set_phone_lookup_pin(p_pin text) returns void
language plpgsql security definer set search_path = public, extensions as $$
begin
  if public.my_role() <> 'superadmin' then raise exception 'not allowed'; end if;
  if length(coalesce(trim(p_pin), '')) < 4 then raise exception 'الرمز 4 أحرف أو أرقام على الأقل'; end if;
  update phone_lookup_pin set pin_hash = crypt(trim(p_pin), gen_salt('bf')), set_at = now(), fails = 0, locked_until = null where id = 1;
end $$;
revoke all on function public.set_phone_lookup_pin(text) from public, anon;
grant execute on function public.set_phone_lookup_pin(text) to authenticated;

-- الرقم بصيغة واحدة: أرقام فقط (والعربية تُحوَّل)، بلا 00 أو مفتاح الدولة (20 / 970 / 972) في أوله، وبلا الصفر الأول.
-- فيصير 01012345678 و1012345678 و00201012345678 و+20 101 234 5678 كلها 1012345678.
create or replace function public.phone_canon(p text) returns text
language sql immutable as $$
  select regexp_replace(regexp_replace(regexp_replace(
    regexp_replace(translate(coalesce(p, ''), '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '\D', '', 'g'),
    '^00', ''), '^(20|970|972)(?=\d{9})', ''), '^0+', '')
$$;

-- الاسم بصيغة واحدة: أ إ آ ← ا، ة ← ه، ى ← ي، بلا تشكيل ومسافات زائدة
create or replace function public.name_canon(p text) returns text
language sql immutable as $$
  select regexp_replace(trim(translate(regexp_replace(coalesce(p, ''), '[ًٌٍَُِّْـ]', '', 'g'), 'أإآةى', 'اااهي')), '\s+', ' ', 'g')
$$;

create or replace function public.phone_lookup(p_pin text, p_q text) returns jsonb
language plpgsql security definer set search_path = public, extensions as $$
declare
  k phone_lookup_pin;
  q text := trim(coalesce(p_q, ''));
  qd text := public.phone_canon(p_q);
  qn text := public.name_canon(p_q);
  by_phone boolean;
  res jsonb;
begin
  select * into k from phone_lookup_pin where id = 1 for update;
  if k.pin_hash is null then return jsonb_build_object('error', 'nopin'); end if;
  if k.locked_until is not null and k.locked_until > now() then return jsonb_build_object('error', 'locked'); end if;
  if crypt(coalesce(trim(p_pin), ''), k.pin_hash) <> k.pin_hash then
    update phone_lookup_pin set
      locked_until = case when fails + 1 >= 10 then now() + interval '15 minutes' end,
      fails = case when fails + 1 >= 10 then 0 else fails + 1 end
    where id = 1;
    return jsonb_build_object('error', 'pin');
  end if;
  update phone_lookup_pin set fails = 0, locked_until = null where id = 1 and fails <> 0;

  -- رقم إن لم يكن فيه حروف عربية أو لاتينية
  by_phone := q !~ '[A-Za-zء-ي]';
  if by_phone and length(qd) < 4 then return jsonb_build_object('error', 'short'); end if;
  if not by_phone and length(replace(qn, ' ', '')) < 3 then return jsonb_build_object('error', 'short'); end if;

  select coalesce(jsonb_agg(r order by r ->> 'class_name', r ->> 'full_name'), '[]'::jsonb) into res from (
    select jsonb_build_object('full_name', x.full_name, 'class_name', x.class_name, 'guardian_name', x.guardian_name,
      'phone', x.phone, 'alt_phone', x.details ->> 'alt_phone', 'whatsapp', x.whatsapp, 'student_phone', x.details ->> 'student_phone') r
    from students x
    where case when by_phone then
        public.phone_canon(x.phone) like '%' || qd || '%'
        or public.phone_canon(x.details ->> 'alt_phone') like '%' || qd || '%'
        or public.phone_canon(x.whatsapp) like '%' || qd || '%'
        or public.phone_canon(x.details ->> 'student_phone') like '%' || qd || '%'
      else public.name_canon(x.full_name) like '%' || qn || '%' or public.name_canon(x.guardian_name) like '%' || qn || '%' end
    limit 30) t;
  return jsonb_build_object('rows', res);
end $$;
revoke all on function public.phone_lookup(text, text) from public;
grant execute on function public.phone_lookup(text, text) to anon, authenticated;
