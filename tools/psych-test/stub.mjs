// قاعدة Postgres في الذاكرة بقدر ما يحتاجه supabase/psych.sql من Supabase، وبيانات وهمية.
import fs from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const root = new URL('../../', import.meta.url);
export const read = (p) => fs.readFileSync(new URL(p, root), 'utf8');

export const ID = {
  counselor: '00000000-0000-0000-0000-000000000001',
  director: '00000000-0000-0000-0000-000000000002',
  admin: '00000000-0000-0000-0000-000000000003',
  gensup: '00000000-0000-0000-0000-000000000004',
  observer: '00000000-0000-0000-0000-000000000005',
  supervisor: '00000000-0000-0000-0000-000000000006',
  teacher: '00000000-0000-0000-0000-000000000007',
  granted: '00000000-0000-0000-0000-000000000008', // مدير مُنح شاشة
};
export const STUDENT = '11111111-1111-1111-1111-111111111111';

const BASE = `
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  create table public.profiles (id uuid primary key, email text, full_name text not null default '',
    role text not null default 'pending', read_only boolean not null default false, role_title text not null default '',
    perms text[] not null default '{}',
    constraint profiles_role_check check (role in ('pending','viewer','teacher','registrar','supervisor','manager','superadmin','attclerk')));
  create table public.students (id uuid primary key default gen_random_uuid(), full_name text not null, national_id text not null default '',
    class_name text not null default '', status text not null default 'final');
`;

const SEED = `
  insert into public.profiles (id, email, full_name, role, read_only, role_title, perms) values
    ('${ID.counselor}', 'c@t', 'مرشدة تجريبية', 'counselor', false, '', '{}'),
    ('${ID.director}', 'd@t', 'مدير تجريبي', 'manager', false, '', '{}'),
    ('${ID.admin}', 'a@t', 'مدير النظام', 'superadmin', false, '', '{}'),
    ('${ID.gensup}', 'g@t', 'مشرف عام', 'manager', false, 'general_supervisor', '{}'),
    ('${ID.observer}', 'o@t', 'جهة مشرفة', 'manager', true, '', '{}'),
    ('${ID.supervisor}', 's@t', 'مشرف تربوي', 'supervisor', false, '', '{}'),
    ('${ID.teacher}', 't@t', 'معلم', 'teacher', false, '', '{}'),
    ('${ID.granted}', 'm@t', 'مشرف عام ممنوح', 'manager', false, 'general_supervisor', '{students}');
  insert into public.students (id, full_name, national_id, class_name) values ('${STUDENT}', 'طالب تجريبي', '999', 'السابع (أ)');
`;

export async function makeDb() {
  const db = new PGlite();
  await db.exec(BASE);
  // my_role() الحقيقية: ترفع صاحب الشاشة الممنوحة إلى مدير النظام
  const perms = read('supabase/staff_perms.sql');
  const fns = perms.slice(perms.indexOf('create or replace function public.perm_blocked'));
  await db.exec(fns.slice(0, fns.indexOf('grant execute on function public.my_role() to authenticated;')) + 'grant execute on function public.my_role() to authenticated;');
  await db.exec(read('supabase/psych.sql'));
  await db.exec(SEED);

  // استعلام بحساب بعينه كما يصل من المتصفح
  db.as = async (who, sql, params = [], headers = null) => {
    await db.query(`select set_config('test.uid', $1, false), set_config('request.headers', $2, false), set_config('request.path', $3, false)`,
      [who === 'anon' ? '' : ID[who], headers ? JSON.stringify(headers) : '', '/rest/v1/psych_consultations']);
    await db.exec(`set role ${who === 'anon' ? 'anon' : 'authenticated'}`);
    try { return (await db.query(sql, params)).rows; } finally { await db.exec('reset role'); }
  };
  return db;
}
