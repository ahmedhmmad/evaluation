import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { makeDb, read, ID, STUDENT } from './stub.mjs';

const CONSULT = `insert into public.psych_consultations (student_id, day, kind, problem, source) values ('${STUDENT}', '2026-12-01', 'individual', 'قلق', 'self') returning *`;
const SESSION = `insert into public.psych_sessions (student_id, day, domain, goal) values ('${STUDENT}', '2026-12-02', 'psych', 'هدف') returning *`;
const move = (db, who, row, to, note = '', seen = row.updated_at_text) =>
  db.as(who, `select public.set_psych_status('session', $1, $2, $3, $4)`, [row.id, to, note, seen]);
const session = async (db, id) => (await db.query(`select *, updated_at::text as updated_at_text from public.psych_sessions where id = $1`, [id])).rows[0];
const newSession = async (db) => session(db, (await db.as('counselor', SESSION))[0].id);

test('الخادم يكتب اسم الطالب وصفه ومن سجّل', async () => {
  const db = await makeDb();
  const [r] = await db.as('counselor', CONSULT);
  assert.equal(r.student_name, 'طالب تجريبي');
  assert.equal(r.class_name, 'السابع (أ)');
  assert.equal(r.created_by_name, 'مرشدة تجريبية');
  assert.equal(r.created_by, ID.counselor);
});

test('القراءة للمرشد والمدير ومدير النظام وحدهم', async () => {
  const db = await makeDb();
  await db.as('counselor', CONSULT);
  const q = 'select id from public.psych_consultations';
  for (const who of ['counselor', 'director', 'admin']) assert.equal((await db.as(who, q)).length, 1, who);
  for (const who of ['gensup', 'observer', 'supervisor', 'teacher']) assert.equal((await db.as(who, q)).length, 0, who);
  await assert.rejects(db.as('anon', q), /permission denied/);
});

test('صلاحية شاشة ممنوحة (x-act-area) لا تفتح القسم', async () => {
  const db = await makeDb();
  await db.as('counselor', CONSULT);
  const h = { 'x-act-area': 'students' };
  assert.equal((await db.as('granted', 'select public.my_role() as r', [], h))[0].r, 'superadmin');
  assert.equal((await db.as('granted', 'select id from public.psych_consultations', [], h)).length, 0);
  await assert.rejects(db.as('granted', CONSULT, [], h), /row-level security/);
});

test('المدير لا يدخل ولا يعدّل ولا يحذف', async () => {
  const db = await makeDb();
  await db.as('counselor', CONSULT);
  await assert.rejects(db.as('director', CONSULT), /row-level security/);
  assert.equal((await db.as('director', `update public.psych_consultations set note = 'x' returning id`)).length, 0);
  assert.equal((await db.as('director', 'delete from public.psych_consultations returning id')).length, 0);
});

test('الأعمدة التي تكتبها القاعدة غير ممنوحة للمتصفح', async () => {
  const db = await makeDb();
  await db.as('counselor', SESSION);
  for (const set of [`status = 'approved'`, `approved_by = 'x'`, `created_by_name = 'x'`, `student_name = 'x'`, `student_id = null`])
    await assert.rejects(db.as('counselor', `update public.psych_sessions set ${set}`), /permission denied/, set);
});

test('دورة الاعتماد', async () => {
  const db = await makeDb();
  let s = await newSession(db);
  await assert.rejects(move(db, 'director', s, 'review'), /غير مصرح/);
  await move(db, 'counselor', s, 'review');
  s = await session(db, s.id);
  assert.equal(s.status, 'review');
  assert.equal(s.sent_by, 'مرشدة تجريبية');
  assert.equal((await db.as('counselor', `update public.psych_sessions set goal = 'x' returning id`)).length, 0);
  assert.equal((await db.as('counselor', 'delete from public.psych_sessions returning id')).length, 0);
  await assert.rejects(move(db, 'counselor', s, 'approved'), /غير مصرح/);
  await assert.rejects(move(db, 'director', s, 'draft', '  '), /ملاحظة/);
  await move(db, 'director', s, 'approved');
  s = await session(db, s.id);
  assert.equal(s.approved_by, 'مدير تجريبي');
  assert.ok(s.approved_at);
  await move(db, 'director', s, 'draft', 'أكمل السير');
  s = await session(db, s.id);
  assert.deepEqual([s.status, s.approver_note, s.approved_by, s.approved_at], ['draft', 'أكمل السير', '', null]);
});

test('نسخة قديمة لا تُعتمد ولا تُرسل', async () => {
  const db = await makeDb();
  const old = await newSession(db);
  await db.as('counselor', `update public.psych_sessions set goal = 'أحدث' where id = $1`, [old.id]);
  await assert.rejects(move(db, 'counselor', old, 'review'), /تغيّر/);
});

test('حذف الطالب ينجح ويبقى السجل باسمه وصفه', async () => {
  const db = await makeDb();
  await db.as('counselor', CONSULT);
  const s = await newSession(db);
  await move(db, 'counselor', s, 'review');
  await db.query('delete from public.students where id = $1', [STUDENT]);
  for (const t of ['psych_consultations', 'psych_sessions']) {
    const [r] = (await db.query(`select student_id, student_name, class_name from public.${t}`)).rows;
    assert.deepEqual(r, { student_id: null, student_name: 'طالب تجريبي', class_name: 'السابع (أ)' }, t);
  }
});

test('حصة التوجيه: صفوف مطلوبة', async () => {
  const db = await makeDb();
  const [g] = await db.as('counselor', `insert into public.psych_groups (day, class_names, topic) values ('2026-12-03', array['السابع (أ)'], 'التنمر') returning *`);
  assert.deepEqual(g.class_names, ['السابع (أ)']);
  await assert.rejects(db.as('counselor', `insert into public.psych_groups (day, class_names, topic) values ('2026-12-03', '{}', 'x')`), /check/);
});

test('قائمة الطلاب: ثلاثة أعمدة لأصحاب القسم وفارغة لغيرهم', async () => {
  const db = await makeDb();
  const rows = await db.as('counselor', 'select * from public.psych_students()');
  assert.deepEqual(Object.keys(rows[0]).sort(), ['class_name', 'full_name', 'id']);
  assert.equal((await db.as('teacher', 'select * from public.psych_students()')).length, 0);
});

test('الاستعادة تضيف الناقص كما كان ولا تمس القائم', async () => {
  const db = await makeDb();
  const s = await newSession(db);
  await move(db, 'counselor', s, 'review');
  await move(db, 'director', await session(db, s.id), 'approved');
  const saved = (await db.query('select to_jsonb(x) as j from public.psych_sessions x')).rows.map((r) => r.j);
  await db.query('delete from public.psych_sessions');
  const restore = (who, rows) => db.as(who, `select public.psych_restore('psych_sessions', $1::jsonb) as n`, [JSON.stringify(rows)]);
  await assert.rejects(restore('counselor', saved), /غير مصرح/);
  assert.equal((await restore('admin', saved))[0].n, 1);
  const back = await session(db, s.id);
  assert.deepEqual([back.status, back.approved_by, back.created_by_name], ['approved', 'مدير تجريبي', 'مرشدة تجريبية']);
  assert.equal((await restore('admin', [{ ...saved[0], status: 'draft' }]))[0].n, 0);
  assert.equal((await session(db, s.id)).status, 'approved');
  await assert.rejects(db.as('admin', `select public.psych_restore('students', '[]'::jsonb)`), /غير مسموح/);
});

test('إعادة تشغيل الملف تنجح وتبقي السجلات', async () => {
  const db = await makeDb();
  await db.as('counselor', CONSULT);
  await db.exec(read('supabase/psych.sql'));
  assert.equal((await db.query('select id from public.psych_consultations')).rows.length, 1);
});

test('كل ملف يعيد تعريف قيد الأدوار يذكر المرشد', () => {
  const dir = new URL('../../supabase/', import.meta.url);
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.sql') && /add constraint profiles_role_check/.test(read('supabase/' + f)));
  assert.ok(files.length >= 5, files.join());
  for (const f of files) assert.match(read('supabase/' + f).match(/add constraint profiles_role_check[^;]*;/)[0], /'counselor'/, f);
});

test('مرشد مُنح شاشة يعمل فيها كمدير النظام، ولا يتغير دوره في القسم', async () => {
  const db = await makeDb();
  await db.query(`update public.profiles set perms = '{attendance}' where id = $1`, [ID.counselor]);
  const q = 'select public.my_role() as m, public.psych_role() as p';
  assert.deepEqual((await db.as('counselor', q, [], { 'x-act-area': 'attendance' }))[0], { m: 'superadmin', p: 'counselor' });
  assert.equal((await db.as('counselor', q))[0].m, 'counselor');
});

test('دور إضافي: معلم عليه العلامة يعمل في القسم كالمرشد، وغيره لا', async () => {
  const db = await makeDb();
  const roleOf = async (who) => (await db.as(who, 'select public.psych_role() as r'))[0].r;
  const flag = (who, on = true) => db.query('update public.profiles set psych_counselor = $1 where id = $2', [on, ID[who]]);
  assert.equal(await roleOf('teacher'), '');
  await flag('teacher');
  assert.equal(await roleOf('teacher'), 'counselor');
  assert.equal((await db.as('teacher', 'select * from public.psych_students()')).length, 1);
  await db.as('teacher', `insert into public.psych_followups (student_id, day, problem, note) values ($1, '2026-12-01', 'social', '')`, [STUDENT]);
  await flag('supervisor');
  assert.equal(await roleOf('supervisor'), 'counselor');
  // المدير يبقى معتمِدًا لا مُدخِلًا، وكذلك لا دور للمشرف العام والجهة المشرفة
  for (const who of ['director', 'gensup', 'observer']) await flag(who);
  assert.deepEqual([await roleOf('director'), await roleOf('gensup'), await roleOf('observer')], ['director', '', '']);
  await db.query(`update public.profiles set role = 'pending' where id = $1`, [ID.teacher]);
  assert.equal(await roleOf('teacher'), '');
  await db.query(`update public.profiles set role = 'teacher' where id = $1`, [ID.teacher]);
  // إعادة تشغيل الملف تبقي العلامة، وإزالتها تسحب الدور
  await db.exec(read('supabase/psych.sql'));
  assert.equal(await roleOf('teacher'), 'counselor');
  await flag('teacher', false);
  assert.equal(await roleOf('teacher'), '');
  await assert.rejects(db.as('teacher', `insert into public.psych_followups (student_id, day, problem, note) values ($1, '2026-12-02', 'social', '')`, [STUDENT]), /row-level security/);
});

test('اطلاع على الحضور: يقرأ الطلاب والحضور ولا يكتب، ولا يرتفع بترويسة', async () => {
  const db = await makeDb();
  await db.exec(`create table public.attendance (student_id uuid, day date, status text);
    alter table public.students enable row level security; alter table public.attendance enable row level security;
    grant select, insert, update, delete on public.students, public.attendance to authenticated;
    insert into public.attendance values ('${STUDENT}', '2026-12-01', 'absent');`);
  await db.exec(read('supabase/attendance_view.sql'));
  await db.exec(read('supabase/attendance_view.sql')); // إعادة التشغيل آمنة
  const seen = async (h) => [(await db.as('teacher', 'select * from public.students', [], h)).length, (await db.as('teacher', 'select * from public.attendance', [], h)).length];
  assert.deepEqual(await seen(null), [0, 0]);
  await db.query('update public.profiles set att_view = true where id = $1', [ID.teacher]);
  assert.deepEqual(await seen(null), [1, 1]);
  const h = { 'x-act-area': 'attview' };
  assert.equal((await db.as('teacher', 'select public.my_role() as r', [], h))[0].r, 'teacher');
  await assert.rejects(db.as('teacher', `insert into public.attendance values ('${STUDENT}', '2026-12-02', 'present')`), /row-level security/);
  assert.equal((await db.as('teacher', `update public.attendance set status = 'present' returning 1`)).length, 0);
  assert.equal((await db.as('teacher', 'delete from public.students returning 1')).length, 0);
  await db.query(`update public.profiles set role = 'pending' where id = $1`, [ID.teacher]);
  assert.deepEqual(await seen(null), [0, 0]);
});
