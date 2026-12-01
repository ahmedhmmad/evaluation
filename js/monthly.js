'use strict';
  /* ---------- التقرير الشهري الشامل ----------
     ورقة شهرية أفقية على نمط reports/MonthlyReport.docx: البيانات العامة والإدارية والإشراف التربوي، والتقرير المالي،
     وكشف حركة الحافلات والمشرفين، وكشف تحصيل رسوم المواصلات، واحتياجات المدرسة التطويرية.
     ما في النظام يُحسب تلقائيًا: العاملون على رأس عملهم خلال الشهر، وعدد الشعب، وأيام الدراسة (بلا الجمعة والسبت والعطل)،
     ومحاضر الاجتماعات في الأرشيف، والزيارات الإشرافية، والمواصلات لدورة الشهر (كتقرير الباصات). وكل رقم تلقائي يمكن استبداله.
     وما ليس في النظام يُكتب لكل شهر ويُحفظ في monthly_reports (supabase/monthly_reports.sql).
     يعدّله المدير العام ويراه المدير؛ ويُطبع / PDF ويُنزَّل ملف Word. */
  var MR_MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
  var pendingMr = null;

  // الشهر المعروض: الشهر السابق افتراضيًا (يُعدّ التقرير بعد انتهاء شهره)
  function mrUi() {
    return ui.mr || (ui.mr = { month: shiftMonth(todayISO().slice(0, 7), -1), data: {}, auto: {}, loading: {}, failed: {}, missing: false, draft: null, dirty: false, saving: false });
  }
  function mrBlank() {
    return {
      prepared_on: todayISO(), leaves: '', circulars: '', notes: '', over: {},
      fin: [
        { auto: 'transport', label: 'مواصلات', inc_label: 'رسوم المواصلات المحصّلة', inc: '', exp_label: 'رسوم المواصلات المدفوعة', exp: '' },
        { label: 'نثريات', inc_label: 'نثريات احتياجات المدرسة', inc: '', exp_label: 'ما تم صرفه', exp: '' }
      ],
      bus_notes: {}, needs: [{ item: '', unit: 'عدد', qty: '', notes: '' }], needs_note: ''
    };
  }
  // المحفوظ (أو تقرير جديد) نسخةً للتعديل
  function mrNorm(saved) {
    var d = Object.assign(mrBlank(), saved ? JSON.parse(JSON.stringify(saved)) : {});
    if (!d.over || typeof d.over !== 'object') d.over = {};
    if (!d.bus_notes || typeof d.bus_notes !== 'object') d.bus_notes = {};
    if (!Array.isArray(d.fin)) d.fin = mrBlank().fin;
    if (!Array.isArray(d.needs)) d.needs = [];
    if (!d.needs.length) d.needs.push({ item: '', unit: 'عدد', qty: '', notes: '' });
    return d;
  }
  function mrMonthEnd(key) { return addDays(shiftMonth(key, 1) + '-01', -1); }

  async function mrLoad(key) {
    var u = mrUi();
    if (u.loading[key]) return;
    u.loading[key] = true;
    var from = key + '-01', to = mrMonthEnd(key);
    var res = await Promise.all([
      sb.from('monthly_reports').select('*').eq('month', key).maybeSingle(),
      // محاضر الاجتماعات المؤرخة في الشهر (بلا المرفقات)
      sb.from('archive_docs').select('id', { count: 'exact', head: true }).eq('kind', 'minutes').is('parent_id', null).gte('doc_date', from).lte('doc_date', to),
      // أيام الإجازة لكل الموظفين في الشهر من «دوام الموظفين»
      fetchAll(function () { return sb.from('staff_attendance').select('teacher_id,day').eq('status', 'leave').gte('day', from).lte('day', to).order('day').order('teacher_id'); })
    ]);
    u.loading[key] = false;
    var r = res[0];
    if (r.error) {
      if (/monthly_reports|PGRST205|42P01/.test((r.error.code || '') + ' ' + (r.error.message || ''))) u.missing = true;
      else { u.failed[key] = true; fail(r.error); }
      render();
      return;
    }
    u.failed[key] = false;
    // الجمعة والسبت والعطل لا تُعدّ إجازة (كما في حساب الرواتب)
    u.auto[key] = { meetings: res[1].error ? null : res[1].count || 0,
      leaves: res[2] ? res[2].filter(function (x) { return !attOff(String(x.day).slice(0, 10)); }).length : null };
    u.data[key] = r.data || null;
    if (u.month === key && !u.dirty) u.draft = mrNorm(r.data && r.data.data);
    render();
  }

  // أيام الدراسة في الشهر: كل الأيام عدا الجمعة والسبت والعطل المسجلة (كما في كشف الحضور)
  function mrSchoolDays(key) {
    var n = 0, end = mrMonthEnd(key);
    for (var d = key + '-01'; d <= end; d = addDays(d, 1)) if (!attOff(d)) n++;
    return n;
  }
  // المواصلات لدورة الشهر: أرقام تقرير الباصات نفسه
  function mrBusData(key) {
    if (S.transportMissing || !S.tPay[key]) return null;
    var old = ui.tMonth;
    ui.tMonth = key;
    try { return busReportData(); } finally { ui.tMonth = old; }
  }
  function mrAuto(key) {
    var a = mrUi().auto[key] || {}, from = key + '-01', to = mrMonthEnd(key);
    // على رأس عمله يومًا واحدًا على الأقل من الشهر
    var staff = S.staffMissing ? null : staffList().filter(function (t) {
      var h = String(t.hire_date || '').slice(0, 10), e = String(t.contract_end || '').slice(0, 10);
      return (!h || h <= to) && (!e || e >= from);
    }).length;
    return {
      staff: staff, sections: schoolClasses().length, attDays: mrSchoolDays(key), meetings: a.meetings, leaves: a.leaves,
      visits: S.visitsMissing ? null : S.visits.filter(function (v) { return String(v.visit_date || '').slice(0, 7) === key; }).length,
      bus: mrBusData(key)
    };
  }

  function mrNum(v) {
    var s = latinDigits(String(v == null ? '' : v)).replace(/[,\s٬]/g, '');
    return s === '' || isNaN(Number(s)) ? null : Number(s);
  }
  // الرقم المكتوب يحل محل التلقائي، والخانة الفارغة تُبقي التلقائي
  function mrPick(over, auto) { var n = mrNum(over); return n != null ? n : auto; }
  function mrShow(v) { return v == null ? '' : typeof v === 'number' ? plainNum(v) : String(v); }
  // الإجازات: المكتوب يحل محل التلقائي، رقمًا كان أو نصًا (كالمحفوظ قبل أن تصير تلقائية)
  function mrLeavesText(typed, auto) {
    var t = String(typed == null ? '' : typed).trim();
    return t ? (mrNum(t) != null ? mrShow(mrNum(t)) : t) : mrShow(auto);
  }

  // كل ما تعرضه الورقة وملف Word، محسوبًا من التلقائي وما كُتب
  function mrModel(key, d) {
    var A = mrAuto(key), o = d.over || {}, B = A.bus, tSum = B ? B.t.sum : null;
    var fin = d.fin.map(function (f) {
      var inc = f.auto === 'transport' ? mrPick(f.inc, tSum) : mrNum(f.inc), exp = mrNum(f.exp);
      var empty = inc == null && exp == null && !String(f.inc_label || '').trim() && !String(f.exp_label || '').trim();
      var diff = inc == null && exp == null ? null : (exp || 0) - (inc || 0), label = String(f.label || '').trim();
      return empty ? null : { inc_label: f.inc_label || '', inc: inc, exp_label: f.exp_label || '', exp: exp, diff: diff,
        note: diff > 0 ? 'عجز ' + label : diff < 0 ? 'فائض ' + label : label };
    }).filter(Boolean);
    var tot = { inc: 0, exp: 0 };
    fin.forEach(function (f) { tot.inc += f.inc || 0; tot.exp += f.exp || 0; });
    tot.diff = tot.exp - tot.inc;
    var buses = B ? B.rows.map(function (b, i) {
      var note = String(d.bus_notes[b.g.id] || '').trim();
      return {
        no: busNo(b, i), route: b.g.assembly_point + (b.g.route ? ' — ' + b.g.route : ''), sup: b.g.supervisor_name || '', n: b.n,
        note: [b.n ? 'سدّد ' + b.paid + ' من ' + b.n + (b.exempt ? ' (معفى ' + b.exempt + ')' : '') : '', note].filter(Boolean).join(' — ')
      };
    }) : [];
    var cyc = tLabel(key);
    return {
      key: key, monthNo: Number(key.slice(5, 7)), monthName: MR_MONTHS[Number(key.slice(5, 7)) - 1], year: key.slice(0, 4),
      prepared: d.prepared_on || todayISO(), cycle: cyc !== monthLabel(key) ? cyc : '',
      gen: [
        ['عدد الموظفين', mrShow(mrPick(o.staff, A.staff))], ['عدد الشعب', mrShow(mrPick(o.sections, A.sections))],
        ['عدد أيام الحضور', mrShow(mrPick(o.att_days, A.attDays))], ['الإجازات الطارئة', mrLeavesText(d.leaves, A.leaves)],
        ['عدد الاجتماعات', mrShow(mrPick(o.meetings, A.meetings))], ['عدد التعميمات الإدارية', d.circulars || ''],
        ['عدد الزيارات التربوية', mrShow(mrPick(o.visits, A.visits))], ['الملاحظات', d.notes || '']
      ],
      fin: fin, tot: tot, hasBus: !!B, buses: buses, busN: buses.reduce(function (s, b) { return s + b.n; }, 0),
      coll: B ? { n: B.t.n, paid: B.t.paid, sum: B.t.sum } : null,
      needs: d.needs.filter(function (x) { return String(x.item || '').trim(); }), needsNote: String(d.needs_note || '').trim()
    };
  }
  // العجز موجبًا والفائض بقيمته (البيان يقول أيهما)
  function mrDiffText(v) { return v == null ? '' : plainNum(Math.abs(v)); }
  function mrTotNote(v) { return v > 0 ? 'مجموع العجز' : v < 0 ? 'مجموع الفائض' : 'لا عجز'; }

  /* ----- الشاشة ----- */
  function renderMonthly() {
    var u = mrUi(), key = u.month, edit = isAdmin();
    if (u.missing) {
      app.innerHTML = '<div class="card empty">التقرير الشهري يحتاج جدولًا جديدًا.<br>' + (edit ? 'شغّل الملف <code dir="ltr">supabase/monthly_reports.sql</code> في محرر SQL، ثم حدّث الصفحة.' : 'يشغّل المدير العام الملف <code dir="ltr">supabase/monthly_reports.sql</code>.') + '</div>';
      return;
    }
    if (u.failed[key]) { app.innerHTML = '<div class="card empty">تعذّر تحميل التقرير الشهري.<br><button type="button" class="btn" data-mrretry data-ro-ok>إعادة المحاولة</button></div>'; return; }
    if (!S.transportMissing && !S.tPay[key]) { app.innerHTML = '<div class="card empty">جارٍ التحميل…</div>'; loadPayments(key); return; }
    if (!u.auto[key]) { app.innerHTML = '<div class="card empty">جارٍ التحميل…</div>'; mrLoad(key); return; }
    if (!u.draft) u.draft = mrNorm(u.data[key] && u.data[key].data);
    var d = u.draft, A = mrAuto(key), M = mrModel(key, d), dis = edit ? '' : ' disabled', saved = u.data[key];
    var inp = function (path, val, attrs) { return '<input type="text" data-mr="' + path + '" value="' + esc(val == null ? '' : val) + '"' + (attrs || '') + dis + '>'; };
    var autoInp = function (path, auto) {
      return inp(path, d.over[path.slice(5)], ' inputmode="numeric" placeholder="' + esc(mrShow(auto)) + '" style="text-align:center"') +
        '<div class="hint" style="margin:2px 0 0;text-align:center">تلقائي: ' + (auto == null ? '—' : esc(mrShow(auto))) + '</div>';
    };
    var B = A.bus;

    var head = '<div class="page-head"><div><h1>التقرير الشهري</h1><p>التقرير الشهري الشامل: ما في النظام يُحسب تلقائيًا، وما ليس فيه يُكتب هنا ويُحفظ لكل شهر، ثم يُطبع أو يُنزَّل ملف Word.</p></div></div>' +
      '<div class="card"><div class="toolbar" style="align-items:flex-end;margin:0">' +
        '<div style="width:11em"><label class="field" for="mr-month">الشهر</label><input type="month" id="mr-month" value="' + key + '" data-ro-ok></div>' +
        '<div style="width:11em"><label class="field" for="mr-prep">تاريخ الإعداد</label><input type="date" id="mr-prep" data-mr="prepared_on" value="' + esc(d.prepared_on) + '"' + dis + '></div>' +
        '<div style="flex:1;min-width:180px" class="hint" id="mr-state">' + mrStateText() + '</div>' +
        (edit ? '<button type="button" class="btn primary" data-mrsave' + (u.saving ? ' disabled' : '') + '>حفظ</button>' : '') +
        '<button type="button" class="btn" data-mrprint data-ro-ok>طباعة / PDF</button>' +
        '<button type="button" class="btn" data-mrword data-ro-ok>تنزيل Word</button></div></div>';

    var gen = '<div class="card"><h2>البيانات العامة والإدارية والإشراف التربوي</h2><div class="table-wrap"><table class="grid"><thead><tr>' +
      M.gen.map(function (g) { return '<th>' + g[0] + '</th>'; }).join('') + '</tr></thead><tbody><tr>' +
      '<td>' + autoInp('over.staff', A.staff) + '</td><td>' + autoInp('over.sections', A.sections) + '</td><td>' + autoInp('over.att_days', A.attDays) + '</td>' +
      '<td>' + inp('leaves', d.leaves, ' inputmode="numeric" placeholder="' + esc(mrShow(A.leaves)) + '" style="text-align:center"') +
        '<div class="hint" style="margin:2px 0 0;text-align:center">تلقائي: ' + (A.leaves == null ? '—' : esc(mrShow(A.leaves))) + '</div></td><td>' + autoInp('over.meetings', A.meetings) + '</td>' +
      '<td>' + inp('circulars', d.circulars, ' style="text-align:center"') + '</td><td>' + autoInp('over.visits', A.visits) + '</td>' +
      '<td style="min-width:12em">' + inp('notes', d.notes) + '</td></tr></tbody></table></div>' +
      '<p class="hint">التلقائي: العاملون على رأس عملهم خلال الشهر (بيانات العاملين)، والشعب من إعداد الفصول، وأيام الحضور = أيام الدراسة في الشهر بلا الجمعة والسبت والعطل، ' +
        'والإجازات = مجموع أيام «إجازة» لكل الموظفين في الشهر من «دوام الموظفين» (بلا الجمعة والسبت والعطل)، ' +
        'والاجتماعات = محاضر الاجتماعات المؤرخة في الشهر في الأرشيف، والزيارات = الزيارات الإشرافية المؤرخة في الشهر. اترك الخانة فارغة لتبقى القيمة التلقائية، أو اكتب رقمًا ليحل محلها.</p></div>';

    var fin = '<div class="card"><h2>التقرير المالي (الإيرادات والمصروفات)</h2><div class="table-wrap"><table class="grid"><thead><tr>' +
      '<th style="width:8em">البند</th><th>الإيرادات (بيان)</th><th style="width:8em">المبلغ</th><th>المصروفات (بيان)</th><th style="width:8em">المبلغ</th><th style="width:8em">العجز / الفائض</th><th></th></tr></thead><tbody>' +
      d.fin.map(function (f, i) {
        var tr = f.auto === 'transport';
        return '<tr><td>' + inp('fin.' + i + '.label', f.label) + '</td><td>' + inp('fin.' + i + '.inc_label', f.inc_label) + '</td>' +
          '<td>' + inp('fin.' + i + '.inc', f.inc, ' inputmode="decimal"' + (tr ? ' placeholder="' + esc(B ? plainNum(B.t.sum) : '') + '"' : '')) +
            (tr ? '<div class="hint" style="margin:2px 0 0">تلقائي: ' + (B ? plainNum(B.t.sum) : '—') + '</div>' : '') + '</td>' +
          '<td>' + inp('fin.' + i + '.exp_label', f.exp_label) + '</td><td>' + inp('fin.' + i + '.exp', f.exp, ' inputmode="decimal"') + '</td>' +
          '<td id="mr-diff-' + i + '" style="white-space:nowrap"></td>' +
          '<td>' + (edit && !tr ? '<button type="button" class="btn danger" data-mrdel="fin.' + i + '" title="حذف السطر">×</button>' : '') + '</td></tr>';
      }).join('') +
      '<tr style="font-weight:700"><td></td><td>مجموع الإيرادات</td><td id="mr-tot-inc"></td><td>مجموع المصروفات</td><td id="mr-tot-exp"></td><td id="mr-tot-diff" style="white-space:nowrap"></td><td></td></tr>' +
      '</tbody></table></div>' + (edit ? '<div class="toolbar" style="margin-top:8px"><button type="button" class="btn" data-mradd="fin">+ إضافة بند</button></div>' : '') +
      '<p class="hint">«رسوم المواصلات المحصّلة» تلقائية من دفعات دورة الشهر؛ اكتب مبلغًا ليحل محلها. العجز = المصروفات − الإيرادات لكل بند.</p></div>';

    var bus = '<div class="card"><h2>كشف حركة الحافلات والمشرفين' + (M.cycle ? ' — دورة ' + esc(M.cycle) : '') + '</h2>' +
      (!B ? '<div class="empty">لا بيانات مواصلات.</div>' : '<div class="table-wrap"><table class="grid"><thead><tr><th>رقم</th><th>خط السير / المنطقة</th><th>المشرف / المشرفة</th><th>عدد الطلاب</th><th>السداد</th><th>ملاحظة تُضاف</th></tr></thead><tbody>' +
        B.rows.map(function (b, i) {
          return '<tr><td>' + esc(busNo(b, i)) + '</td><td><b>' + esc(b.g.assembly_point) + '</b>' + (b.g.route ? '<div class="hint" style="margin:0">' + esc(b.g.route) + '</div>' : '') + '</td>' +
            '<td>' + esc(b.g.supervisor_name || '—') + '</td><td>' + b.n + '</td><td>' + (b.n ? 'سدّد ' + b.paid + ' من ' + b.n + (b.exempt ? ' (معفى ' + b.exempt + ')' : '') : '') + '</td>' +
            '<td>' + inp('bus_notes.' + b.g.id, d.bus_notes[b.g.id], ' placeholder="مثل: باص جديد"') + '</td></tr>';
        }).join('') + '<tr style="font-weight:700"><td colspan="3">الإجمالي</td><td>' + M.busN + '</td><td colspan="2"></td></tr></tbody></table></div>' +
        '<p class="hint">من تقرير الباصات لدورة الشهر؛ خط السير والمشرف من «تعديل» كل باص في صفحة الباصات.</p>') + '</div>';

    var coll = '<div class="card"><h2>كشف تحصيل رسوم المواصلات</h2>' + (M.coll
      ? '<div class="table-wrap"><table class="grid" style="max-width:36em"><thead><tr><th>عدد المنتسبين</th><th>عدد المسدِّدين</th><th>المبلغ المحصَّل</th></tr></thead><tbody><tr><td>' + M.coll.n + '</td><td>' + M.coll.paid + '</td><td>' + plainNum(M.coll.sum) + '</td></tr></tbody></table></div>'
      : '<div class="empty">لا بيانات مواصلات.</div>') + '</div>';

    var needs = '<div class="card"><h2>احتياجات المدرسة التطويرية والمقترحات</h2>' +
      '<datalist id="mr-units">' + OR_UNITS.map(function (x) { return '<option value="' + esc(x) + '">'; }).join('') + '</datalist>' +
      '<div class="table-wrap"><table class="grid"><thead><tr><th style="width:3em">م</th><th>الصنف</th><th style="width:9em">الوحدة</th><th style="width:9em">الكمية</th><th>ملاحظات</th><th></th></tr></thead><tbody>' +
      d.needs.map(function (x, i) {
        return '<tr><td>' + (i + 1) + '</td><td>' + inp('needs.' + i + '.item', x.item) + '</td><td>' + inp('needs.' + i + '.unit', x.unit, ' list="mr-units"') + '</td>' +
          '<td>' + inp('needs.' + i + '.qty', x.qty, ' placeholder="10 أو 300 جنيه"') + '</td><td>' + inp('needs.' + i + '.notes', x.notes) + '</td>' +
          '<td>' + (edit ? '<button type="button" class="btn danger" data-mrdel="needs.' + i + '" title="حذف السطر">×</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table></div>' +
      (edit ? '<div class="toolbar" style="margin-top:8px"><button type="button" class="btn" data-mradd="needs">+ إضافة صنف</button></div>' : '') +
      '<label class="field" for="mr-nnote">ملاحظة أسفل الجدول</label><input type="text" id="mr-nnote" data-mr="needs_note" value="' + esc(d.needs_note) + '"' + dis + '></div>';

    app.innerHTML = head + gen + fin + bus + coll + needs + (saved ? '' : '<p class="hint">لم يُحفظ تقرير هذا الشهر بعد.</p>');
    mrRefreshCalc();
  }
  function mrStateText() {
    var u = mrUi(), s = u.data[u.month];
    if (u.dirty) return '<b style="color:var(--danger,#B4493F)">تغييرات غير محفوظة</b>';
    return s ? 'آخر حفظ: ' + esc(dmy(String(s.updated_at).slice(0, 10))) + (s.updated_by ? ' — ' + esc(s.updated_by) : '') : 'لم يُحفظ بعد';
  }
  // الخانات المحسوبة تتحدث أثناء الكتابة دون إعادة رسم الشاشة (فلا يضيع موضع الكتابة)
  function mrRefreshCalc() {
    var u = mrUi(), M = mrModel(u.month, u.draft), set = function (id, v) { var el = document.getElementById(id); if (el) el.textContent = v; };
    u.draft.fin.forEach(function (f, k) {
      var inc = f.auto === 'transport' ? mrPick(f.inc, M.coll ? M.coll.sum : null) : mrNum(f.inc), exp = mrNum(f.exp);
      var diff = inc == null && exp == null ? null : (exp || 0) - (inc || 0);
      set('mr-diff-' + k, diff == null ? '' : (diff > 0 ? 'عجز ' : diff < 0 ? 'فائض ' : '') + plainNum(Math.abs(diff)));
    });
    set('mr-tot-inc', plainNum(M.tot.inc));
    set('mr-tot-exp', plainNum(M.tot.exp));
    set('mr-tot-diff', (M.tot.diff > 0 ? 'عجز ' : M.tot.diff < 0 ? 'فائض ' : '') + plainNum(Math.abs(M.tot.diff)));
    var st = document.getElementById('mr-state');
    if (st) st.innerHTML = mrStateText();
  }
  function mrSet(path, val) {
    var p = path.split('.'), o = mrUi().draft;
    for (var i = 0; i < p.length - 1; i++) {
      var k = /^\d+$/.test(p[i]) ? Number(p[i]) : p[i];
      if (o[k] == null || typeof o[k] !== 'object') o[k] = {};
      o = o[k];
    }
    o[p[p.length - 1]] = val;
  }
  // ما يُحفظ: بلا أسطر فارغة ولا مسافات زائدة
  function mrClean(d) {
    var c = JSON.parse(JSON.stringify(d)), t = function (v) { return String(v == null ? '' : v).trim(); };
    ['leaves', 'circulars', 'notes', 'needs_note'].forEach(function (k) { c[k] = t(c[k]); });
    Object.keys(c.over).forEach(function (k) { c.over[k] = t(c.over[k]); if (!c.over[k]) delete c.over[k]; });
    Object.keys(c.bus_notes).forEach(function (k) { c.bus_notes[k] = t(c.bus_notes[k]); if (!c.bus_notes[k]) delete c.bus_notes[k]; });
    c.fin = c.fin.map(function (f) { ['label', 'inc_label', 'inc', 'exp_label', 'exp'].forEach(function (k) { f[k] = t(f[k]); }); return f; })
      .filter(function (f) { return f.auto || f.label || f.inc_label || f.inc || f.exp_label || f.exp; });
    c.needs = c.needs.map(function (x) { return { item: t(x.item), unit: t(x.unit), qty: t(x.qty), notes: t(x.notes) }; }).filter(function (x) { return x.item; });
    return c;
  }
  async function mrSave() {
    var u = mrUi(), key = u.month;
    u.saving = true;
    render();
    var r = await sb.from('monthly_reports').upsert({ month: key, data: mrClean(u.draft), updated_by: (S.profile && S.profile.full_name) || displayName(S.email), updated_at: new Date().toISOString() }).select().single();
    u.saving = false;
    if (r.error) { render(); return fail(r.error); }
    u.data[key] = r.data;
    if (u.month === key) { u.draft = mrNorm(r.data.data); u.dirty = false; }
    toast('حُفظ التقرير الشهري');
    render();
  }

  document.addEventListener('input', function (e) {
    if (location.hash !== '#/monthly') return;
    var el = e.target.closest('[data-mr]');
    if (!el || !mrUi().draft) return;
    mrSet(el.getAttribute('data-mr'), el.value);
    mrUi().dirty = true;
    mrRefreshCalc();
  });
  document.addEventListener('change', function (e) {
    if (location.hash !== '#/monthly' || e.target.id !== 'mr-month') return;
    var u = mrUi(), v = e.target.value;
    if (!/^\d{4}-\d{2}$/.test(v) || v === u.month) return;
    if (u.dirty && !confirm('في تقرير ' + monthLabel(u.month) + ' تغييرات غير محفوظة. الانتقال إلى شهر آخر يتجاهلها. متابعة؟')) { e.target.value = u.month; return; }
    u.month = v; u.draft = null; u.dirty = false;
    render();
  });
  document.addEventListener('click', function (e) {
    if (location.hash !== '#/monthly') return;
    var u = mrUi(), el;
    if (e.target.closest('[data-mrretry]')) { u.failed[u.month] = false; return render(); }
    if (e.target.closest('[data-mrsave]')) return mrSave();
    if (e.target.closest('[data-mrprint]')) { pendingMr = mrModel(u.month, u.draft); return printNow(); }
    if (e.target.closest('[data-mrword]')) return mrWord(mrModel(u.month, u.draft));
    if ((el = e.target.closest('[data-mradd]'))) {
      if (el.getAttribute('data-mradd') === 'fin') u.draft.fin.push({ label: '', inc_label: '', inc: '', exp_label: '', exp: '' });
      else u.draft.needs.push({ item: '', unit: 'عدد', qty: '', notes: '' });
      u.dirty = true;
      return render();
    }
    if ((el = e.target.closest('[data-mrdel]'))) {
      var p = el.getAttribute('data-mrdel').split('.');
      u.draft[p[0]].splice(Number(p[1]), 1);
      if (p[0] === 'needs' && !u.draft.needs.length) u.draft.needs.push({ item: '', unit: 'عدد', qty: '', notes: '' });
      u.dirty = true;
      return render();
    }
  });

  /* ----- الورقة المطبوعة (A4 أفقي) -----
     الأقسام جداول متتالية داخل جدول خارجي يكرر صف الهامش العلوي والسفلي في كل صفحة (كالكشوف الطويلة) */
  function buildMonthlySheet(M) {
    printLandscape = true;
    sheet.className = 'ps mr-sheet';
    sheet.removeAttribute('data-fit');
    sheet.style.width = '267mm';
    sheet.style.paddingTop = '0';
    sheet.style.paddingBottom = '0';
    var c = function (v, b) { return '<td class="c">' + (b ? '<b>' + esc(v) + '</b>' : esc(v)) + '</td>'; };
    // عنوان القسم صف في رأس جدوله: لا يبقى وحده آخر الصفحة، ويتكرر مع رؤوس الأعمدة إن امتد الجدول إلى صفحة تالية
    var tbl = function (title, heads, body, widths) {
      return '<table class="rz" style="margin-bottom:.5em">' + (widths ? '<colgroup>' + widths.map(function (w) { return '<col style="width:' + w + '">'; }).join('') + '</colgroup>' : '') +
        '<thead><tr><td colspan="' + heads.length + '" style="border:0;padding:0;background:none"><div class="rsec">' + title + '</div></td></tr>' +
        '<tr>' + heads.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' + body + '</tbody></table>';
    };
    var head = reportHead('التقرير الشهري الشامل', [['الشهر', M.monthNo + ' — ' + M.monthName], ['السنة', M.year], ['تاريخ الإعداد', dmy(M.prepared)]], { noIssueDate: true });
    var body =
      tbl('البيانات العامة والإدارية والإشراف التربوي', M.gen.map(function (g) { return g[0]; }),
        '<tr>' + M.gen.map(function (g, i) { return i === 7 ? '<td>' + esc(g[1]) + '</td>' : c(g[1], true); }).join('') + '</tr>', ['10%', '9%', '10%', '10%', '10%', '11%', '11%', '29%']) +
      tbl('التقرير المالي (الإيرادات والمصروفات)', ['الإيرادات (بيان)', 'المبلغ', 'المصروفات (بيان)', 'المبلغ', 'العجز / الفائض', 'البيان'],
        M.fin.map(function (f) { return '<tr><td>' + esc(f.inc_label) + '</td>' + c(mrShow(f.inc)) + '<td>' + esc(f.exp_label) + '</td>' + c(mrShow(f.exp)) + c(mrDiffText(f.diff), true) + '<td>' + esc(f.note) + '</td></tr>'; }).join('') +
        '<tr class="total"><td>مجموع الإيرادات</td>' + c(plainNum(M.tot.inc)) + '<td>مجموع المصروفات</td>' + c(plainNum(M.tot.exp)) + c(mrDiffText(M.tot.diff)) + '<td>' + mrTotNote(M.tot.diff) + '</td></tr>',
        ['22%', '12%', '22%', '12%', '12%', '20%']) +
      (M.hasBus ? tbl('كشف حركة الحافلات والمشرفين (المواصلات)' + (M.cycle ? ' — دورة ' + esc(M.cycle) : ''), ['رقم', 'خط السير / المنطقة', 'اسم المشرف / المشرفة', 'عدد الطلاب المنتسبين', 'ملاحظات'],
        M.buses.map(function (b) { return '<tr>' + c(b.no, true) + '<td>' + esc(b.route) + '</td><td>' + esc(b.sup) + '</td>' + c(b.n) + '<td>' + esc(b.note) + '</td></tr>'; }).join('') +
        '<tr class="total"><td colspan="3">الإجمالي</td>' + c(M.busN) + '<td></td></tr>', ['6%', '36%', '24%', '12%', '22%']) +
      tbl('كشف تحصيل رسوم المواصلات', ['عدد المنتسبين', 'عدد المسدِّدين', 'المبلغ المحصَّل'],
        '<tr>' + c(M.coll.n, true) + c(M.coll.paid, true) + c(plainNum(M.coll.sum), true) + '</tr>') : '') +
      (M.needs.length ? tbl('احتياجات المدرسة التطويرية والمقترحات', ['م', 'الصنف', 'الوحدة', 'الكمية', 'ملاحظات'],
        M.needs.map(function (x, i) { return '<tr>' + c(i + 1) + '<td>' + esc(x.item) + '</td>' + c(x.unit || '-') + c(x.qty) + '<td>' + esc(x.notes) + '</td></tr>'; }).join(''),
        ['6%', '38%', '14%', '12%', '30%']) : '') +
      (M.needsNote ? '<p style="margin:.2em 0 0;font-size:.92em">' + esc(M.needsNote) + '</p>' : '');
    var cell = 'border:0;padding:0';
    sheet.innerHTML = '<table style="font-size:1em;' + cell + '"><thead><tr><td class="pg-space" style="' + cell + '"></td></tr></thead>' +
      '<tbody><tr style="break-inside:auto"><td style="' + cell + '">' + head + body + '</td></tr></tbody>' +
      '<tfoot><tr><td class="pg-space" style="' + cell + '"></td></tr></tfoot></table>';
  }

  /* ----- ملف Word (.docx) -----
     يُبنى بالـXML مباشرة ويُضغط بمكتبة fflate (كتصدير كشوف التسجيل): A4 أفقي من اليمين لليسار، بالشعار وعنوان التقرير،
     وأقسام الورقة نفسها جداولَ بعنوان كحلي ورأس أعمدة فاتح يتكرر في كل صفحة، والعنوان في تذييل كل صفحة */
  var MR_W = 15398; // عرض المحتوى (twips): 16838 ناقص هامشين 720
  var MR_NAVY = '13306B', MR_SOFT = 'E8EBF5';
  function mrRun(text, o) {
    o = o || {};
    var sz = o.sz || 22, rpr = '<w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/>' + (o.b ? '<w:b/><w:bCs/>' : '') +
      (o.color ? '<w:color w:val="' + o.color + '"/>' : '') + '<w:sz w:val="' + sz + '"/><w:szCs w:val="' + sz + '"/><w:rtl/></w:rPr>';
    return String(text == null ? '' : text).split('\n').map(function (line, i) {
      return '<w:r>' + rpr + (i ? '<w:br/>' : '') + '<w:t xml:space="preserve">' + xmlEsc(line) + '</w:t></w:r>';
    }).join('');
  }
  function mrPara(inner, o) {
    o = o || {};
    return '<w:p><w:pPr>' + (o.keep ? '<w:keepNext/>' : '') + '<w:bidi/><w:spacing w:before="' + (o.before || 0) + '" w:after="' + (o.after || 0) + '"/>' + (o.jc && o.jc !== 'start' ? '<w:jc w:val="' + o.jc + '"/>' : '') + '</w:pPr>' + inner + '</w:p>';
  }
  // جدول: widths أعمدة بالـtwips (الأول يمينًا)، rows: صفوف من خلايا { t، span، fill، b، color، sz، jc، raw }؛ head: صفوف الرأس المتكررة
  function mrTbl(widths, rows, head, noBorder) {
    var bd = function (s) { return '<w:' + s + ' w:val="' + (noBorder ? 'nil' : 'single') + '" w:sz="4" w:space="0" w:color="8A94A6"/>'; };
    var sum = function (a) { return a.reduce(function (x, y) { return x + y; }, 0); };
    return '<w:tbl><w:tblPr><w:bidiVisual/><w:tblW w:w="' + sum(widths) + '" w:type="dxa"/><w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(bd).join('') + '</w:tblBorders>' +
      '<w:tblLayout w:type="fixed"/><w:tblCellMar><w:top w:w="50" w:type="dxa"/><w:left w:w="90" w:type="dxa"/><w:bottom w:w="50" w:type="dxa"/><w:right w:w="90" w:type="dxa"/></w:tblCellMar></w:tblPr>' +
      '<w:tblGrid>' + widths.map(function (w) { return '<w:gridCol w:w="' + w + '"/>'; }).join('') + '</w:tblGrid>' +
      rows.map(function (r, i) {
        var x = 0;
        return '<w:tr><w:trPr><w:cantSplit/>' + (i < (head || 0) ? '<w:tblHeader/>' : '') + '</w:trPr>' + r.map(function (cl) {
          var span = cl.span || 1, w = sum(widths.slice(x, x + span));
          x += span;
          return '<w:tc><w:tcPr><w:tcW w:w="' + w + '" w:type="dxa"/>' + (span > 1 ? '<w:gridSpan w:val="' + span + '"/>' : '') +
            (cl.fill ? '<w:shd w:val="clear" w:color="auto" w:fill="' + cl.fill + '"/>' : '') + '<w:vAlign w:val="center"/></w:tcPr>' +
            (cl.raw || mrPara(mrRun(cl.t, cl), { jc: cl.jc || 'center', keep: i < (head || 0) })) + '</w:tc>';
        }).join('') + '</w:tr>';
      }).join('') + '</w:tbl>';
  }
  // قسم: صف العنوان، ثم صف رؤوس الأعمدة، ثم البيانات (ونسب العرض تتحول إلى twips)
  function mrDocSec(title, pcts, heads, rows) {
    var widths = pcts.map(function (p) { return Math.round(MR_W * p / 100); });
    widths[widths.length - 1] += MR_W - widths.reduce(function (a, b) { return a + b; }, 0);
    return mrTbl(widths, [[{ t: title, span: pcts.length, fill: MR_NAVY, color: 'FFFFFF', b: true, sz: 24 }],
      heads.map(function (h) { return { t: h, fill: MR_SOFT, b: true, sz: 20 }; })].concat(rows), 2) + mrPara('', { after: 160 });
  }
  function mrImg(rid, cx, cy) {
    return '<w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:docPr id="1" name="logo"/>' +
      '<a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture">' +
      '<pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:nvPicPr><pic:cNvPr id="0" name="logo.png"/><pic:cNvPicPr/></pic:nvPicPr>' +
      '<pic:blipFill><a:blip r:embed="' + rid + '"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill>' +
      '<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="' + cx + '" cy="' + cy + '"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
  }
  // ملفات الـdocx: { المسار: نص XML أو Uint8Array }. logo: بايتات PNG أو null
  function mrDocxParts(M, logo) {
    var L = function (t, b) { return { t: t, jc: 'start', b: b }; }, N = function (t, b) { return { t: t, b: b }; };
    var tot = function (t, o) { return Object.assign({ t: t, fill: MR_SOFT, b: true }, o || {}); };
    var img = '';
    if (logo && logo.length > 24) {
      var dv = new DataView(logo.buffer, logo.byteOffset), w = dv.getUint32(16), h = dv.getUint32(20), cy = 640080; // ارتفاع 0.7 بوصة
      img = mrImg('rIdLogo', Math.round(cy * (w / h || 1)), cy);
    }
    var head = mrTbl([1600, MR_W - 3200, 1600], [[{ raw: mrPara(img, { jc: 'center' }) },
      { t: schoolName() + '\nالتقرير الشهري الشامل', b: true, sz: 30, color: MR_NAVY }, { t: '' }]], 0, true) +
      mrTbl([5133, 5133, MR_W - 10266], [[{ t: 'الشهر: [ ' + M.monthNo + ' ] — ' + M.monthName, b: true, fill: MR_SOFT }, { t: 'السنة: [ ' + M.year + ' ]', b: true, fill: MR_SOFT },
        { t: 'تاريخ الإعداد: [ ' + dmy(M.prepared).replace(/\//g, ' / ') + ' ]', b: true, fill: MR_SOFT }]]) + mrPara('', { after: 160 });
    var body = head +
      mrDocSec('البيانات العامة والإدارية والإشراف التربوي', [10, 9, 10, 10, 10, 11, 11, 29], M.gen.map(function (g) { return g[0]; }),
        [M.gen.map(function (g, i) { return i === 7 ? L(g[1]) : N(g[1], true); })]) +
      mrDocSec('التقرير المالي (الإيرادات والمصروفات)', [22, 12, 22, 12, 12, 20], ['الإيرادات (بيان)', 'المبلغ', 'المصروفات (بيان)', 'المبلغ', 'العجز / الفائض', 'البيان'],
        M.fin.map(function (f) { return [L(f.inc_label), N(mrShow(f.inc)), L(f.exp_label), N(mrShow(f.exp)), N(mrDiffText(f.diff), true), L(f.note)]; })
          .concat([[tot('مجموع الإيرادات', { jc: 'start' }), tot(plainNum(M.tot.inc)), tot('مجموع المصروفات', { jc: 'start' }), tot(plainNum(M.tot.exp)), tot(mrDiffText(M.tot.diff)), tot(mrTotNote(M.tot.diff), { jc: 'start' })]])) +
      (M.hasBus ? mrDocSec('كشف حركة الحافلات والمشرفين (المواصلات)' + (M.cycle ? ' — دورة ' + M.cycle : ''), [6, 36, 24, 12, 22], ['رقم', 'خط السير / المنطقة', 'اسم المشرف / المشرفة', 'عدد الطلاب المنتسبين', 'ملاحظات'],
        M.buses.map(function (b) { return [N(b.no, true), L(b.route), L(b.sup), N(b.n), L(b.note)]; })
          .concat([[tot('الإجمالي', { span: 3 }), tot(M.busN), tot('')]])) +
      mrDocSec('كشف تحصيل رسوم المواصلات', [33, 33, 34], ['عدد المنتسبين', 'عدد المسدِّدين', 'المبلغ المحصَّل'],
        [[N(M.coll.n, true), N(M.coll.paid, true), N(plainNum(M.coll.sum), true)]]) : '') +
      (M.needs.length ? mrDocSec('احتياجات المدرسة التطويرية والمقترحات', [6, 38, 14, 12, 30], ['م', 'الصنف', 'الوحدة', 'الكمية', 'ملاحظات'],
        M.needs.map(function (x, i) { return [N(i + 1), L(x.item), N(x.unit || '-'), N(x.qty), L(x.notes)]; })) : '') +
      (M.needsNote ? mrPara(mrRun(M.needsNote, { sz: 20 }), { jc: 'start' }) : '');
    var st = S.settings || {}, NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
    var foot = mrPara(mrRun(schoolName() + ' — ' + (st.school_address || REPORT.address) + ' — ' + (st.school_phone || REPORT.phone), { sz: 18, color: '555555' }), { jc: 'center' });
    var parts = {
      '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Default Extension="png" ContentType="image/png"/>' +
        '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>' +
        '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>' +
        '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>',
      '_rels/.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>',
      'word/_rels/document.xml.rels': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
        '<Relationship Id="rIdFoot" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>' +
        (img ? '<Relationship Id="rIdLogo" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/logo.png"/>' : '') + '</Relationships>',
      'word/styles.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles ' + NS + '><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial" w:eastAsia="Arial"/>' +
        '<w:sz w:val="22"/><w:szCs w:val="22"/><w:lang w:val="en-US" w:bidi="ar-EG"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:bidi/><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>' +
        '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:pPr><w:bidi/></w:pPr><w:rPr><w:rtl/></w:rPr></w:style>' +
        '<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style></w:styles>',
      'word/footer1.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr ' + NS + '>' + foot + '</w:ftr>',
      'word/document.xml': '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document ' + NS +
        ' xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>' +
        body + '<w:sectPr><w:footerReference w:type="default" r:id="rIdFoot"/><w:pgSz w:w="16838" w:h="11906" w:orient="landscape"/>' +
        '<w:pgMar w:top="720" w:right="720" w:bottom="720" w:left="720" w:header="360" w:footer="360" w:gutter="0"/><w:bidi/></w:sectPr></w:body></w:document>'
    };
    if (img) parts['word/media/logo.png'] = logo;
    return parts;
  }
  async function mrWord(M) {
    try {
      await loadFflate();
      var logo = null;
      try { var lr = await fetch(REPORT.logo); if (lr.ok) logo = new Uint8Array(await lr.arrayBuffer()); } catch (e) { logo = null; }
      var parts = mrDocxParts(M, logo), files = {};
      Object.keys(parts).forEach(function (k) { files[k] = typeof parts[k] === 'string' ? fflate.strToU8(parts[k]) : parts[k]; });
      var a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([fflate.zipSync(files)], { type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document' }));
      a.download = 'التقرير-الشهري-' + M.key + '.docx';
      document.body.appendChild(a);
      a.click();
      setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
    } catch (e) {
      toast('تعذّر إنشاء ملف Word: ' + (e.message || e), true);
    }
  }
