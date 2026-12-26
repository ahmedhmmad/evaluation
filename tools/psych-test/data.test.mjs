import test from 'node:test';
import assert from 'node:assert/strict';
import { load, plain, src } from './load.mjs';

const c = () => load(['js/psych-data.js']);
const none = { from: '', to: '', kind: '', cls: '', name: '' };

test('الفلترة بالصف المحفوظ وباسم الطالب أو موضوع الحصة', () => {
  const { psyFilter } = c();
  const rows = [
    { day: '2026-12-01', student_name: 'أحمد تجريبي', class_name: 'السابع', kind: 'urgent' },
    { day: '2026-11-01', student_name: 'سالم تجريبي', class_name: 'الثامن', kind: 'family' },
    { day: '2026-12-05', topic: 'التنمر', class_names: ['السابع', 'الثامن'], status: 'draft' },
  ];
  const pick = (f) => plain(psyFilter(rows, { ...none, ...f })).map((r) => r.student_name || r.topic);
  assert.deepEqual(pick({ cls: 'السابع' }), ['أحمد تجريبي', 'التنمر']);
  assert.deepEqual(pick({ name: 'احمد' }), ['أحمد تجريبي']);
  assert.deepEqual(pick({ name: 'التنمر' }), ['التنمر']);
  assert.deepEqual(pick({ from: '2026-12-01', to: '2026-12-04' }), ['أحمد تجريبي']);
  assert.deepEqual(pick({ kind: 'family' }), ['سالم تجريبي']);
});

test('الإحصاءات داخل الفترة وحدها', () => {
  const { psyStats } = c();
  const s = plain(psyStats({
    consultations: [{ day: '2026-12-01', kind: 'urgent', source: 'self' }, { day: '2026-10-01', kind: 'urgent', source: 'self' }],
    followups: [{ day: '2026-12-02' }],
    sessions: [{ day: '2026-12-02', status: 'approved' }, { day: '2026-12-03', status: 'draft' }],
    groups: [],
  }, { from: '2026-12-01', to: '' }));
  assert.deepEqual([s.consultations, s.byKind.urgent, s.bySource.self, s.followups, s.sessions, s.sessionsApproved, s.groups], [1, 1, 1, 1, 2, 1, 0]);
});

test('أزرار السجل حسب الحالة والدور', () => {
  const { psyActions } = c();
  const a = (status, role) => psyActions({ status }, role).join();
  assert.equal(a('draft', 'counselor'), 'edit,send,delete,print');
  assert.equal(a('review', 'counselor'), 'view,print');
  assert.equal(a('draft', 'director'), 'view,print');
  assert.equal(a('review', 'director'), 'view,approve,return,print');
  assert.equal(a('approved', 'director'), 'view,return,print');
  assert.equal(a('draft', 'admin'), 'edit,send,delete,print');
});

test('المطبوعة تُظهر النص كما هو وتاريخ الاعتماد للمعتمد وحده', () => {
  const { psyDocHtml } = c();
  const row = { status: 'review', student_name: '<b>طالب</b>', class_name: 'السابع', domain: 'psych', goal: '<img src=x>', approved_at: '2026-12-09T10:00:00Z' };
  const html = psyDocHtml('session', row, 'الأربعاء', '09/12/2026');
  assert.ok(html.includes('&lt;b&gt;طالب&lt;/b&gt;') && html.includes('&lt;img src=x&gt;') && !html.includes('<img'));
  assert.ok(!html.includes('تاريخ الاعتماد'));
  assert.ok(psyDocHtml('session', { ...row, status: 'approved' }, 'الأربعاء', '09/12/2026').includes('تاريخ الاعتماد'));
  assert.ok(psyDocHtml('group', { status: 'draft', class_names: ['السابع', 'الثامن'], topic: 'التنمر' }, 'الأحد', '06/12/2026').includes('السابع، الثامن'));
});

test('جداول القسم في النسختين الاحتياطيتين، وتُستعاد بدالتها', () => {
  const admin = src('js/admin.js'), auto = src('supabase/auto_backup.sql');
  for (const t of ['psych_consultations', 'psych_followups', 'psych_sessions', 'psych_groups']) {
    assert.match(admin, new RegExp(`name: '${t}'[^}]*rpc: 'psych_restore'`), t);
    assert.ok(auto.includes(`'${t}'`), t);
  }
  assert.match(admin, /if \(t\.rpc\)|t\.rpc \?/);
});
