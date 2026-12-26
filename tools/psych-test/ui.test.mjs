import test from 'node:test';
import assert from 'node:assert/strict';
import { load } from './load.mjs';

function screen() {
  const S = { uid: 'u1', profile: null, baseProfile: null, settings: null };
  const ui = {};
  const app = { addEventListener() {}, innerHTML: '' };
  const ctx = load(['js/psych-data.js', 'js/psych.js'], { S, ui, app });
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
