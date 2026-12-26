// يحمّل ملفات js الموقع في نطاق واحد كما يفعل index.html، مع ما تأخذه من بقية الملفات.
import fs from 'node:fs';
import vm from 'node:vm';

export const src = (p) => fs.readFileSync(new URL('../../' + p, import.meta.url), 'utf8');

export function load(files, extra = {}) {
  const ctx = vm.createContext({
    esc: (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])),
    norm: (s) => String(s || '').replace(/[أإآ]/g, 'ا').replace(/ة/g, 'ه').replace(/ى/g, 'ي').trim(),
    ...extra,
  });
  for (const f of files) vm.runInContext(src(f), ctx, { filename: f });
  return ctx;
}
// مقارنة قيم خرجت من نطاق vm
export const plain = (v) => JSON.parse(JSON.stringify(v));
