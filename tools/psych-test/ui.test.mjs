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
  const sheet = { style: {} };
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
  const sheet = { style: {} };
  const { ctx } = screen({ sheet, printLandscape: false, reportHead: () => '<h1>x</h1>', reportSigns: () => '<div class="rs"></div>' });
  ctx.buildPsySheet({ title: 't', body: '<p>متن</p>', signs: [] });
  assert.ok(sheet.className.split(' ').includes('ls'));
  assert.match(sheet.innerHTML, /<tfoot><tr><td class="pg-space">/);
  ctx.buildPsySheet({ title: 't', head: ['م', 'الاسم'], rows: [[1, 'أ']] });
  assert.equal(sheet.style.width, '267mm');
  assert.equal(ctx.printLandscape, true);
});
