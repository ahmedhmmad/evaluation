import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './load.mjs';

function screen(extra = {}) {
  const S = { uid: 'u1', profile: null, baseProfile: null, settings: null };
  const ui = {};
  const app = { addEventListener() {}, innerHTML: '' };
  const ctx = load(['js/psych-data.js', 'js/psych.js'], { S, ui, app, window: { addEventListener() {} }, ...extra });
  return { ctx, S, ui };
}

test('دور الحساب في القسم كما تحسبه القاعدة', () => {
  const { ctx, S } = screen();
  const role = (p) => { S.baseProfile = p; return ctx.psyRole(); };
  assert.equal(role({ role: 'superadmin' }), 'admin');
  assert.equal(role({ role: 'counselor' }), 'counselor');
  assert.equal(role({ role: 'manager' }), 'director');
  assert.equal(role({ role: 'manager', role_title: 'general_supervisor' }), '');
  assert.equal(role({ role: 'manager', read_only: true }), '');
  assert.equal(role({ role: 'supervisor' }), '');
  assert.equal(role({ role: 'teacher' }), '');
  // مدير داخل شاشة ممنوحة يصير في الواجهة مدير نظام، وحسابه الأصلي هو المعتمد
  S.profile = { role: 'superadmin' };
  assert.equal(role({ role: 'supervisor' }), '');
});

test('النموذج يعيد رسم ما كُتب كما هو', () => {
  const { ctx, ui, S } = screen();
  S.baseProfile = { role: 'counselor' };
  ui.psy = { uid: 'u1', tab: 'followups', f: {}, edit: { tab: 'followups', id: null, values: { day: '2026-12-01', problem: 'social', note: 'سطر <أول>', student_id: 's1' } } };
  S.psy = { uid: 'u1', consultations: [], followups: [], sessions: [], groups: [], students: [{ id: 's1', full_name: 'طالب تجريبي', class_name: 'السابع' }] };
  const html = ctx.psyFormHtml();
  assert.ok(html.includes('سطر &lt;أول&gt;'));
  assert.ok(html.includes('value="2026-12-01"'));
  assert.ok(html.includes('value="social" selected'));
  assert.ok(html.includes('طالب تجريبي'));
});

test('مطبوعة الجلسة فيها متنها وتوقيعا المرشد والمدير', () => {
  const sheet = makeSheet();
  const { ctx } = screen({
    sheet, printNow() {}, dayName: () => 'الأحد', dmy: (d) => d,
    reportHead: (title) => '<h1>' + title + '</h1>', principalTitle: () => 'مدير الأكاديمية', principalName: () => 'أ. مدير',
    reportSigns: (list) => '<div class="rs">' + list.map((x) => x.join(':')).join('|') + '</div>',
  });
  const job = ctx.psyDocJob('session', { day: '2026-12-06', status: 'approved', student_name: 'طالب <x>', class_name: 'السابع', domain: 'psych', sent_by: 'مرشدة', approved_by: 'المعتمِد', approved_at: '2026-12-09T10:00:00Z' });
  ctx.buildPsySheet(job);
  assert.ok(sheet.innerHTML.includes('المرشد النفسي:مرشدة'));
  assert.ok(sheet.innerHTML.includes('مدير الأكاديمية:المعتمِد'));
  assert.ok(sheet.innerHTML.includes('طالب &lt;x&gt;'));
});

test('لا تُرسل جلسة أو حصة فارغة', () => {
  const { ctx } = screen();
  assert.equal(ctx.psyCanSend({ day: '2026-12-01', domain: 'psych', goal: ' ', techniques: '', process: '', recommendations: '' }), false);
  assert.equal(ctx.psyCanSend({ goal: '', process: 'تم' }), true);
  assert.equal(ctx.psyCanSend({ class_names: ['السابع'], topic: 'التنمر', goals: '', tools: '', points: '', recommendations: '' }), false);
  assert.equal(ctx.psyCanSend({ class_names: ['السابع'], points: 'نقاش' }), true);
});

test('أزرار القسم وفلاتره تبقى للمدير في وضع المشاهدة', () => {
  // applyReadOnly (js/reports.js) يخفي كل زر ويقفل كل خانة بلا data-ro-ok
  const { ctx, S, ui } = screen({ schoolClasses: () => ['السابع'] });
  S.baseProfile = { role: 'manager' };
  ui.psy = { uid: 'u1', tab: 'sessions', f: {}, edit: null, shown: 200 };
  S.psy = { uid: 'u1', sessions: [], students: [] };
  const list = ctx.psyListHtml(), tags = list.match(/<(button|input|select)\b[^>]*>/g);
  assert.ok(tags.length >= 7);
  for (const t of tags) assert.ok(t.includes('data-ro-ok'), t);
  assert.ok(ctx.psyBtn('approve', 'اعتماد').includes('data-ro-ok'));
});

test('مغادرة القسم تُسقط السجلات المحمّلة فتُجلب جديدة عند العودة', () => {
  let leave;
  const location = { hash: '#/psych' };
  const { S } = screen({ location, window: { addEventListener: (name, fn) => { if (name === 'hashchange') leave = fn; } } });
  S.psy = { uid: 'u1' };
  leave(); assert.ok(S.psy, 'داخل القسم تبقى');
  location.hash = '#/students'; leave(); assert.equal(S.psy, null);
});

test('هوامش الصفحة تتكرر، والسجل الأفقي بعرض الورقة', () => {
  const sheet = makeSheet();
  const { ctx } = screen({ sheet, printLandscape: false, reportHead: () => '<h1>x</h1>', reportSigns: () => '<div class="rs"></div>' });
  ctx.buildPsySheet({ title: 't', body: '<p>متن</p>', signs: [] });
  assert.ok(sheet.className.split(' ').includes('ls'));
  assert.match(sheet.innerHTML, /<tfoot><tr><td class="pg-space">/);
  ctx.buildPsySheet({ title: 't', head: ['م', 'الاسم'], rows: [[1, 'أ']] });
  assert.equal(sheet.style.width, '267mm');
  assert.equal(ctx.printLandscape, true);
});

function makeSheet() {
  const attrs = {};
  return { style: {}, attrs, setAttribute(k, v) { attrs[k] = v; }, hasAttribute: (k) => k in attrs, removeAttribute(k) { delete attrs[k]; } };
}

test('ورقة الدعم النفسي لا تُوقَّع إلكترونيًا: التوقيع يحفظ نصها خارج السجلات ويعرضه بلا دخول', () => {
  for (const job of [{ title: 't', body: '<p>متن</p>', signs: [] }, { title: 't', head: ['م'], rows: [[1]] }]) {
    const sheet = makeSheet();
    const { ctx } = screen({ sheet, printLandscape: false, reportHead: () => '', reportSigns: () => '' });
    ctx.buildPsySheet(job);
    assert.ok(sheet.hasAttribute('data-nosign'));
    assert.ok(sheet.hasAttribute('data-private'));
  }
});

test('وضع الأرشفة يرفض ورقة الدعم النفسي', () => {
  const said = [];
  const ctx = load(['js/archive.js'], {
    document: { getElementById: () => null, addEventListener() {} }, window: { addEventListener() {} },
    app: { addEventListener() {} }, toast: (m) => said.push(m), printLandscape: true,
  });
  ctx.ARC.capture = true;
  let removed = false;
  const doc = { getElementById: () => ({ hasAttribute: (k) => k === 'data-private' }) };
  assert.equal(ctx.arcTakeCapture(doc, { remove() { removed = true; } }), true); // لا تُطبع ولا تُحفظ
  assert.equal(ctx.ARC.modal || null, null);
  assert.equal(ctx.ARC.capture, false);
  assert.ok(removed);
  assert.match(said[0], /لا تُؤرشف/);
});

// شاشة بنموذج تعديل مفتوح، وقاعدة لا يتأثر فيها صف (السجل تغيّر من حساب آخر)
function editing(extra = {}) {
  const asked = [];
  const chain = { update: () => chain, insert: () => chain, eq: () => chain, select: () => Promise.resolve({ data: [] }) };
  const s = screen({ render() {}, toast() {}, todayISO: () => '2026-12-26', sb: { from: () => chain }, window: { addEventListener() {}, scrollTo() {} }, confirm: (m) => { asked.push(m); return extra.answer; } });
  s.S.baseProfile = { role: 'counselor' };
  s.ui.psy = { uid: 'u1', tab: 'followups', f: {}, edit: null, shown: 200 };
  s.S.psy = { uid: 'u1', followups: [], students: [] };
  s.ctx.psyOpenForm('followups', { id: 'r1', updated_at: 'v1', student_name: 'طالب', class_name: 'السابع', day: '2026-12-01', problem: 'social', note: 'قديم', student_id: 's1' });
  return { ...s, asked, extra };
}

test('بعد رفض حفظ قديم يجلب «إلغاء» السجلات من جديد', async () => {
  const s = editing({ answer: true });
  await s.ctx.psySave();
  assert.ok(s.ui.psy.edit.error, 'الحفظ مرفوض والنموذج باقٍ');
  s.ctx.PSY_ACTS.cancel();
  assert.equal(s.ui.psy.edit, null);
  assert.equal(s.S.psy, null, 'وإلا فتح التعديل النسخة القديمة فرُفض ثانية');
});

test('ترك نموذج فيه كتابة يسأل أولًا، ومن رفض بقي النص', () => {
  for (const act of ['tab', 'cancel']) {
    const s = editing({ answer: false });
    s.ui.psy.edit.values.note = 'كتابة طويلة';
    s.ctx.PSY_ACTS[act]({ getAttribute: () => 'sessions' });
    assert.equal(s.asked.length, 1, act);
    assert.equal(s.ui.psy.edit.values.note, 'كتابة طويلة', act);
    assert.equal(s.ui.psy.tab, 'followups', act);
    s.extra.answer = true;
    s.ctx.PSY_ACTS[act]({ getAttribute: () => 'sessions' });
    assert.equal(s.ui.psy.edit, null, act);
  }
  const clean = editing({ answer: false });
  clean.ctx.PSY_ACTS.cancel();
  assert.equal(clean.asked.length, 0, 'لا سؤال إن لم يتغيّر شيء');
  assert.equal(clean.ui.psy.edit, null);
});

test('الدور الإضافي: معلم عليه العلامة مرشد في القسم ويبقى معلمًا في غيره', () => {
  const { ctx, S } = screen();
  const role = (p) => { S.baseProfile = p; return ctx.psyRole(); };
  assert.equal(role({ role: 'teacher', psych_counselor: true }), 'counselor');
  assert.equal(role({ role: 'supervisor', psych_counselor: true }), 'counselor');
  assert.equal(role({ role: 'manager', psych_counselor: true }), 'director');
  assert.equal(role({ role: 'pending', psych_counselor: true }), '');
});

test('المرشد النفسي: خانة واحدة تختار حسابًا، لا خيار أمام كل موظف', () => {
  const { ctx, S } = screen({ esc: (x) => String(x), displayName: (e) => e });
  const u = (id, role, psych_counselor = false) => ({ id, role, full_name: 'اسم-' + id, psych_counselor });
  S.psychMissing = false;
  S.users = [u('t1', 'teacher'), u('t2', 'teacher', true), u('s', 'supervisor'), u('m', 'manager'), u('a', 'superadmin'), u('c', 'counselor'), u('p', 'pending')];
  let html = ctx.psyAssignHtml();
  assert.equal(html.match(/<select/g).length, 1);
  assert.ok(!html.includes('checkbox'));
  assert.deepEqual([...html.matchAll(/<option value="([^"]*)"/g)].map((m) => m[1]), ['', 's', 't1', 't2']); // مرتبة بالاسم
  assert.match(html, /<option value="t2" selected>/);
  S.users[0].psych_counselor = true; // بقي من قبل لأكثر من حساب
  assert.match(ctx.psyAssignHtml(), /أكثر من حساب.*اسم-t1.*اسم-t2/);
  S.users = [{ id: 't1', role: 'teacher', full_name: 'x' }]; // العمود غير موجود بعد
  assert.equal(ctx.psyAssignHtml(), '');
  S.psychMissing = true;
  assert.equal(ctx.psyAssignHtml(), '');
});
