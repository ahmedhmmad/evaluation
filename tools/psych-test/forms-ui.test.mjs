import test from 'node:test';
import assert from 'node:assert/strict';
import { load, plain, src } from './load.mjs';

const STUDENTS = [{ id: 's1', full_name: 'طالب تجريبي', class_name: 'السابع', status: 'final', guardian_name: 'ولي أمر', phone: '0100' }];
const ROW = (o = {}) => ({ id: 'r1', kind: 'suspend_week', student_id: 's1', student_name: 'طالب تجريبي', class_name: 'السابع', issued_on: '2026-09-10', status: 'قيد الانتظار', notes: '', updated_at: 'v1',
  data: { from_day: '2026-09-13', to_day: '2026-09-19', reasons: 'سبب' }, created_by_name: 'مسجّل', effect_at: null, voided_at: null, ...o });

function screen({ profile = { role: 'registrar' }, answer = true, rows = [], rpc, results = {} } = {}) {
  const calls = [], asked = [], said = [], extra = { answer };
  const S = { uid: 'u1', profile, students: STUDENTS, frm: { uid: 'u1', rows } };
  const ui = {};
  const app = { addEventListener() {}, innerHTML: '' };
  const chain = (table) => {
    const q = { insert: (v) => { calls.push(['insert', table, v]); return q; }, update: (v) => { calls.push(['update', table, v]); return q; }, delete: () => { calls.push(['delete', table]); return q; },
      select: () => q, eq: () => q, gte: () => q, order: () => q, maybeSingle: () => Promise.resolve({ data: table === 'students' ? (results.students?.data?.[0] ?? null) : rows[0] || null }),
      then: (ok, bad) => Promise.resolve(results[table] || { data: [] }).then(ok, bad) };
    return q;
  };
  const sb = { from: chain, rpc: (name, args) => { calls.push(['rpc', name, args]); return Promise.resolve(rpc || { data: 'leave' }); } };
  const ctx = load(['js/forms-data.js', 'js/forms.js'], {
    S, ui, app, sb, render() {}, toast: (m) => said.push(m), confirm: (m) => { asked.push(m); return extra.answer; },
    window: { addEventListener() {}, scrollTo() {} }, location: { hash: '#/forms' }, SPX_WARN: 'تحذير الفصل',
    todayISO: () => '2026-09-13', addDaysISO: (d, n) => new Date(Date.parse(d) + n * 864e5).toISOString().slice(0, 10), dmy: (d) => String(d || ''),
    schoolClasses: () => ['السابع'], enrolled: (x) => x.status === 'final' || x.status === 'reserve', isExpelled: (x) => x.status === 'expelled',
    doSync: () => calls.push(['sync']), spExpelLocal: (id, details) => calls.push(details ? ['expelled-local', id, details] : ['expelled-local', id]), schoolName: () => 'الأكاديمية', academicYear: () => '2026/2027', principalTitle: () => 'المدير', REPORT: { logo: '' }, letterhead: () => '',
  });
  return { ctx, S, ui, app, calls, asked, said, extra };
}

test('دور الحساب في النماذج', () => {
  const { ctx, S } = screen();
  const role = (p) => { S.profile = p; return ctx.formsRole(); };
  assert.equal(role({ role: 'superadmin' }), 'edit');
  assert.equal(role({ role: 'registrar' }), 'edit');
  assert.equal(role({ role: 'manager' }), 'view');
  assert.equal(role({ role: 'manager', role_title: 'general_supervisor' }), '');
  assert.equal(role({ role: 'manager', read_only: true }), '');
  for (const r of ['supervisor', 'teacher', 'counselor', 'pending']) assert.equal(role({ role: r }), '', r);
  assert.equal(role(null), '');
});

test('المدير يرى ويطبع فقط، وكل أزراره تبقى في وضع المشاهدة', () => {
  const { ctx, app } = screen({ profile: { role: 'manager' }, rows: [ROW()] });
  ctx.renderForms();
  ctx.FRM_ACTS.tab({ getAttribute: () => 'suspend_week' });
  ctx.renderForms();
  const tags = app.innerHTML.match(/<(button|input|select)\b[^>]*>/g);
  for (const t of tags) assert.ok(t.includes('data-ro-ok'), t);
  for (const act of ['add', 'edit', 'delete', 'apply']) assert.ok(!app.innerHTML.includes(`data-frm="${act}"`), act);
  assert.ok(app.innerHTML.includes('data-frm="print"'));
  assert.ok(app.innerHTML.includes('data-frm="blank"'));
});

test('أثر السطر: نُفّذ، أو لم يُنفَّذ، وطالب محذوف يبقى باسمه بلا «تنفيذ»', () => {
  const s = screen({ rows: [] });
  s.ctx.renderForms();
  s.ctx.frmState().tab = 'suspend_week';
  const html = (row) => { s.S.frm.rows = [row]; return s.ctx.frmTableHtml(); };
  assert.match(html(ROW()), /الأثر لم يُنفَّذ[\s\S]*data-frm="apply"/);
  assert.match(html(ROW({ effect_at: 'x' })), /نُفّذ/);
  assert.doesNotMatch(html(ROW({ effect_at: 'x' })), /data-frm="apply"/);
  const gone = html(ROW({ student_id: null }));
  assert.ok(gone.includes('طالب تجريبي'));
  assert.doesNotMatch(gone, /data-frm="apply"/);
  assert.doesNotMatch(html(ROW({ voided_at: 'x' })), /data-frm="apply"/);
});

test('رفض السؤال لا ينفّذ شيئًا، ورفض القاعدة يظهر برسالتها', async () => {
  const no = screen({ rows: [ROW()], answer: false });
  await no.ctx.frmApply(ROW());
  assert.equal(no.asked.length, 1);
  assert.ok(!no.calls.some((c) => c[0] === 'rpc'));
  const bad = screen({ rows: [ROW({ kind: 'dismissal' })], rpc: { error: { message: 'الفصل النهائي لطالب مسجَّل فقط' } } });
  await bad.ctx.frmApply(ROW({ kind: 'dismissal' }));
  assert.match(bad.asked[0], /تحذير الفصل/);
  assert.match(bad.said.join(), /لم يُنفَّذ.*لطالب مسجَّل/);
  assert.ok(!bad.calls.some((c) => c[0] === 'expelled-local'));
  const ok = screen({ rows: [ROW({ kind: 'dismissal' })], rpc: { data: 'expelled' } });
  await ok.ctx.frmApply(ROW({ kind: 'dismissal' }));
  assert.ok(ok.calls.some((c) => c[0] === 'expelled-local' && c[1] === 's1'));
  assert.ok(ok.calls.some((c) => c[0] === 'sync'), 'تعذّرت التفاصيل فتُزامَن');
});

test('اختيار الطالب يعبّئ الفارغ ولا يمس ما كُتب', async () => {
  const s = screen({ results: { discipline_records: { data: [{ violation: 'تأخر' }, { violation: 'شغب' }] } } });
  s.ctx.renderForms();
  s.ctx.frmState().tab = 'suspend_week';
  s.ctx.frmOpenForm('suspend_week', null);
  assert.equal(s.ui.frm.edit.values.to_day, '2026-09-19');
  await s.ctx.frmPick('s1');
  assert.equal(s.ui.frm.edit.values.reasons, 'تأخر\nشغب');
  s.ui.frm.edit.values.reasons = 'كتبته بيدي';
  await s.ctx.frmPick('s1');
  assert.equal(s.ui.frm.edit.values.reasons, 'كتبته بيدي');
  s.ctx.frmOpenForm('no_transfer', null);
  await s.ctx.frmPick('s1');
  assert.deepEqual(plain([s.ui.frm.edit.values.guardian, s.ui.frm.edit.values.phone]), ['ولي أمر', '0100']);
});

test('الإصدار يحفظ ثم يسأل عن الأثر', async () => {
  const s = screen({ rows: [ROW()], results: { form_records: { data: [ROW()] } } });
  s.ctx.renderForms();
  s.ctx.frmOpenForm('suspend_week', null);
  await s.ctx.frmPick('s1');
  s.ui.frm.edit.values.reasons = 'سبب';
  await s.ctx.frmSave();
  const ins = s.calls.find((c) => c[0] === 'insert');
  assert.equal(ins[2].kind, 'suspend_week');
  assert.equal(ins[2].status, 'قيد الانتظار');
  assert.ok(!('student_name' in ins[2]) && !('effect_at' in ins[2]));
  assert.ok(s.calls.some((c) => c[0] === 'rpc' && c[1] === 'form_apply'));
});

test('ترك نموذج فيه كتابة يسأل، والحفظ القديم المرفوض يجلب من جديد', async () => {
  const s = screen({ rows: [ROW()], answer: false });
  s.ctx.renderForms();
  s.ctx.frmState().tab = 'suspend_week';
  s.ctx.frmOpenForm('suspend_week', ROW());
  s.ui.frm.edit.values.reasons = 'تعديل';
  for (const act of ['tab', 'cancel']) {
    s.ctx.FRM_ACTS[act]({ getAttribute: () => 'dismissal' });
    assert.equal(s.ui.frm.edit.values.reasons, 'تعديل', act);
    assert.equal(s.ui.frm.tab, 'suspend_week', act);
  }
  await s.ctx.frmSave();
  assert.ok(s.ui.frm.edit.error);
  s.extra.answer = true;
  s.ctx.FRM_ACTS.cancel();
  assert.equal(s.ui.frm.edit, null);
  assert.equal(s.S.frm, null);
});

test('القائمة والمسار والمزامنة: النماذج مربوطة وتُمنح كأي شاشة', () => {
  const core = src('js/core.js'), router = src('js/router.js');
  assert.match(core, /formsRole\(\)[^\n]*'#\/forms', 'forms', 'النماذج'/);
  assert.match(router, /'#\/forms' && formsRole\(\)\) return renderForms\(\)/);
  assert.ok(router.indexOf("'#/forms'") < router.indexOf('if (isRegistrar()) {'));
  assert.doesNotMatch(core.match(/var PERM_SKIP = \[[^\]]*\]/)[0], /'forms'/);
  assert.match(core, /S\.frm = null/);
});

test('النص الطويل يُختصر في الجدول ولا يُختصر في السجل المطبوع', () => {
  const long = 'سبب طويل '.repeat(40).trim();
  const { ctx, app } = screen({ rows: [ROW({ data: { from_day: '2026-09-13', to_day: '2026-09-19', reasons: long } })] });
  ctx.renderForms();
  ctx.FRM_ACTS.tab({ getAttribute: () => 'suspend_week' });
  ctx.renderForms();
  assert.ok(app.innerHTML.includes(`<div class="fm-clip">${long}</div>`));
  assert.ok(app.innerHTML.includes('<td><b>طالب تجريبي</b></td>'));
  assert.ok(ctx.frmLog().rows[0].includes(long));
});

test('بعد الفصل النهائي تُجلب تفاصيل الطالب كي لا يمحوها حفظ لاحق', async () => {
  const row = ROW({ kind: 'dismissal', data: { from_day: '2026-09-13', reasons: 'سبب' } });
  const details = { expulsion: { day: '2026-09-13' } };
  const s = screen({ rows: [row], rpc: { data: 'expelled' }, results: { students: { data: [{ details }] } } });
  s.ctx.renderForms();
  await s.ctx.frmApply(row);
  assert.deepEqual(plain(s.calls.find((c) => c[0] === 'rpc')[2]), { p_id: 'r1', p_seen: 'v1' });
  assert.deepEqual(plain(s.calls.find((c) => c[0] === 'expelled-local')), ['expelled-local', 's1', details]);
});

test('بعد الفصل المؤقت يُعاد تحميل الحضور', async () => {
  const s = screen({ rows: [ROW()] });
  s.S.attDay = { '2026-09-13': {} };
  s.ui.af = { rows: [1] };
  s.ctx.renderForms();
  await s.ctx.frmApply(ROW());
  assert.deepEqual(plain([s.S.attDay, s.ui.af.rows, s.S.stLeaves]), [{}, null, null]);
});

test('إجراءات قرار الفصل لا تُكتب «نعم» ما لم يخترها أحد', () => {
  const { ctx } = screen();
  ctx.renderForms();
  ctx.frmOpenForm('dismissal', null);
  const v = ctx.frmState().edit.values;
  assert.deepEqual(plain([v.p_warnings, v.p_meeting, v.p_plan, v.p_suspensions]), ['', '', '', '']);
});
