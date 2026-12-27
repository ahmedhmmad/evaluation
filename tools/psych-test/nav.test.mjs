import test from 'node:test';
import assert from 'node:assert/strict';
import { load, plain, src } from './load.mjs';

const KEYS = ['students', 'classes', 'affairs', 'attendance', 'staffatt', 'grades', 'exams', 'teachers', 'visits', 'results', 'staff', 'forms', 'psych', 'timetable', 'rooms', 'admin', 'audit'];

test('ترتيب القائمة: الطلاب ثم النماذج ثم المعلمون ثم الدعم النفسي ثم الحضور ثم الاختبارات', () => {
  const ctx = load(['js/assess.js'], {
    S: {}, app: {}, document: { addEventListener() {} }, MutationObserver: class { observe() {} },
  });
  const groups = [{ items: [['#/', 'home', 'الرئيسية']] }, { title: 'الكل', items: KEYS.map((k) => ['#/' + k, k, k]) }];
  const keys = plain(ctx.hubCollapse(groups).flatMap((g) => g.items.map((it) => it[1])));
  assert.deepEqual(keys.slice(0, 7), ['home', 'hub-students', 'forms', 'hub-people', 'psych', 'hub-attend', 'assess']);
});

test('تبويبات الدعم النفسي بشكل تبويبات الأقسام، وتبقى للمدير', () => {
  const app = { addEventListener() {}, innerHTML: '' };
  const S = { uid: 'u1', baseProfile: { role: 'manager' }, profile: null };
  S.psy = { uid: 'u1', consultations: [], followups: [], sessions: [], groups: [], students: [] };
  const ctx = load(['js/psych-data.js', 'js/psych.js'], { S, ui: {}, app, window: { addEventListener() {} } });
  ctx.renderPsych();
  const nav = app.innerHTML.match(/<nav class="tabs[^>]*>(.*?)<\/nav>/s);
  assert.ok(nav, 'شريط تبويبات');
  const buttons = nav[1].match(/<button[^>]*>/g);
  assert.equal(buttons.length, 5);
  assert.equal(buttons.filter((b) => b.includes('class="on"')).length, 1);
  for (const b of buttons) assert.ok(b.includes('data-ro-ok') && b.includes('data-psy="tab"'), b);
});

test('المرشد الممنوح شاشة لا يُحصر في قسمه وهو داخلها', () => {
  const def = src('js/core.js').match(/function isCounselor\(\) \{[^\n]*\}/)[0];
  // داخل الشاشة الممنوحة (وعند حساب قائمتها) يصير S.profile كمدير النظام، والحساب الأصلي مرشد
  const ask = (now) => new Function('S', 'role', 'psyRole', def + '; return isCounselor();')(
    { profile: { role: now }, baseProfile: { role: 'counselor' } }, () => now, () => 'counselor');
  assert.equal(ask('counselor'), true);
  assert.equal(ask('superadmin'), false);
});
