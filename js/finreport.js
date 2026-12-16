'use strict';
  /* ---------- الكشف المالي الشهري (#/finreport) ----------
     على نمط figma/Finanicial Statement.xlsx: تُكتب الحركات من واقع الفواتير (وارد أو منصرف: التاريخ، النوع، الطريقة، البيان،
     المبلغ، الفاتورة)، فيُحسب منها كشف الإيرادات، والمصروفات التفصيلية، وكشف الحركة الكامل بالرصيد التراكمي، والملخص.
     الرصيد المرحَّل من الشهر السابق تلقائي (المتبقي المحفوظ للشهر السابق) ويمكن استبداله.
     يُحفظ لكل شهر في financial_reports (supabase/financial_reports.sql)؛ يعدّله المدير العام ويراه المدير.
     يُطبع / PDF، ويُصدَّر ملف Excel بأوراق الملف الأصلي الأربع، ويُؤرشف لقطةً ثابتة في الأرشيف (زر «أرشفة»). */
  var FR_IN_TYPES = ['استلام', 'تحصيل', 'تبرع', 'أخرى'];
  var FR_OUT_TYPES = ['لوازم مكتبية', 'مشتريات المقصف', 'نظافة', 'ضيافة', 'مواصلات', 'صيانة', 'أجهزة ومعدات', 'مطبوعات', 'اتصالات وإنترنت', 'أخرى'];
  var FR_METHODS = ['نقدي', 'تحويل بنكي', 'محفظة إلكترونية', 'شيك'];
  var pendingFr = null;

  // الشهر المعروض: الشهر الحالي افتراضيًا (تُكتب الحركات أثناء الشهر)
  function frUi() {
    return ui.fr || (ui.fr = { month: todayISO().slice(0, 7), data: {}, loaded: {}, loading: {}, failed: {}, missing: false, draft: null, dirty: false, saving: false });
  }
  function frRowBlank(dir, date) { return { date: date || '', dir: dir || 'out', type: '', method: 'نقدي', desc: '', amount: '', inv: '', inv_no: '', cu_id: '' }; }
  function frNorm(saved) {
    var d = Object.assign({ prepared_on: todayISO(), opening: '', rows: [], notes: '' }, saved ? JSON.parse(JSON.stringify(saved)) : {});
    if (!Array.isArray(d.rows)) d.rows = [];
    d.rows = d.rows.map(function (r) { return Object.assign(frRowBlank(), r); });
    frSortRows(d);
    return d;
  }
  // ترتيب ثابت بالتاريخ (ما بلا تاريخ في آخره بترتيب كتابته)
  // مفتاح ترتيب من أي صيغة تاريخ (٢٠٢٦-١١-٠٣ أو 3/11/2026 …) إلى yyyy-mm-dd؛ ما لا يُقرأ في آخر القائمة
  function frDateKey(v) {
    var x = latinDigits(String(v == null ? '' : v)), m;
    if ((m = x.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})/))) return m[1] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[3]).slice(-2);
    if ((m = x.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{4})/))) return m[3] + '-' + ('0' + m[2]).slice(-2) + '-' + ('0' + m[1]).slice(-2);
    return '9999';
  }
  function frSortRows(d) {
    d.rows = d.rows.map(function (r, i) { return [r, i]; }).sort(function (a, b) {
      var x = frDateKey(a[0].date), y = frDateKey(b[0].date);
      return x < y ? -1 : x > y ? 1 : a[1] - b[1];
    }).map(function (p) { return p[0]; });
  }
  // يقبل: 4 (يوم الشهر المعروض)، 4/11، 4/11/2026، 2026-11-04 ← yyyy-mm-dd؛ '' للفراغ، null لما لا يُقرأ
  function frParseDate(v, key) {
    var x = latinDigits(String(v == null ? '' : v)).replace(/\s/g, ''), m, d, mo, y;
    if (!x) return '';
    if (/^\d{1,2}$/.test(x)) { d = +x; mo = +key.slice(5); y = +key.slice(0, 4); }
    else if ((m = x.match(/^(\d{1,2})[-\/.](\d{1,2})$/))) { d = +m[1]; mo = +m[2]; y = +key.slice(0, 4); }
    else if ((m = x.match(/^(\d{1,2})[-\/.](\d{1,2})[-\/.](\d{2}|\d{4})$/))) { d = +m[1]; mo = +m[2]; y = +m[3]; if (y < 100) y += 2000; }
    else if ((m = x.match(/^(\d{4})[-\/.](\d{1,2})[-\/.](\d{1,2})$/))) { y = +m[1]; mo = +m[2]; d = +m[3]; }
    else return null;
    if (mo < 1 || mo > 12 || d < 1 || d > new Date(y, mo, 0).getDate()) return null;
    return y + '-' + ('0' + mo).slice(-2) + '-' + ('0' + d).slice(-2);
  }
  function frOutside(date, key) { var k = frDateKey(date); return k !== '9999' && k.slice(0, 7) !== key; }
  function frBadDates(d, key) { return d.rows.filter(function (r) { return frOutside(r.date, key); }).length; }
  function frMonthEnd(key) { return addDays(shiftMonth(key, 1) + '-01', -1); }

  async function frLoad(key) {
    var u = frUi();
    if (u.loading[key]) return;
    u.loading[key] = true;
    // الشهر وما قبله (لترحيل الرصيد)
    var r = await sb.from('financial_reports').select('*').in('month', [key, shiftMonth(key, -1)]);
    u.loading[key] = false;
    if (r.error) {
      if (/financial_reports|PGRST205|42P01/.test((r.error.code || '') + ' ' + (r.error.message || ''))) u.missing = true;
      else { u.failed[key] = true; fail(r.error); }
      render();
      return;
    }
    u.failed[key] = false;
    var prev = shiftMonth(key, -1);
    u.data[key] = null;
    (r.data || []).forEach(function (x) { u.data[x.month] = x; u.loaded[x.month] = true; });
    if (!u.loaded[prev]) u.data[prev] = null;
    u.loaded[key] = true;
    u.loaded[prev] = true;
    if (u.month === key && !u.dirty) u.draft = frNorm(u.data[key] && u.data[key].data);
    render();
  }

  function frNum(v) {
    var s = latinDigits(String(v == null ? '' : v)).replace(/[,\s٬]/g, '').replace('٫', '.');
    return s === '' || isNaN(Number(s)) ? null : Number(s);
  }
  // المتبقي المحفوظ للشهر السابق (يُحفظ مع كل كشف)
  function frAutoOpening(key) {
    var p = frUi().data[shiftMonth(key, -1)];
    var n = p && p.data ? frNum(p.data.closing) : null;
    return n == null ? 0 : n;
  }
  function frInvText(r) {
    return r.inv === 'yes' ? 'يوجد فاتورة' + (r.inv_no ? ' رقم ' + r.inv_no : '') : r.inv === 'no' ? 'بدون فاتورة' : (r.inv_no ? 'فاتورة رقم ' + r.inv_no : '');
  }

  // كل ما تعرضه الورقة وملف Excel
  function frModel(key, d) {
    var t = function (v) { return String(v == null ? '' : v).trim(); };
    var rows = d.rows.map(function (r, i) {
      return { i: i, date: t(r.date), dir: r.dir === 'in' ? 'in' : 'out', type: t(r.type), method: t(r.method), desc: t(r.desc), amount: frNum(r.amount), inv: r.inv, inv_no: t(r.inv_no) };
    }).filter(function (r) { return r.amount != null || r.desc; });
    // ترتيب بالتاريخ ثابت (ما بلا تاريخ في آخره بترتيب كتابته)
    rows.sort(function (a, b) { var x = frDateKey(a.date), y = frDateKey(b.date); return x < y ? -1 : x > y ? 1 : a.i - b.i; });
    var opening = frNum(d.opening), autoOpen = frAutoOpening(key);
    if (opening == null) opening = autoOpen;
    var bal = opening, inc = 0, exp = 0;
    var ledger = rows.map(function (r) {
      var a = r.amount || 0;
      if (r.dir === 'in') { inc += a; bal += a; } else { exp += a; bal -= a; }
      return Object.assign({ bal: bal }, r);
    });
    return {
      key: key, label: monthLabel(key), prepared: d.prepared_on || todayISO(), notes: t(d.notes),
      opening: opening, autoOpening: autoOpen, ins: rows.filter(function (r) { return r.dir === 'in'; }), outs: rows.filter(function (r) { return r.dir === 'out'; }),
      ledger: ledger, inc: inc, exp: exp, closing: opening + inc - exp
    };
  }
  function frMoney(v) { return v == null ? '' : plainNum(v); }

  /* ----- الشاشة ----- */
  function renderFinReport() {
    var u = frUi(), key = u.month, edit = isAdmin();
    if (u.missing) {
      app.innerHTML = '<div class="card empty">الكشف المالي الشهري يحتاج جدولًا جديدًا.<br>' + (edit ? 'شغّل الملف <code dir="ltr">supabase/financial_reports.sql</code> في محرر SQL، ثم حدّث الصفحة.' : 'يشغّل المدير العام الملف <code dir="ltr">supabase/financial_reports.sql</code>.') + '</div>';
      return;
    }
    if (u.failed[key]) { app.innerHTML = '<div class="card empty">تعذّر تحميل الكشف المالي.<br><button type="button" class="btn" data-frretry data-ro-ok>إعادة المحاولة</button></div>'; return; }
    if (!u.loaded[key] || !u.loaded[shiftMonth(key, -1)]) { app.innerHTML = '<div class="card empty">جارٍ التحميل…</div>'; frLoad(key); return; }
    if (!u.draft) u.draft = frNorm(u.data[key] && u.data[key].data);
    var d = u.draft, dis = edit ? '' : ' disabled', saved = u.data[key], M = frModel(key, d);
    var inp = function (path, val, attrs) { return '<input type="text" data-fr="' + path + '" value="' + esc(val == null ? '' : val) + '"' + (attrs || '') + dis + '>'; };
    var sel = function (path, val, opts) {
      return '<select data-fr="' + path + '"' + dis + '>' + opts.map(function (o) { return '<option value="' + o[0] + '"' + (String(val) === o[0] ? ' selected' : '') + '>' + o[1] + '</option>'; }).join('') + '</select>';
    };

    var head = '<div class="page-head"><div><h1>الكشف المالي الشهري</h1><p>اكتب كل حركة من واقع الفواتير (وارد أو منصرف)، فيُحسب كشف الإيرادات والمصروفات التفصيلية وكشف الحركة بالرصيد التراكمي والملخص، ثم يُطبع أو يُصدَّر Excel أو يُؤرشف.</p></div></div>' +
      '<div class="card fr-bar"><div class="fr-fields">' +
        '<div class="fr-f"><label class="field" for="fr-month">الشهر</label><input type="month" id="fr-month" value="' + key + '" data-ro-ok></div>' +
        '<div class="fr-f"><label class="field" for="fr-open">الرصيد المرحَّل</label><input type="text" id="fr-open" data-fr="opening" inputmode="decimal" value="' + esc(d.opening) + '" placeholder="' + esc(frMoney(M.autoOpening)) + '"' + dis + '>' +
          '<div class="hint" style="margin:2px 0 0">تلقائي من الشهر السابق: ' + esc(frMoney(M.autoOpening)) + '</div></div>' +
        '<div class="hint fr-state" id="fr-state">' + frStateText() + '</div>' +
      '</div><div class="fr-acts">' +
        (edit ? '<button type="button" class="btn primary" data-frsave' + (u.saving ? ' disabled' : '') + '>حفظ</button>' : '') +
        '<button type="button" class="btn" data-frprint data-ro-ok>طباعة / PDF</button>' +
        '<button type="button" class="btn" data-frxlsx data-ro-ok>تصدير Excel</button>' +
        (arcAddCats().length ? '<button type="button" class="btn" data-arc-via="[data-frprint]" title="يحفظ ورقة الكشف كما هي في الأرشيف">أرشفة</button>' : '') +
      '</div></div>' +
      '<style>.fr-bar{display:flex;flex-direction:column;gap:14px}.fr-fields{display:flex;flex-wrap:wrap;gap:12px 20px;align-items:flex-start}' +
      '.fr-f{width:13em}.fr-f input{height:40px;box-sizing:border-box}.fr-state{flex:1;min-width:180px;align-self:center;margin:0}' +
      '.fr-acts{display:flex;flex-wrap:wrap;gap:10px;border-top:1px solid var(--line);padding-top:12px}</style>';

    var sum = '<div class="card"><h2>الملخص</h2><div class="table-wrap"><table class="grid" style="max-width:48em"><thead><tr><th>الرصيد المرحَّل</th><th>إجمالي الإيرادات</th><th>إجمالي المصروفات</th><th>المتبقي</th></tr></thead>' +
      '<tbody><tr style="font-weight:700;text-align:center"><td id="fr-s-open"></td><td id="fr-s-inc"></td><td id="fr-s-exp"></td><td id="fr-s-close"></td></tr></tbody></table></div>' +
      '<p class="hint" id="fr-s-count"></p></div>';

    var list = '<div class="card"><h2>الحركات (من واقع الفواتير)</h2>' +
      '<datalist id="fr-in-types">' + FR_IN_TYPES.map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>' +
      '<datalist id="fr-out-types">' + FR_OUT_TYPES.map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>' +
      '<datalist id="fr-methods">' + FR_METHODS.map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>' +
      (frBadDates(d, key) ? '<div class="hint" style="color:var(--danger,#B4493F);margin:0 0 8px"><b>' + frBadDates(d, key) + ' حركة بتاريخ خارج شهر ' + esc(monthLabel(key)) + '</b> (غالبًا خطأ في السنة، مثل 2006 بدل 2026) فتظهر في أول القائمة أو آخرها عند الترتيب. ' + (edit ? '<button type="button" class="btn" data-frfixdates>نقلها إلى الشهر مع إبقاء اليوم</button>' : '') + '</div>' : '') +
      (d.rows.length ? '<div class="table-wrap"><table class="grid"><thead><tr><th style="width:3em">م</th><th style="width:10em">التاريخ</th><th style="width:7em">الحركة</th><th style="width:10em">النوع</th><th style="width:8em">الطريقة</th>' +
        '<th style="min-width:16em">البيان</th><th style="width:8em">المبلغ (جنيه)</th><th style="width:9em">الفاتورة</th><th style="width:7em">رقم الفاتورة</th><th></th></tr></thead><tbody>' +
        d.rows.map(function (r, i) {
          return '<tr><td>' + (i + 1) + '</td><td>' + '<input type="text" inputmode="numeric" data-fr="rows.' + i + '.date" data-frdate value="' + esc(r.date ? dmy(frDateKey(r.date) === '9999' ? '' : frDateKey(r.date)) || r.date : '') + '" placeholder="اليوم" style="text-align:center"' + (frOutside(r.date, key) ? ' style="border-color:var(--danger,#B4493F);background:#fdf3f2" title="التاريخ خارج شهر ' + esc(monthLabel(key)) + '"' : '') + dis + '></td>' +
            '<td>' + sel('rows.' + i + '.dir', r.dir, [['in', 'وارد'], ['out', 'منصرف']]) + '</td>' +
            '<td>' + inp('rows.' + i + '.type', r.type, ' list="' + (r.dir === 'in' ? 'fr-in-types' : 'fr-out-types') + '"') + '</td>' +
            '<td>' + inp('rows.' + i + '.method', r.method, ' list="fr-methods"') + '</td>' +
            '<td>' + inp('rows.' + i + '.desc', r.desc, ' placeholder="البيان كما ورد"') + '</td>' +
            '<td>' + inp('rows.' + i + '.amount', r.amount, ' inputmode="decimal" style="text-align:center"') + '</td>' +
            '<td>' + sel('rows.' + i + '.inv', r.inv, [['', '—'], ['yes', 'يوجد فاتورة'], ['no', 'بدون فاتورة']]) + '</td>' +
            '<td>' + inp('rows.' + i + '.inv_no', r.inv_no, ' style="text-align:center"') + '</td>' +
            '<td style="white-space:nowrap">' + (r.dir === 'out' ? (r.cu_id ? '<span class="hint" style="margin:0" title="سُجّل هذا الصنف في صفحة العهد">✓ في العهدة</span> '
              : edit ? '<button type="button" class="btn" data-frcu="' + i + '" title="يضيف الصنف إلى صفحة العهد">تحويل إلى عهدة</button> ' : '') : '') +
            (edit ? '<button type="button" class="btn danger" data-frdel="' + i + '" title="حذف السطر">×</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>' : '<div class="empty">لا حركات لهذا الشهر بعد.</div>') +
      (edit ? '<div class="toolbar" style="margin-top:8px"><button type="button" class="btn" data-fradd="in">+ وارد</button><button type="button" class="btn" data-fradd="out">+ منصرف</button>' +
        (d.rows.length > 1 ? '<button type="button" class="btn" data-frsort>ترتيب حسب التاريخ</button>' : '') + '</div>' : '') +
      '<p class="hint">الوارد: استلام (من الإدارة أو المؤسسة) أو تحصيل (مثل إيراد المقصف). المنصرف: كل مصروف بفاتورته، واذكر في البيان من اشترى ومن أي إيراد دُفع. الكشف المطبوع يرتّب الحركات بالتاريخ.</p>' +
      '<label class="field" for="fr-notes">ملاحظات أسفل الكشف</label><input type="text" id="fr-notes" data-fr="notes" value="' + esc(d.notes) + '"' + dis + '></div>';

    app.innerHTML = head + sum + list + (saved ? '' : '<p class="hint">لم يُحفظ كشف هذا الشهر بعد.</p>');
    frRefreshCalc();
  }
  function frStateText() {
    var u = frUi(), s = u.data[u.month];
    if (u.dirty) return '<b style="color:var(--danger,#B4493F)">تغييرات غير محفوظة</b>';
    return s ? 'آخر حفظ: ' + esc(dmy(String(s.updated_at).slice(0, 10))) + (s.updated_by ? ' — ' + esc(s.updated_by) : '') : 'لم يُحفظ بعد';
  }
  // الأرقام المحسوبة تتحدث أثناء الكتابة دون إعادة رسم الشاشة
  function frRefreshCalc() {
    var u = frUi(), M = frModel(u.month, u.draft), set = function (id, v) { var el = document.getElementById(id); if (el) el.textContent = v; };
    set('fr-s-open', frMoney(M.opening));
    set('fr-s-inc', frMoney(M.inc));
    set('fr-s-exp', frMoney(M.exp));
    set('fr-s-close', frMoney(M.closing));
    set('fr-s-count', 'الحركات: ' + M.ins.length + ' وارد، ' + M.outs.length + ' منصرف.');
    var st = document.getElementById('fr-state');
    if (st) st.innerHTML = frStateText();
  }
  function frSet(path, val) {
    var p = path.split('.'), o = frUi().draft;
    for (var i = 0; i < p.length - 1; i++) o = o[/^\d+$/.test(p[i]) ? Number(p[i]) : p[i]];
    o[p[p.length - 1]] = val;
  }
  // ما يُحفظ: بلا أسطر فارغة ولا مسافات زائدة، ومعه المتبقي ليُرحَّل إلى الشهر التالي
  function frClean(d, key) {
    var t = function (v) { return String(v == null ? '' : v).trim(); };
    var c = { prepared_on: t(d.prepared_on), opening: t(d.opening), notes: t(d.notes),
      rows: d.rows.map(function (r) { return { date: t(r.date), dir: r.dir === 'in' ? 'in' : 'out', type: t(r.type), method: t(r.method), desc: t(r.desc), amount: t(r.amount), inv: r.inv || '', inv_no: t(r.inv_no), cu_id: r.dir === 'in' ? '' : t(r.cu_id) }; })
        .filter(function (r) { return r.desc || r.amount; }) };
    c.closing = frModel(key, c).closing;
    return c;
  }
  async function frSave() {
    var u = frUi(), key = u.month, end = frMonthEnd(key);
    var bad = u.draft.rows.filter(function (r) { return String(r.amount).trim() && frNum(r.amount) == null; }).length;
    if (bad) return toast('في ' + bad + ' سطر مبلغ غير صحيح؛ اكتب المبلغ أرقامًا فقط', true);
    var noAmt = u.draft.rows.filter(function (r) { return String(r.desc).trim() && !String(r.amount).trim(); }).length;
    if (noAmt) return toast('في ' + noAmt + ' سطر بيان بلا مبلغ', true);
    if (frNum(u.draft.opening) == null && String(u.draft.opening).trim()) return toast('الرصيد المرحَّل غير صحيح', true);
    var outside = u.draft.rows.filter(function (r) { return r.date && (r.date < key + '-01' || r.date > end); }).length;
    if (outside && !confirm('في ' + outside + ' سطر تاريخ خارج شهر ' + monthLabel(key) + '. حفظ على أي حال؟')) return;
    frSortRows(u.draft);
    u.saving = true;
    render();
    var r = await sb.from('financial_reports').upsert({ month: key, data: Object.assign(frClean(u.draft, key), { prepared_on: todayISO() }), updated_by: (S.profile && S.profile.full_name) || displayName(S.email), updated_at: new Date().toISOString() }).select().single();
    u.saving = false;
    if (r.error) { render(); return fail(r.error); }
    u.data[key] = r.data;
    if (u.month === key) { u.draft = frNorm(r.data.data); u.dirty = false; }
    toast('حُفظ الكشف المالي');
    render();
  }

  /* تحويل صنف منصرف إلى عهدة: يُضاف إلى صفحة العهد (custody_items) بالاسم والعدد، وملاحظته مصدره من الكشف،
     ويُعلَّم السطر برقم العهدة فلا يُحوَّل مرتين، ثم يُحفظ الكشف */
  var frCuBusy = false;
  async function frToCustody(i) {
    var u = frUi(), r = u.draft.rows[i];
    if (!r || r.dir !== 'out' || r.cu_id || frCuBusy) return;
    var item = String(r.desc || '').trim();
    if (!item) return toast('اكتب بيان الصنف أولًا', true);
    item = prompt('اسم الصنف في العهدة:', item);
    if (item == null || !(item = item.trim())) return;
    var q = prompt('العدد:', '1');
    if (q == null) return;
    var qty = parseInt(latinDigits(String(q)).trim(), 10);
    if (!(qty >= 0)) return toast('اكتب عددًا صحيحًا', true);
    var notes = ['من الكشف المالي ' + monthLabel(u.month), r.date ? dmy(r.date) : '', frNum(r.amount) != null ? frMoney(frNum(r.amount)) + ' جنيه' : '', frInvText(r)].filter(Boolean).join(' — ');
    frCuBusy = true;
    var ins = await sb.from('custody_items').insert({ item: item, qty: qty, notes: notes, created_by: (S.profile && S.profile.full_name) || displayName(S.email) }).select().single();
    frCuBusy = false;
    if (ins.error) return fail(ins.error);
    var c = cuState();
    if (c.loaded) c.list.push(ins.data);
    r.cu_id = ins.data.id;
    u.dirty = true;
    toast('أُضيف «' + item + '» إلى العهد');
    await frSave();
    if (u.dirty) toast('احفظ الكشف ليبقى السطر معلَّمًا «في العهدة»', true);
  }

  document.addEventListener('input', function (e) {
    if (location.hash !== '#/finreport') return;
    var el = e.target.closest('[data-fr]');
    // القوائم المنسدلة في change
    if (!el || el.tagName === 'SELECT' || el.hasAttribute('data-frdate') || !frUi().draft) return;
    frSet(el.getAttribute('data-fr'), el.value);
    frUi().dirty = true;
    frRefreshCalc();
  });
  document.addEventListener('change', function (e) {
    if (location.hash !== '#/finreport') return;
    var el = e.target.closest('select[data-fr]');
    if (el && frUi().draft) {
      frSet(el.getAttribute('data-fr'), el.value);
      frUi().dirty = true;
      // تغيير نوع الحركة يغيّر قائمة الأنواع المقترحة
      if (/\.dir$/.test(el.getAttribute('data-fr'))) return render();
      return frRefreshCalc();
    }
    if (e.target.matches && e.target.matches('input[data-frdate]') && frUi().draft) {
      var iso = frParseDate(e.target.value, frUi().month);
      if (iso === null) { toast('تاريخ غير مفهوم. اكتب اليوم فقط (مثل 4) أو 4/11 أو 4/11/2026', true); return render(); }
      frSet(e.target.getAttribute('data-fr'), iso);
      frUi().dirty = true;
      frSortRows(frUi().draft);
      return render();
    }
    if (e.target.id !== 'fr-month') return;
    var u = frUi(), v = e.target.value;
    if (!/^\d{4}-\d{2}$/.test(v) || v === u.month) return;
    if (u.dirty && !confirm('في كشف ' + monthLabel(u.month) + ' تغييرات غير محفوظة. الانتقال إلى شهر آخر يتجاهلها. متابعة؟')) { e.target.value = u.month; return; }
    u.month = v; u.draft = null; u.dirty = false;
    render();
  });
  document.addEventListener('click', function (e) {
    if (location.hash !== '#/finreport' || !e.target.closest) return;
    var u = frUi(), el;
    if (e.target.closest('[data-frretry]')) { u.failed[u.month] = false; return render(); }
    if (!u.draft) return;
    if (e.target.closest('[data-frsave]')) return frSave();
    if (e.target.closest('[data-frprint]')) { pendingFr = frModel(u.month, u.draft); return printNow(); }
    if (e.target.closest('[data-frxlsx]')) return frXlsx(frModel(u.month, u.draft));
    if ((el = e.target.closest('[data-fradd]'))) {
      var last = u.draft.rows[u.draft.rows.length - 1], today = todayISO();
      var date = last && last.date ? last.date : today.slice(0, 7) === u.month ? today : u.month + '-01';
      u.draft.rows.push(frRowBlank(el.getAttribute('data-fradd'), date));
      u.dirty = true;
      render();
      var ins = app.querySelectorAll('[data-fr$=".desc"]');
      if (ins.length) ins[ins.length - 1].focus();
      return;
    }
    if (e.target.closest('[data-frfixdates]')) {
      var last = Number(frMonthEnd(u.month).slice(8)), fixed = 0;
      u.draft.rows.forEach(function (r) {
        if (!frOutside(r.date, u.month)) return;
        var day = Number(frDateKey(r.date).slice(8));
        if (day >= 1 && day <= last) { r.date = u.month + '-' + ('0' + day).slice(-2); fixed++; }
      });
      u.dirty = true;
      frSortRows(u.draft);
      toast('نُقلت ' + fixed + ' حركة إلى شهر ' + monthLabel(u.month) + '، راجعها ثم احفظ');
      return render();
    }
    if (e.target.closest('[data-frsort]')) {
      frSortRows(u.draft);
      u.dirty = true;
      return render();
    }
    if ((el = e.target.closest('[data-frcu]'))) return frToCustody(Number(el.getAttribute('data-frcu')));
    if ((el = e.target.closest('[data-frdel]'))) {
      var r = u.draft.rows[Number(el.getAttribute('data-frdel'))];
      if (r && (String(r.desc).trim() || String(r.amount).trim()) && !confirm('حذف السطر «' + (String(r.desc).trim() || r.amount) + '»؟' + (r.cu_id ? '\nالصنف المسجَّل في العهد يبقى فيها؛ احذفه من صفحة العهد إن لزم.' : ''))) return;
      u.draft.rows.splice(Number(el.getAttribute('data-frdel')), 1);
      u.dirty = true;
      return render();
    }
  });

  /* ----- الورقة المطبوعة (A4 طولي) -----
     الأقسام جداول متتالية داخل جدول خارجي يكرر الهامش العلوي والسفلي في كل صفحة؛ عنوان كل قسم ورؤوس أعمدته تتكرر إن امتد */
  function buildFinSheet(M) {
    sheet.className = 'ls fr-sheet';
    sheet.removeAttribute('data-fit');
    sheet.style.paddingTop = '0';
    sheet.style.paddingBottom = '0';
    var c = function (v, b) { return '<td class="c">' + (b ? '<b>' + esc(v) + '</b>' : esc(v)) + '</td>'; };
    var tbl = function (title, heads, body, widths) {
      return '<table class="rz" style="margin-bottom:.5em">' + (widths ? '<colgroup>' + widths.map(function (w) { return '<col style="width:' + w + '">'; }).join('') + '</colgroup>' : '') +
        '<thead><tr><td colspan="' + heads.length + '" style="border:0;padding:0;background:none"><div class="rsec">' + title + '</div></td></tr>' +
        '<tr>' + heads.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' + body + '</tbody></table>';
    };
    var none = function (n) { return '<tr><td colspan="' + n + '" class="c">لا يوجد</td></tr>'; };
    var head = reportHead('الكشف المالي الشهري — ' + M.label, [['الشهر', M.label]]);
    var body =
      tbl('الملخص', ['الرصيد المرحَّل', 'إجمالي الإيرادات', 'إجمالي المصروفات', 'المتبقي'],
        '<tr>' + c(frMoney(M.opening), true) + c(frMoney(M.inc), true) + c(frMoney(M.exp), true) + c(frMoney(M.closing), true) + '</tr>') +
      tbl('كشف الحركة', ['م', 'التاريخ', 'النوع', 'البيان', 'الفاتورة', 'الوارد', 'المنصرف', 'الرصيد'],
        '<tr>' + c('') + c('') + c('') + '<td><b>الرصيد المرحَّل</b></td>' + c('') + c('') + c('') + c(frMoney(M.opening), true) + '</tr>' +
        M.ledger.map(function (r, i) {
          return '<tr>' + c(i + 1) + c(r.date ? dmy(r.date) : '') + c(r.type) + '<td>' + esc(r.desc) + '</td>' + c(r.dir === 'out' ? frInvText(r) : '') +
            c(r.dir === 'in' ? frMoney(r.amount) : '') + c(r.dir === 'out' ? frMoney(r.amount) : '') + c(frMoney(r.bal), true) + '</tr>';
        }).join('') +
        '<tr class="total"><td colspan="5">الإجمالي — المتبقي</td>' + c(frMoney(M.inc)) + c(frMoney(M.exp)) + c(frMoney(M.closing)) + '</tr>', ['4%', '10%', '11%', '30%', '13%', '10%', '10%', '12%']) +
      (M.notes ? '<p style="margin:.3em 0 0"><b>ملاحظات:</b> ' + esc(M.notes) + '</p>' : '') +
      reportSigns([['معدّ الكشف', ''], [principalTitle(), principalName()]]);
    var cell = 'border:0;padding:0';
    sheet.innerHTML = '<table style="font-size:1em;' + cell + '"><thead><tr><td class="pg-space" style="' + cell + '"></td></tr></thead>' +
      '<tbody><tr style="break-inside:auto"><td style="' + cell + '">' + head + body + '</td></tr></tbody>' +
      '<tfoot><tr><td class="pg-space" style="' + cell + '"></td></tr></tfoot></table>';
  }

  /* ----- ملف Excel: أوراق الملف الأصلي الأربع، والمجاميع والرصيد معادلات ----- */
  async function frXlsx(M) {
    try {
      await loadXlsx();
      var wb = XLSX.utils.book_new(), title = schoolName() + ' — الكشف المالي الشهري — ' + M.label;
      wb.Workbook = { Views: [{ RTL: true }] };
      var dt = function (r) { return r.date ? dmy(r.date) : ''; };
      var sheetOf = function (aoa, cols) { var ws = XLSX.utils.aoa_to_sheet(aoa); ws['!cols'] = cols.map(function (w) { return { wch: w }; }); return ws; };
      var top = [[title], []], h0 = top.length + 1; // أول صف بيانات (ترقيم Excel)
      // الإيرادات
      var inRows = M.ins.map(function (r, i) { return [i + 1, dt(r), r.type, r.method, r.desc, r.amount || 0]; });
      var inEnd = h0 + inRows.length;
      var wsIn = sheetOf(top.concat([['م', 'التاريخ', 'النوع', 'المصدر/الطريقة', 'البيان كما ورد', 'المبلغ (جنيه)']], inRows,
        [['', '', '', '', 'إجمالي الإيرادات', { t: 'n', v: M.inc, f: inRows.length ? 'SUM(F' + (h0 + 1) + ':F' + inEnd + ')' : '0' }]]), [5, 12, 12, 14, 60, 14]);
      // المصروفات التفصيلية
      var outRows = M.outs.map(function (r, i) { return [i + 1, dt(r), r.type, r.desc, frInvText(r), r.amount || 0]; });
      var outEnd = h0 + outRows.length;
      var wsOut = sheetOf(top.concat([['م', 'التاريخ', 'النوع', 'بيان المصروف', 'الفاتورة', 'المبلغ (جنيه)']], outRows,
        [['', '', '', 'إجمالي المصروفات', '', { t: 'n', v: M.exp, f: outRows.length ? 'SUM(F' + (h0 + 1) + ':F' + outEnd + ')' : '0' }]]), [5, 12, 14, 60, 22, 14]);
      // كشف الحركة الكامل: الرصيد التراكمي = السابق + الوارد − المنصرف
      var lFirst = h0 + 1; // صف الرصيد المرحَّل
      var lRows = [['', '', '', 'الرصيد المرحَّل', '', '', M.opening]].concat(M.ledger.map(function (r, i) {
        var row = lFirst + 1 + i;
        return [i + 1, dt(r), r.dir === 'in' ? 'داخل' : 'خارج', r.desc, r.dir === 'in' ? r.amount || 0 : '', r.dir === 'out' ? r.amount || 0 : '',
          { t: 'n', v: r.bal, f: 'G' + (row - 1) + '+N(E' + row + ')-N(F' + row + ')' }];
      }));
      var lEnd = lFirst + M.ledger.length;
      var wsL = sheetOf(top.concat([['م', 'التاريخ', 'نوع الحركة', 'البيان', 'الوارد', 'المنصرف', 'الرصيد التراكمي']], lRows,
        [['', '', '', 'الإجمالي', { t: 'n', v: M.inc, f: 'SUM(E' + lFirst + ':E' + lEnd + ')' }, { t: 'n', v: M.exp, f: 'SUM(F' + lFirst + ':F' + lEnd + ')' }, { t: 'n', v: M.closing, f: 'G' + lEnd }]]), [5, 12, 10, 60, 12, 12, 16]);
      // الملخص النهائي
      var wsS = sheetOf([[title], [], ['البيان', 'المبلغ (جنيه)'], ['الرصيد المرحَّل', M.opening],
        ['إجمالي الإيرادات', { t: 'n', v: M.inc, f: "'الإيرادات'!F" + (inEnd + 1) }], ['إجمالي المصروفات', { t: 'n', v: M.exp, f: "'المصروفات التفصيلية'!F" + (outEnd + 1) }],
        ['المتبقي', { t: 'n', v: M.closing, f: 'B4+B5-B6' }]].concat(M.notes ? [[], ['ملاحظات', M.notes]] : []), [30, 18]);
      XLSX.utils.book_append_sheet(wb, wsIn, 'الإيرادات');
      XLSX.utils.book_append_sheet(wb, wsOut, 'المصروفات التفصيلية');
      XLSX.utils.book_append_sheet(wb, wsL, 'كشف الحركة الكامل');
      XLSX.utils.book_append_sheet(wb, wsS, 'الملخص نهائي');
      XLSX.writeFile(wb, 'الكشف-المالي-' + M.key + '.xlsx');
    } catch (err) {
      toast('تعذّر إنشاء ملف Excel: ' + (err.message || err), true);
    }
  }
