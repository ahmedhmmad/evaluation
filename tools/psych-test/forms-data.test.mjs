import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { load, plain } from './load.mjs';

export function formsContext(extra = {}) {
  const attrs = {};
  const sheet = { style: {}, attrs, setAttribute(k, v) { attrs[k] = v; }, hasAttribute: (k) => k in attrs, innerHTML: '' };
  const ctx = load(['js/forms-data.js'], {
    sheet, printNow() {}, fitSheet() {}, REPORT: { logo: 'logo.png' },
    letterhead: () => '<div class="rh"></div>', schoolName: () => 'أكاديمية الركيزة الثالثة',
    academicYear: () => '2026/2027', principalTitle: () => 'مدير الأكاديمية', dmy: (d) => String(d || '').slice(0, 10).split('-').reverse().join('/'),
    ...extra,
  });
  return { ctx, sheet };
}

const STATUSES = {
  no_transfer: ['بانتظار التوقيع', 'تم التوقيع', 'مرفوض'],
  return_pledge: ['تحت الملاحظة', 'ملتزم', 'إنذار نهائي', 'مخالف / فصل نهائي'],
  suspend_week: ['قيد الانتظار', 'نعم', 'لا'],
  dismissal: ['قيد الإبلاغ', 'تم الإبلاغ وتسليم النسخة', 'لم يحضر ولي الأمر'],
  responsibility: ['بانتظار التوقيع', 'تم التوقيع والتسليم', 'مرفوض / يحتاج مراجعة'],
};

test('الأنواع الخمسة وحالاتها كما في قيد الجدول', () => {
  const { ctx } = formsContext();
  assert.deepEqual(plain(Object.keys(ctx.FRM.KINDS)), Object.keys(STATUSES));
  const sql = fs.readFileSync(new URL('../../supabase/forms.sql', import.meta.url), 'utf8');
  for (const [k, list] of Object.entries(STATUSES)) {
    assert.deepEqual(plain(ctx.FRM.KINDS[k].statuses), list, k);
    assert.ok(sql.includes(`when '${k}' then status in (${list.map((s) => `'${s}'`).join(', ')})`), k);
  }
});

test('النموذج الفارغ خطوط منقّطة باسم الأكاديمية', () => {
  const { ctx } = formsContext();
  for (const k of Object.keys(STATUSES)) {
    const html = ctx.frmSheetHtml(k, null);
    assert.match(html, /\.{10}/, k);
    assert.ok(html.includes('الأكاديمية') || html.includes('المدرسة'), k);
    assert.doesNotMatch(html, /undefined|null|NaN/, k);
  }
});

test('النموذج المعبأ يعرض النص كما هو، وذو النسختين بخط قص', () => {
  const { ctx } = formsContext();
  for (const k of Object.keys(STATUSES)) {
    const html = ctx.frmSheetHtml(k, { student_name: 'طالب <x>', issued_on: '2026-09-10', data: { guardian: '<g>', reasons: '<r>', reason: '<r>', section_name: 'السابع' } });
    assert.ok(html.includes('طالب &lt;x&gt;'), k);
    assert.doesNotMatch(html, /<x>|<g>|<r>/, k);
    const two = k === 'no_transfer' || k === 'suspend_week';
    assert.equal((html.match(/class="fm-copy"/g) || []).length, two ? 2 : 0, k);
    assert.equal(html.includes('fm-cut'), two, k);
  }
});

test('أسباب كثيرة الأسطر تُدمج كي تتسع الصفحة', () => {
  const { ctx } = formsContext();
  const reasons = Array.from({ length: 20 }, (_, i) => 'سطر ' + i).join('\n');
  const html = ctx.frmSheetHtml('dismissal', { student_name: 'أ', issued_on: '2026-09-10', data: { reasons } });
  assert.ok(html.includes('سطر 0؛ سطر 1'));
});

test('الطباعة بلا توقيع إلكتروني، وأرشفتها مسموحة', () => {
  const { ctx, sheet } = formsContext();
  ctx.buildFormSheet({ kind: 'responsibility', rec: null });
  assert.ok(sheet.hasAttribute('data-nosign'));
  assert.ok(!sheet.hasAttribute('data-private'));
  assert.ok(sheet.className.includes('fm-responsibility'));
});

test('لا يرد اسم جهة أخرى في أي ملف متتبَّع', () => {
  const root = new URL('../../', import.meta.url);
  const files = execFileSync('git', ['ls-files', '-z', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' }).split('\0').filter((f) => /\.(js|mjs|html|sql|md|json|css)$/.test(f) && !f.includes('node_modules'));
  const bad = /\u0641\u0631\u0633\u0627\u0646|f[ou]rsan/i;
  assert.deepEqual(files.filter((f) => fs.existsSync(new URL(f, root)) && bad.test(fs.readFileSync(new URL(f, root), 'utf8'))), []);
});

test('النماذج في النسخة الاحتياطية وسجل التدقيق', () => {
  const read = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');
  const admin = read('js/admin.js');
  assert.match(admin, /name: 'form_records', label: 'النماذج', key: 'id', rpc: 'forms_restore'/);
  assert.match(admin, /form_records: 'النماذج'/);
  assert.match(read('supabase/auto_backup.sql'), /'form_records'/);
});

test('دليل التشغيل يذكر مكان إعادة الطالب المفصول الصحيح', () => {
  const doc = fs.readFileSync(new URL('../../docs/FORMS.md', import.meta.url), 'utf8');
  assert.ok(doc.includes('«شئون الطلاب ← الفصل»') && !doc.includes('أعده من شاشة الطلاب'));
});
