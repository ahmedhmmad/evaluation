'use strict';
  /* ---------- النماذج (#/forms) ----------
     سجل النماذج الصادرة وإصدارها وأثر قرارات الفصل على سجل الطالب. الأنواع وطباعتها في js/forms-data.js،
     والفحص الفعلي في القاعدة (supabase/forms.sql). البيانات في S.frm (تُمسح مع كل تحميل)، والنموذج المفتوح في ui.frm.edit. */

  var FRM_PAGE = 200;
  var FRM_EFFECT = { suspend_week: 'يُسجَّل «فصلًا مؤقتًا»', dismissal: 'يصير الطالب «مفصولًا»' };

  // من S.profile لا الحساب الأصلي: من مُنح الشاشة يعمل فيها كمدير النظام (مطابق لـforms_role في القاعدة)
  function formsRole() {
    var p = S.profile;
    if (!p) return '';
    if (p.role === 'superadmin' || p.role === 'registrar') return 'edit';
    return p.role === 'manager' && !p.read_only && p.role_title !== 'general_supervisor' ? 'view' : '';
  }

  function frmState() {
    if (!ui.frm || ui.frm.uid !== S.uid) ui.frm = { uid: S.uid, tab: 'no_transfer', f: {}, edit: null, shown: FRM_PAGE };
    return ui.frm;
  }
  function frmFilters() {
    var st = frmState();
    return st.f[st.tab] = st.f[st.tab] || { from: '', to: '', status: '', cls: '', name: '' };
  }

  async function frmLoad() {
    var box = S.frm = { uid: S.uid, loading: true };
    var rows = await fetchAll(function () { return sb.from('form_records').select('*').order('issued_on', { ascending: false }).order('created_at', { ascending: false }).order('id'); });
    if (S.frm !== box) return;
    box.loading = false;
    box.failed = !rows;
    box.rows = rows || [];
    if (location.hash === '#/forms') render();
  }
  function frmReload() { S.frm = null; render(); }

  function frmBtn(act, label, cls) { return '<button type="button" class="btn' + (cls ? ' ' + cls : '') + '" data-ro-ok data-frm="' + act + '">' + label + '</button>'; }
  function frmFind(id) { return ((S.frm && S.frm.rows) || []).filter(function (r) { return r.id === id; })[0]; }

  /* ----- الشاشة ----- */
  function renderForms() {
    var st = frmState();
    var head = '<div class="page-head no-print"><div><h1>النماذج</h1><p>إقرارات أولياء الأمور وتعهداتهم وقرارات الفصل</p></div></div>';
    if (!S.frm || S.frm.uid !== S.uid) frmLoad();
    if (!S.frm || S.frm.loading) { app.innerHTML = head + '<div class="card empty">جارٍ التحميل…</div>'; return; }
    if (S.frm.failed) {
      app.innerHTML = head + '<div class="card empty">تعذّر تحميل السجل. إن كان القسم جديدًا فشغّل <code dir="ltr">supabase/forms.sql</code> في محرر SQL في Supabase، ثم ' + frmBtn('reload', 'أعد المحاولة') + '</div>';
      return;
    }
    var tabs = '<div class="tabbar no-print"><nav class="tabs" aria-label="أنواع النماذج">' + Object.keys(FRM.KINDS).map(function (k) {
      return '<button type="button" data-ro-ok' + (st.tab === k ? ' class="on" aria-current="true"' : '') + ' data-frm="tab" data-tab="' + k + '">' + FRM.KINDS[k].tab + '</button>';
    }).join('') + '</nav></div>';
    app.innerHTML = head + tabs + (st.edit ? frmFormHtml() : frmListHtml());
  }

  function frmRows() {
    var st = frmState(), f = frmFilters(), words = norm(f.name).split(' ').filter(Boolean);
    return S.frm.rows.filter(function (r) {
      var nm = norm(r.student_name);
      return r.kind === st.tab && (!f.from || r.issued_on >= f.from) && (!f.to || r.issued_on <= f.to) && (!f.status || r.status === f.status) &&
        (!f.cls || r.class_name === f.cls) && words.every(function (w) { return nm.indexOf(w) > -1; });
    });
  }

  function frmHead(kind) {
    var k = FRM.KINDS[kind];
    return ['اسم الطالب', 'الصف', k.dateLabel].concat(k.cols.map(function (c) { return c[0]; }), k.statusLabel, k.statusDateLabel ? [k.statusDateLabel] : [], 'ملاحظات');
  }
  function frmCells(r) {
    var k = FRM.KINDS[r.kind], d = r.data || {};
    return [r.student_name, r.class_name, dmy(r.issued_on)].concat(k.cols.map(function (c) { return (c[2] ? dmy(d[c[1]]) : d[c[1]]) || ''; }),
      r.status, k.statusDateLabel ? [dmy(r.status_date)] : [], r.notes || '');
  }

  // أثر القرار على سجل الطالب
  function frmEffect(r) {
    if (!FRM_EFFECT[r.kind]) return '';
    if (r.effect_at) return ' <span class="badge published">نُفّذ</span>';
    if (r.voided_at) return ' <span class="badge">لم يُنفَّذ: تغيّرت حالة الطالب بعده</span>';
    return r.student_id ? ' <span class="badge unpaid">الأثر لم يُنفَّذ</span>' : '';
  }
  function frmDue(r) { return r.kind !== 'dismissal' || ((r.data || {}).from_day || '') <= todayISO(); }
  function frmCanApply(r) { return formsRole() === 'edit' && !!FRM_EFFECT[r.kind] && !!r.student_id && !r.effect_at && !r.voided_at && frmDue(r); }

  function frmOpts(list, cur, all) {
    return '<option value="">' + all + '</option>' + list.map(function (x) { return '<option' + (x === cur ? ' selected' : '') + '>' + esc(x) + '</option>'; }).join('');
  }

  function frmListHtml() {
    var st = frmState(), k = FRM.KINDS[st.tab], f = frmFilters();
    var classes = schoolClasses().slice();
    S.frm.rows.forEach(function (r) { if (r.class_name && classes.indexOf(r.class_name) < 0) classes.push(r.class_name); });
    var field = function (label, html) { return '<div><label class="field">' + label + '</label>' + html + '</div>'; };
    return '<div class="card"><div class="psy-filters">' +
      field('من', '<input type="date" data-ro-ok data-frmf="from" value="' + esc(f.from) + '">') +
      field('إلى', '<input type="date" data-ro-ok data-frmf="to" value="' + esc(f.to) + '">') +
      field('الحالة', '<select data-ro-ok data-frmf="status">' + frmOpts(k.statuses, f.status, 'الكل') + '</select>') +
      field('الصف', '<select data-ro-ok data-frmf="cls">' + frmOpts(classes, f.cls, 'كل الصفوف') + '</select>') +
      field('اسم الطالب', '<input type="search" data-ro-ok data-frmf="name" value="' + esc(f.name) + '" placeholder="بحث">') +
      '</div><div class="actions">' + (formsRole() === 'edit' ? frmBtn('add', '+ إصدار نموذج', 'primary') : '') + frmBtn('blank', 'نموذج فارغ') + frmBtn('print-log', 'طباعة السجل') + frmBtn('xlsx', 'Excel') + '</div></div>' +
      '<div class="card" id="frm-list">' + frmTableHtml() + '</div>';
  }

  function frmTableHtml() {
    var st = frmState(), k = FRM.KINDS[st.tab], rows = frmRows(), edit = formsRole() === 'edit';
    var all = S.frm.rows.filter(function (r) { return r.kind === st.tab; }).length;
    if (!rows.length) return '<div class="empty">' + (all ? 'لا سجلات بهذه الفلاتر.' : 'لم يصدر نموذج من هذا النوع بعد.') + '</div>';
    var at = 3 + k.cols.length; // خانة الحالة
    return '<p class="hint">عدد السجلات: ' + rows.length + (rows.length < all ? ' من ' + all : '') + '</p><div class="table-wrap"><table class="grid"><thead><tr>' +
      frmHead(st.tab).concat('سجّله', '').map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.slice(0, st.shown).map(function (r) {
        // النص الطويل يُختصر في الشاشة، وكامله في الطباعة وExcel
        var cells = frmCells(r).map(function (c) { var t = esc(c); return String(c).length > 90 ? '<div class="fm-clip">' + t + '</div>' : t; });
        cells[0] = '<b>' + cells[0] + '</b>';
        cells[at] += frmEffect(r);
        var acts = frmBtn('print', 'طباعة', 'sm') + (frmCanApply(r) ? frmBtn('apply', 'تنفيذ', 'sm primary') : '') + (edit ? frmBtn('edit', 'تعديل', 'sm') + frmBtn('delete', 'حذف', 'sm danger') : '');
        return '<tr data-id="' + esc(r.id) + '">' + cells.concat('<small>' + esc(r.created_by_name) + '</small>', '<div class="psy-acts">' + acts + '</div>').map(function (c) { return '<td>' + c + '</td>'; }).join('') + '</tr>';
      }).join('') + '</tbody></table></div>' + (rows.length > st.shown ? '<div class="actions">' + frmBtn('more', 'عرض المزيد') + '</div>' : '');
  }

  /* ----- الإصدار والتعديل ----- */
  function frmBlank(kind) {
    var v = { issued_on: todayISO(), notes: '' };
    FRM.KINDS[kind].fields.forEach(function (f) { v[f.k] = f.options ? Object.keys(f.options)[0] : ''; });
    if ('from_day' in v) v.from_day = todayISO();
    if ('to_day' in v) v.to_day = addDaysISO(v.from_day, 6);
    if ('return_date' in v) v.return_date = todayISO();
    return v;
  }
  function frmOpenForm(kind, row) {
    var values = frmBlank(kind);
    if (row) {
      var d = row.data || {};
      Object.keys(values).forEach(function (k) { values[k] = d[k] == null ? '' : d[k]; });
      values.issued_on = row.issued_on; values.notes = row.notes || ''; values.status = row.status;
      if (FRM.KINDS[kind].statusDateLabel) values.status_date = row.status_date || '';
    }
    var st = frmState();
    st.tab = kind;
    st.edit = { kind: kind, id: row ? row.id : null, updated_at: row ? row.updated_at : null, row: row || null, who: row ? row.student_name + ' — ' + row.class_name : '',
      student_id: '', values: values, orig: JSON.stringify(values), auto: { to_day: values.to_day }, query: '' };
    render();
    window.scrollTo(0, 0);
  }

  // لا يُستبدل إلا الفارغ أو ما عُبّئ آليًا، فلا يضيع ما كتبه المستخدم
  function frmSuggest(e, k, v) {
    if (!(k in e.values) || (e.values[k] && e.values[k] !== e.auto[k])) return;
    e.values[k] = e.auto[k] = v;
    var el = typeof document === 'undefined' ? null : document.getElementById('frm-v-' + k);
    if (el) el.value = v;
  }

  // الطلاب الذين يصدر لهم هذا النوع
  function frmPool(kind) { return S.students.filter(kind === 'return_pledge' ? function (s) { return !isExpelled(s); } : enrolled); }

  async function frmPick(id) {
    var e = frmState().edit, s = S.students.filter(function (x) { return x.id === id; })[0];
    if (!e || !s) return;
    e.student_id = id; e.query = '';
    frmSuggest(e, 'guardian', s.guardian_name || '');
    frmSuggest(e, 'phone', s.phone || '');
    frmSuggest(e, 'reasons', '');
    render();
    if (!('reasons' in e.values)) return;
    // أسباب قرار الفصل من سجل مخالفاته منذ أول سبتمبر
    var now = todayISO(), since = (Number(now.slice(0, 4)) - (now.slice(5, 7) < '09' ? 1 : 0)) + '-09-01';
    var r = await sb.from('discipline_records').select('day,violation').eq('student_id', id).gte('day', since).order('day');
    if (r.error || frmState().edit !== e || e.student_id !== id) return;
    var max = FRM.KINDS[e.kind].fields.filter(function (f) { return f.k === 'reasons'; })[0].max;
    frmSuggest(e, 'reasons', (r.data || []).map(function (x) { return x.violation; }).filter(Boolean).join('\n').slice(0, max));
  }

  function frmPicksHtml() {
    var e = frmState().edit, words = norm(e.query || '').split(' ').filter(Boolean);
    var chosen = e.student_id && S.students.filter(function (s) { return s.id === e.student_id; })[0];
    if (chosen) return '<p><b>' + esc(chosen.full_name) + '</b> <span class="tag">' + esc(chosen.class_name) + '</span> ' + frmBtn('unpick', 'تغيير', 'sm') + '</p>';
    if (!words.length) return '<p class="hint">اكتب اسم الطالب ثم اختره.</p>';
    var hits = frmPool(e.kind).filter(function (s) { var t = norm(s.full_name); return words.every(function (w) { return t.indexOf(w) > -1; }); }).slice(0, 12);
    return hits.length ? '<div class="psy-hits">' + hits.map(function (s) {
      return '<button type="button" class="btn sm" data-frm="pick" data-student="' + esc(s.id) + '">' + esc(s.full_name) + ' — ' + esc(s.class_name) + '</button>';
    }).join('') + '</div>' : '<p class="hint">لا طالب بهذا الاسم.</p>';
  }

  // حقول نموذج الإدخال: تاريخ الإصدار، ثم حقول النوع، ثم المتابعة (في التعديل) والملاحظات
  function frmFields(e) {
    var k = FRM.KINDS[e.kind], list = [{ k: 'issued_on', label: k.dateLabel, type: 'date', required: true }].concat(k.fields);
    if (e.id) {
      var st = {};
      k.statuses.forEach(function (x) { st[x] = x; });
      list = list.concat({ k: 'status', label: k.statusLabel, options: st }, k.statusDateLabel ? [{ k: 'status_date', label: k.statusDateLabel, type: 'date' }] : []);
    }
    return list.concat({ k: 'notes', label: 'ملاحظات', type: 'area', full: true });
  }
  function frmFieldHtml(f, v) {
    var id = 'frm-v-' + f.k, label = '<label class="field" for="' + id + '">' + f.label + (f.required ? ' <span class="req">*</span>' : '') + '</label>';
    var control = f.options ? '<select id="' + id + '" data-frmv="' + f.k + '">' + Object.keys(f.options).map(function (k) { return '<option value="' + esc(k) + '"' + (k === v ? ' selected' : '') + '>' + esc(f.options[k]) + '</option>'; }).join('') + '</select>'
      : f.type === 'area' ? '<textarea id="' + id + '" data-frmv="' + f.k + '" rows="4" maxlength="' + (f.max || 4000) + '">' + esc(v) + '</textarea>'
      : '<input id="' + id + '" data-frmv="' + f.k + '" type="' + (f.type || 'text') + '" value="' + esc(v) + '"' + (f.type ? '' : ' maxlength="200"') + '>';
    return '<div' + (f.type === 'area' || f.full ? ' class="psy-wide"' : '') + '>' + label + control + '</div>';
  }

  function frmFormHtml() {
    var e = frmState().edit, k = FRM.KINDS[e.kind];
    var note = e.row && e.row.effect_at && FRM_EFFECT[e.kind] ? '<p class="hint">نُفّذ أثره: التعديل هنا لا يغيّر سجل الطالب.</p>' : '';
    return '<form class="card" id="frm-form" novalidate><h2>' + (e.id ? 'تعديل: ' : 'إصدار: ') + k.title + '</h2>' +
      (e.who ? '<p class="hint">' + esc(e.who) + '</p>' : '') + note +
      (e.id ? '' : '<div style="margin-bottom:12px"><label class="field" for="frm-who">الطالب <span class="req">*</span></label>' +
        (e.student_id ? '' : '<input type="search" id="frm-who" autocomplete="off" value="' + esc(e.query || '') + '" placeholder="اسم الطالب">') +
        '<div id="frm-picks">' + frmPicksHtml() + '</div></div>') +
      '<div class="grid2">' + frmFields(e).map(function (f) { return frmFieldHtml(f, e.values[f.k]); }).join('') + '</div>' +
      (e.error ? '<p class="psy-err" role="alert">' + esc(e.error) + '</p>' : '') +
      '<div class="actions"><button type="submit" class="btn primary"' + (e.busy ? ' disabled' : '') + '>' + (e.busy ? 'جارٍ الحفظ…' : 'حفظ') + '</button>' + frmBtn('cancel', 'إلغاء') + '</div></form>';
  }

  async function frmSave() {
    var st = frmState(), e = st.edit;
    if (!e || e.busy) return;
    var k = FRM.KINDS[e.kind], v = {}, bad = '';
    Object.keys(e.values).forEach(function (key) { v[key] = typeof e.values[key] === 'string' ? e.values[key].trim() : e.values[key]; });
    if (!e.id && !e.student_id) bad = 'اختر الطالب';
    frmFields(e).forEach(function (f) {
      if (!bad && f.required && !v[f.k]) bad = f.label + ' مطلوب';
      if (!bad && f.max && String(v[f.k] || '').length > f.max) bad = f.label + ': ' + f.max + ' حرف على الأكثر';
    });
    if (!bad && v.from_day && v.to_day && v.to_day < v.from_day) bad = 'تاريخ النهاية قبل البداية';
    if (bad) { e.error = bad; return render(); }
    var data = Object.assign({}, e.row && e.row.data);
    k.fields.forEach(function (f) { data[f.k] = v[f.k] || ''; });
    var row = { issued_on: v.issued_on, data: data, notes: v.notes, status: e.id ? v.status : k.statuses[0] };
    if (e.id && k.statusDateLabel) row.status_date = v.status_date || null;
    e.error = ''; e.busy = true; render();
    var t = sb.from('form_records');
    // التعديل يشترط النسخة التي فُتحت: إن تغيّر السجل بعدها لا يتأثر صف
    var r = await (e.id ? t.update(row).eq('id', e.id).eq('updated_at', e.updated_at) : t.insert(Object.assign({ kind: e.kind, student_id: e.student_id }, row))).select('*');
    e.busy = false;
    if (r.error || !(r.data || []).length) {
      e.stale = !r.error;
      e.error = r.error ? 'لم يُحفظ: ' + r.error.message : 'تغيّر هذا السجل أو حُذف بعد أن فتحته. انسخ ما كتبت ثم اضغط «إلغاء».';
      return render();
    }
    st.edit = null;
    toast('حُفظ النموذج');
    if (!e.id && frmCanApply(r.data[0])) return frmApply(r.data[0]);
    frmReload();
  }

  // يسأل ثم ينفّذ أثر القرار. السؤال على السجل كما هو الآن في القاعدة
  async function frmApply(old) {
    var got = await sb.from('form_records').select('*').eq('id', old.id).maybeSingle();
    var r = got.data;
    if (!r || !frmCanApply(r)) { toast('تغيّر السجل أو نُفّذ من قبل، فلم يُنفَّذ شيء', true); return frmReload(); }
    var d = r.data || {};
    var q = r.kind === 'suspend_week' ? 'تسجيل «فصل مؤقت» للطالب «' + r.student_name + '» من ' + dmy(d.from_day) + ' إلى ' + dmy(d.to_day) + '؟'
      : 'فصل الطالب «' + r.student_name + '» فصلًا نهائيًا اعتبارًا من ' + dmy(d.from_day) + '؟\n\n' + SPX_WARN;
    if (!confirm(q)) return frmReload();
    var res = await sb.rpc('form_apply', { p_id: r.id, p_seen: r.updated_at });
    if (res.error) toast('النموذج محفوظ، ولم يُنفَّذ أثره: ' + res.error.message, true);
    else {
      if (res.data === 'leave') {
        S.stLeaves = null; // تُجلب الإجازات من جديد
        S.attDay = {}; // الأيام المسجَّلة داخل الفصل صارت «مأذون» في القاعدة
        if (ui.af) ui.af.rows = null;
      }
      toast(res.data === 'leave' ? 'سُجّل الفصل المؤقت' : res.data === 'expelled' ? 'فُصل الطالب فصلًا نهائيًا' : 'لم يتغيّر سجل الطالب');
    }
    frmReload();
    if (res.data !== 'expelled') return;
    // القاعدة كتبت تاريخ الفصل وسببه في details، وأي حفظ لاحق يعيد كتابتها كلها: تُجلب قبل ذلك
    var st = await sb.from('students').select('details').eq('id', r.student_id).maybeSingle();
    spExpelLocal(r.student_id, st.data && st.data.details);
    if (!st.data) doSync();
    else if (location.hash === '#/forms') render();
  }

  async function frmDelete(row) {
    var k = FRM.KINDS[row.kind];
    if (!confirm('سيُحذف نموذج «' + k.title + '» للطالب ' + row.student_name + ' نهائيًا. هل تريد المتابعة؟' +
      (row.effect_at && FRM_EFFECT[row.kind] ? '\n\nأثره على سجل الطالب لا يُلغى بالحذف.' : ''))) return;
    var r = await sb.from('form_records').delete().eq('id', row.id).select('id');
    if (r.error) return fail(r.error);
    toast((r.data || []).length ? 'حُذف السجل' : 'هذا السجل محذوف من قبل');
    frmReload();
  }

  /* ----- الطباعة وExcel ----- */
  function frmPrintOne(r) {
    formPrint(r.kind, { student_name: r.student_name, issued_on: r.issued_on, data: Object.assign({}, r.data, { section_name: r.class_name }) });
  }
  function frmLog() {
    var st = frmState(), rows = frmRows().slice().reverse(); // الأقدم أولًا، كما يُملأ السجل
    return { title: FRM.KINDS[st.tab].log, head: ['م'].concat(frmHead(st.tab)), rows: rows.map(function (r, i) { return [i + 1].concat(frmCells(r)); }) };
  }
  async function frmXlsx() {
    var log = frmLog(), aoa = [log.head].concat(log.rows);
    try { await loadXlsx(); } catch (err) { return toast(err.message, true); }
    var wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = aoa[0].map(function () { return { wch: 22 }; });
    wb.Workbook = { Views: [{ RTL: true }] };
    XLSX.utils.book_append_sheet(wb, ws, 'السجل');
    XLSX.writeFile(wb, log.title.replace(/ /g, '-') + '-' + todayISO() + '.xlsx');
  }

  window.addEventListener('hashchange', function () { if (location.hash !== '#/forms') S.frm = null; });

  /* ----- الأحداث ----- */
  // يغلق النموذج المفتوح؛ false إن كان فيه ما كُتب ولم يوافق صاحبه على تركه
  function frmLeaveForm() {
    var st = frmState(), e = st.edit;
    if (e && (JSON.stringify(e.values) !== e.orig || e.student_id) && !confirm('ما كتبته في النموذج لم يُحفظ. هل تريد تركه؟')) return false;
    st.edit = null;
    if (e && e.stale) S.frm = null; // النسخة المحمّلة قديمة: تُجلب من جديد
    return true;
  }
  var FRM_ACTS = {
    tab: function (b) { if (!frmLeaveForm()) return; var st = frmState(); st.tab = b.getAttribute('data-tab'); st.shown = FRM_PAGE; render(); },
    cancel: function () { if (frmLeaveForm()) render(); },
    reload: function () { frmReload(); },
    add: function () { frmOpenForm(frmState().tab, null); },
    pick: function (b) { frmPick(b.getAttribute('data-student')); },
    unpick: function () { frmState().edit.student_id = ''; render(); },
    more: function () { frmState().shown += FRM_PAGE; render(); },
    blank: function () { formPrint(frmState().tab, null); },
    'print-log': function () {
      var log = frmLog();
      if (!log.rows.length) return toast('لا سجلات للطباعة', true);
      frmPrintLog(log);
    },
    xlsx: function () { if (!frmRows().length) return toast('لا سجلات للتصدير', true); frmXlsx(); },
    print: function (b, row) { frmPrintOne(row); },
    edit: function (b, row) { frmOpenForm(row.kind, row); },
    apply: function (b, row) { b.disabled = true; frmApply(row); },
    'delete': function (b, row) { frmDelete(row); }
  };

  app.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-frm]');
    if (!b || !formsRole() || !S.frm) return;
    var tr = b.closest('tr[data-id]'), row = tr && frmFind(tr.getAttribute('data-id'));
    var act = FRM_ACTS[b.getAttribute('data-frm')];
    if (act) act(b, row);
  });

  app.addEventListener('input', function (ev) {
    var el = ev.target;
    if (!el.closest || location.hash !== '#/forms') return;
    var st = frmState(), e = st.edit;
    if (el.hasAttribute('data-frmv')) {
      var k = el.getAttribute('data-frmv');
      e.values[k] = el.value;
      if (k === 'from_day' && 'to_day' in e.values && /^\d{4}-\d\d-\d\d$/.test(el.value)) frmSuggest(e, 'to_day', addDaysISO(el.value, 6));
    } else if (el.id === 'frm-who') { e.query = el.value; document.getElementById('frm-picks').innerHTML = frmPicksHtml(); }
    else if (el.hasAttribute('data-frmf')) {
      // لا تُعاد الشاشة كلها فيبقى المؤشر في خانته
      frmFilters()[el.getAttribute('data-frmf')] = el.value;
      st.shown = FRM_PAGE;
      document.getElementById('frm-list').innerHTML = frmTableHtml();
    }
  });

  app.addEventListener('submit', function (ev) {
    if (ev.target.id !== 'frm-form') return;
    ev.preventDefault();
    frmSave();
  });
