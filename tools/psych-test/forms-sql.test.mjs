import test from 'node:test';
import assert from 'node:assert/strict';
import { read } from './stub.mjs';
import { makeFormsDb, ST } from './forms-stub.mjs';

const add = (kind, student, status, data = {}) =>
  [`insert into public.form_records (kind, student_id, issued_on, data, status) values ($1, $2, '2026-09-10', $3, $4) returning *`, [kind, student, data, status]];
const issue = async (db, kind, student = ST.final, data = {}, who = 'registrar') => {
  const status = { no_transfer: 'بانتظار التوقيع', return_pledge: 'تحت الملاحظة', suspend_week: 'قيد الانتظار', dismissal: 'قيد الإبلاغ', responsibility: 'بانتظار التوقيع' }[kind];
  return (await db.as(who, ...add(kind, student, status, data)))[0];
};
const seen = async (db, id) => (await db.query('select updated_at::text as v from public.form_records where id = $1', [id])).rows[0]?.v ?? null;
const apply = async (db, id, who = 'registrar', area = '', at) => (await db.as(who, 'select public.form_apply($1, $2) as r', [id, at ?? await seen(db, id)], area))[0].r;
const one = async (db, sql, p = []) => (await db.query(sql, p)).rows[0];
const SUSPEND = { from_day: '2026-09-13', to_day: '2026-09-19', reasons: 'سبب' };
const EXPEL = { from_day: '2026-09-13', reasons: 'سبب' };

test('الخادم يكتب اسم الطالب وصفه ومن أصدر، ولا يقبلهما من المتصفح', async () => {
  const db = await makeFormsDb();
  const r = await issue(db, 'no_transfer');
  assert.equal(r.student_name, 'طالب تجريبي');
  assert.equal(r.class_name, 'السابع (أ)');
  assert.equal(r.created_by_name, 'مسجّل');
  for (const col of ['student_name', 'effect_at', 'leave_id', 'voided_at']) {
    await assert.rejects(db.as('admin', `update public.form_records set ${col} = null`), /permission denied/, col);
  }
});

test('من يقرأ ومن يصدر', async () => {
  const db = await makeFormsDb();
  await issue(db, 'no_transfer', ST.final, {}, 'admin');
  const q = 'select id from public.form_records';
  for (const who of ['admin', 'registrar', 'director']) assert.equal((await db.as(who, q)).length, 1, who);
  for (const who of ['gensup', 'observer', 'supervisor', 'teacher', 'counselor', 'granted']) assert.equal((await db.as(who, q)).length, 0, who);
  await assert.rejects(db.as('anon', q), /permission denied/);
  await assert.rejects(issue(db, 'no_transfer', ST.final, {}, 'director'), /row-level security/);
  assert.equal((await db.as('director', `delete from public.form_records returning id`)).length, 0);
});

test('من مُنح «النماذج» يصدر وينفّذ داخل شاشتها وحدها', async () => {
  const db = await makeFormsDb();
  const [r] = await db.as('granted', ...add('suspend_week', ST.final, 'قيد الانتظار', SUSPEND), 'forms');
  assert.equal((await db.as('granted', 'select id from public.form_records', [], 'forms')).length, 1);
  assert.equal(await apply(db, r.id, 'granted', 'forms'), 'leave');
  await assert.rejects(db.as('granted', ...add('no_transfer', ST.final, 'مرفوض'), 'students'), /row-level security/);
});

test('حالة غير حالات النوع تُرفض', async () => {
  const db = await makeFormsDb();
  await assert.rejects(db.as('admin', ...add('no_transfer', ST.final, 'ملتزم')), /form_records_status_check/);
  await assert.rejects(db.as('admin', ...add('other', ST.final, 'مرفوض')), /check/);
});

test('الفصل المؤقت يُسجَّل مرة واحدة', async () => {
  const db = await makeFormsDb();
  const r = await issue(db, 'suspend_week', ST.final, SUSPEND);
  assert.equal(await apply(db, r.id), 'leave');
  assert.equal(await apply(db, r.id), 'done');
  const l = (await db.query(`select kind, from_day::text as a, to_day::text as b, reason from public.student_leaves`)).rows;
  assert.deepEqual(l, [{ kind: 'suspension', a: '2026-09-13', b: '2026-09-19', reason: 'سبب' }]);
});

test('الفصل النهائي يمر بإجراء الفصل القائم مرة واحدة', async () => {
  const db = await makeFormsDb();
  const r = await issue(db, 'dismissal', ST.final, EXPEL);
  assert.equal(await apply(db, r.id), 'expelled');
  assert.equal(await apply(db, r.id), 'done');
  assert.deepEqual(await one(db, `select status, class_name from public.students where id = $1`, [ST.final]), { status: 'expelled', class_name: '' });
  assert.equal((await one(db, 'select count(*)::int as n from public.transport_members')).n, 0);
  assert.equal((await one(db, 'select count(*)::int as n from public.attendance')).n, 1);
  assert.equal((await one(db, 'select voided_at from public.form_records')).voided_at, null);
});

test('لا يُفصل طالب غير مسجَّل ولا قبل التاريخ، والنموذج يبقى بلا أثر', async () => {
  const db = await makeFormsDb();
  const a = await issue(db, 'dismissal', ST.pending, EXPEL);
  await assert.rejects(apply(db, a.id), /لطالب مسجَّل/);
  const b = await issue(db, 'suspend_week', ST.pending, SUSPEND);
  await assert.rejects(apply(db, b.id), /لطالب مسجَّل/);
  const c = await issue(db, 'dismissal', ST.final, { from_day: '2099-01-01', reasons: 'سبب' });
  await assert.rejects(apply(db, c.id), /لم يحل/);
  assert.equal((await one(db, 'select count(*)::int as n from public.form_records where effect_at is not null')).n, 0);
  assert.equal((await one(db, `select status from public.students where id = $1`, [ST.final])).status, 'final');
});

test('المدير لا ينفّذ، وما لا أثر له لا يغيّر شيئًا', async () => {
  const db = await makeFormsDb();
  const r = await issue(db, 'dismissal', ST.final, EXPEL);
  await assert.rejects(apply(db, r.id, 'director'), /غير مصرح/);
  const n = await issue(db, 'return_pledge');
  assert.equal(await apply(db, n.id), 'none');
  assert.equal((await one(db, `select status from public.students where id = $1`, [ST.final])).status, 'final');
});

test('تغيّر حالة الطالب يُبطل قرار فصل لم يُنفَّذ', async () => {
  const db = await makeFormsDb();
  const r = await issue(db, 'dismissal', ST.final, EXPEL);
  await db.query(`update public.students set status = 'dropped' where id = $1`, [ST.final]);
  assert.equal(await apply(db, r.id), 'void');
});

test('حذف الطالب يُبقي النموذج باسمه', async () => {
  const db = await makeFormsDb();
  const r = await issue(db, 'suspend_week', ST.final, SUSPEND);
  await db.query('delete from public.students where id = $1', [ST.final]);
  const [k] = await db.as('director', 'select student_id, student_name, class_name from public.form_records');
  assert.deepEqual(k, { student_id: null, student_name: 'طالب تجريبي', class_name: 'السابع (أ)' });
  await assert.rejects(apply(db, r.id), /حُذف/);
});

test('الاستعادة تضيف المحذوف ولا تمس القائم، ولمدير النظام وحده', async () => {
  const db = await makeFormsDb();
  await issue(db, 'no_transfer');
  await issue(db, 'responsibility');
  const rows = (await db.query('select to_jsonb(f) as j from public.form_records f order by kind')).rows.map((x) => x.j);
  await db.query(`delete from public.form_records where kind = 'no_transfer'`);
  await db.query(`update public.form_records set notes = 'أحدث'`);
  const restore = `select public.forms_restore('form_records', $1) as n`;
  await assert.rejects(db.as('registrar', restore, [JSON.stringify(rows)]), /غير مصرح/);
  assert.equal((await db.as('admin', restore, [JSON.stringify(rows)]))[0].n, 1);
  assert.equal((await one(db, `select count(*)::int as n from public.form_records`)).n, 2);
  assert.equal((await one(db, `select notes from public.form_records where kind = 'responsibility'`)).notes, 'أحدث');
  assert.equal((await one(db, `select created_by_name from public.form_records where kind = 'no_transfer'`)).created_by_name, 'مسجّل');
});

test('تشغيل الملف (ومرتين) لا يغيّر أي صف قائم، وتعديل الطالب بعده يعمل', async () => {
  const db = await makeFormsDb({ forms: false });
  await db.query(`insert into public.student_leaves (student_id, from_day, to_day) values ($1, '2026-09-01', '2026-09-02')`, [ST.final]);
  const snap = async () => {
    const out = {};
    for (const t of ['profiles', 'students', 'transport_members', 'attendance', 'student_leaves']) {
      out[t] = (await db.query(`select coalesce(jsonb_agg(to_jsonb(x) order by to_jsonb(x)::text), '[]'::jsonb) as j from public.${t} x`)).rows[0].j;
    }
    return out;
  };
  const before = await snap();
  await db.exec(read('supabase/forms.sql'));
  await db.exec(read('supabase/forms.sql'));
  assert.deepEqual(await snap(), before);
  await db.query(`update public.students set status = 'reserve' where id = $1`, [ST.final]);
  assert.equal((await one(db, `select status from public.students where id = $1`, [ST.final])).status, 'reserve');
});

test('الملف لا يعرّف من جديد دالة قائمة ولا يحذف ولا يعدّل جدولًا قائمًا', () => {
  const sql = read('supabase/forms.sql').replace(/--.*$/gm, '');
  assert.doesNotMatch(sql, /\bdrop\s+(table|function|column|policy(?![^;]*form_records))/i);
  assert.doesNotMatch(sql, /\balter\s+table\s+(?!public\.form_records)/i);
  assert.doesNotMatch(sql, /\b(truncate|delete\s+from)\b/i);
});

test('لا يُنفَّذ قرار تغيّر بعد أن عُرض على من يؤكده', async () => {
  const db = await makeFormsDb();
  const r = await issue(db, 'dismissal', ST.final, EXPEL);
  const shown = await seen(db, r.id);
  await db.as('admin', 'update public.form_records set data = $1 where id = $2', [{ ...EXPEL, from_day: '2020-01-01' }, r.id]);
  await assert.rejects(apply(db, r.id, 'registrar', '', shown), /تغيّر السجل/);
  assert.equal((await one(db, 'select status from public.students where id = $1', [ST.final])).status, 'final');
  assert.equal((await one(db, 'select effect_at from public.form_records where id = $1', [r.id])).effect_at, null);
});

test('من مُنح الشاشة لا يستعيد نسخة: الاستعادة لمدير النظام نفسه', async () => {
  const db = await makeFormsDb();
  await assert.rejects(db.as('granted', `select public.forms_restore('form_records', '[]'::jsonb)`, [], 'forms'), /غير مصرح/);
  await db.as('admin', `select public.forms_restore('form_records', '[]'::jsonb)`, [], 'forms');
});
