// قاعدة Postgres في الذاكرة بقدر ما يحتاجه supabase/forms.sql، بملفات الموقع الحقيقية للصلاحيات والفصل، وبيانات وهمية.
import { PGlite } from '@electric-sql/pglite';
import { read } from './stub.mjs';

export const U = {
  admin: '00000000-0000-0000-0000-000000000001',
  registrar: '00000000-0000-0000-0000-000000000002',
  director: '00000000-0000-0000-0000-000000000003',
  gensup: '00000000-0000-0000-0000-000000000004',
  observer: '00000000-0000-0000-0000-000000000005',
  supervisor: '00000000-0000-0000-0000-000000000006',
  teacher: '00000000-0000-0000-0000-000000000007',
  counselor: '00000000-0000-0000-0000-000000000008',
  granted: '00000000-0000-0000-0000-000000000009', // مشرف تربوي مُنح شاشة «النماذج»
};
export const ST = {
  final: '11111111-1111-1111-1111-111111111111',
  pending: '22222222-2222-2222-2222-222222222222',
};

const BASE = `
  create role anon nologin; create role authenticated nologin;
  create schema auth;
  create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('test.uid', true), '')::uuid $$;
  grant usage on schema auth, public to anon, authenticated;
  grant execute on function auth.uid() to anon, authenticated;
  create table public.profiles (id uuid primary key, email text, full_name text not null default '',
    role text not null default 'pending', read_only boolean not null default false, role_title text not null default '',
    perms text[] not null default '{}');
  create table public.students (id uuid primary key default gen_random_uuid(), full_name text not null, class_name text not null default '',
    status text not null default 'final', details jsonb not null default '{}', finalized_at timestamptz);
  create table public.transport_members (student_id uuid, group_id uuid);
  create table public.attendance (student_id uuid, day date);
`;

const SEED = `
  insert into public.profiles (id, full_name, role, read_only, role_title, perms) values
    ('${U.admin}', 'مدير النظام', 'superadmin', false, '', '{}'),
    ('${U.registrar}', 'مسجّل', 'registrar', false, '', '{}'),
    ('${U.director}', 'مدير تجريبي', 'manager', false, '', '{}'),
    ('${U.gensup}', 'مشرف عام', 'manager', false, 'general_supervisor', '{}'),
    ('${U.observer}', 'جهة مشرفة', 'manager', true, '', '{}'),
    ('${U.supervisor}', 'مشرف تربوي', 'supervisor', false, '', '{}'),
    ('${U.teacher}', 'معلم', 'teacher', false, '', '{}'),
    ('${U.counselor}', 'مرشدة', 'counselor', false, '', '{}'),
    ('${U.granted}', 'ممنوح', 'supervisor', false, '', '{forms}');
  insert into public.students (id, full_name, class_name, status) values
    ('${ST.final}', 'طالب تجريبي', 'السابع (أ)', 'final'),
    ('${ST.pending}', 'طالب مبدئي', '', 'pending');
  insert into public.transport_members values ('${ST.final}', gen_random_uuid());
  insert into public.attendance values ('${ST.final}', '2026-09-01'), ('${ST.final}', '2030-01-01');
`;

const slice = (sql, from, to) => sql.slice(sql.indexOf(from), sql.indexOf(to));

export async function makeFormsDb({ forms = true } = {}) {
  const db = new PGlite();
  await db.exec(BASE);
  const perms = read('supabase/staff_perms.sql');
  await db.exec(slice(perms, 'create or replace function public.perm_blocked', 'grant execute on function public.my_role() to authenticated;'));
  await db.exec('grant execute on function public.my_role() to authenticated;');
  const leaves = read('supabase/student_leaves.sql');
  await db.exec(slice(leaves, 'create table if not exists public.student_leaves', 'drop policy if exists student_leaves_read'));
  const susp = read('supabase/student_suspensions.sql');
  await db.exec(slice(susp, 'alter table public.student_leaves', '-- الحضور في يوم'));
  await db.exec(read('supabase/student_expulsion.sql'));
  await db.exec(SEED);
  if (forms) await db.exec(read('supabase/forms.sql'));

  db.as = async (who, sql, params = [], area = '') => {
    await db.query(`select set_config('test.uid', $1, false), set_config('request.headers', $2, false), set_config('request.path', '/rest/v1/form_records', false)`,
      [who === 'anon' ? '' : U[who], area ? JSON.stringify({ 'x-act-area': area }) : '']);
    await db.exec(`set role ${who === 'anon' ? 'anon' : 'authenticated'}`);
    try { return (await db.query(sql, params)).rows; } finally { await db.exec('reset role'); }
  };
  return db;
}
