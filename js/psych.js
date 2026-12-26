'use strict';
  /* ---------- الدعم النفسي (#/psych) ----------
     سجلات سرية: يديرها المرشد النفسي، ويطّلع عليها المدير ويعتمد. الفحص الفعلي في القاعدة (supabase/psych.sql).
     البيانات في S.psy (تُمسح مع كل تحميل)، والنموذج المفتوح في ui.psy.edit فلا يضيع ما كُتب عند إعادة الرسم. */

  var PSY_PAGE = 200;

  // دور الحساب في القسم، من حسابه الأصلي لا من صلاحية شاشة ممنوحة (مطابق لـpsych_role في القاعدة)
  function psyRole() {
    var p = S.baseProfile || S.profile;
    if (!p) return '';
    if (p.role === 'superadmin') return 'admin';
    if (p.role === 'counselor') return 'counselor';
    return p.role === 'manager' && !p.read_only && p.role_title !== 'general_supervisor' ? 'director' : '';
  }
  function psyWrites() { var r = psyRole(); return r === 'counselor' || r === 'admin'; }

  function psyState() {
    if (!ui.psy || ui.psy.uid !== S.uid) ui.psy = { uid: S.uid, tab: 'consultations', f: {}, edit: null, shown: PSY_PAGE };
    return ui.psy;
  }
  function psyFilters() {
    var st = psyState();
    return st.f[st.tab] = st.f[st.tab] || { from: '', to: '', kind: '', cls: '', name: '' };
  }

  async function psyLoad() {
    var box = S.psy = { uid: S.uid, loading: true };
    var list = function (t) { return fetchAll(function () { return sb.from(t).select('*').order('day', { ascending: false }).order('created_at', { ascending: false }).order('id'); }); };
    var got = await Promise.all([list('psych_consultations'), list('psych_followups'), list('psych_sessions'), list('psych_groups'),
      fetchAll(function () { return sb.rpc('psych_students'); })]);
    if (S.psy !== box) return;
    box.loading = false;
    box.failed = got.some(function (x) { return !x; });
    box.consultations = got[0] || []; box.followups = got[1] || []; box.sessions = got[2] || []; box.groups = got[3] || []; box.students = got[4] || [];
    if (location.hash === '#/psych') render();
  }
  function psyReload() { S.psy = null; render(); }

  function psyText(v) { return v ? '<div class="psy-text">' + esc(v) + '</div>' : ''; }
  function psyOpts(map, cur, all) {
    return (all ? '<option value="">' + all + '</option>' : '') + Object.keys(map).map(function (k) {
      return '<option value="' + k + '"' + (k === cur ? ' selected' : '') + '>' + map[k] + '</option>';
    }).join('');
  }
  function psyDay(iso) { return iso ? dayName(iso) + ' ' + dmy(iso) : ''; }
  function psyBtn(act, label, cls) { return '<button type="button" class="btn' + (cls ? ' ' + cls : '') + '" data-psy="' + act + '">' + label + '</button>'; }

  /* ----- تعريف كل سجل ----- */
  var PSY_TABS = {
    consultations: {
      label: 'الاستشارات', table: 'psych_consultations', student: true, title: 'سجل الاستشارات التربوية والنفسية', noun: 'استشارة', add: '+ استشارة', none: 'لا استشارات مسجَّلة.',
      kindLabel: 'نوع الاستشارة', kinds: PSY.KINDS,
      head: ['اليوم / التاريخ', 'نوع الاستشارة', 'المشكلة', 'الملاحظة', 'مصدر الإحالة'],
      cells: function (r) { return [esc(psyDay(r.day)), '<span class="tag' + (r.kind === 'urgent' ? ' red' : '') + '">' + PSY.KINDS[r.kind] + '</span>', psyText(r.problem), psyText(r.note), esc(PSY.SOURCES[r.source])]; },
      textRow: function (r) { return [psyDay(r.day), PSY.KINDS[r.kind], r.problem, r.note, PSY.SOURCES[r.source]]; },
      fields: [{ k: 'day', label: 'التاريخ', type: 'date', required: true }, { k: 'kind', label: 'نوع الاستشارة', options: PSY.KINDS }, { k: 'source', label: 'مصدر الإحالة', options: PSY.SOURCES },
        { k: 'problem', label: 'المشكلة', type: 'area', required: true }, { k: 'note', label: 'الملاحظة', type: 'area' }],
      blank: function () { return { day: todayISO(), kind: 'individual', source: 'self', problem: '', note: '' }; }
    },
    followups: {
      label: 'المتابعة', table: 'psych_followups', student: true, title: 'سجل المتابعة', noun: 'قيد متابعة', add: '+ قيد متابعة', none: 'لا حالات مسجَّلة.',
      kindLabel: 'نوع المشكلة', kinds: PSY.PROBLEMS,
      head: ['اليوم / التاريخ', 'نوع المشكلة', 'الملاحظة'],
      cells: function (r) { return [esc(psyDay(r.day)), '<span class="tag">' + PSY.PROBLEMS[r.problem] + '</span>', psyText(r.note)]; },
      textRow: function (r) { return [psyDay(r.day), PSY.PROBLEMS[r.problem], r.note]; },
      fields: [{ k: 'day', label: 'التاريخ', type: 'date', required: true }, { k: 'problem', label: 'نوع المشكلة', options: PSY.PROBLEMS }, { k: 'note', label: 'الملاحظة', type: 'area' }],
      blank: function () { return { day: todayISO(), problem: 'psych', note: '' }; }
    }
  };
  // ترتيب التبويبات
  var PSY_ORDER = ['consultations', 'sessions', 'groups', 'followups', 'stats'];

  /* ----- الشاشة ----- */
  function renderPsych() {
    var st = psyState();
    var head = '<div class="page-head no-print"><div><h1>الدعم النفسي</h1><p>' + PSY.UNIT + ' — سجلات سرية</p></div></div>';
    if (!S.psy || S.psy.uid !== S.uid) psyLoad();
    if (!S.psy || S.psy.loading) { app.innerHTML = head + '<div class="card empty">جارٍ التحميل…</div>'; return; }
    if (S.psy.failed) {
      app.innerHTML = head + '<div class="card empty">تعذّر تحميل السجلات. إن كان القسم جديدًا فشغّل <code dir="ltr">supabase/psych.sql</code> في محرر SQL في Supabase، ثم ' + psyBtn('reload', 'أعد المحاولة') + '</div>';
      return;
    }
    var tabs = '<div class="actions no-print" role="tablist" style="margin:0 0 14px">' + PSY_ORDER.filter(function (k) { return k === 'stats' || PSY_TABS[k]; }).map(function (k) {
      return '<button type="button" role="tab" class="btn' + (st.tab === k ? ' primary' : '') + '" aria-selected="' + (st.tab === k) + '" data-psy="tab" data-tab="' + k + '">' + (k === 'stats' ? 'الإحصائيات' : PSY_TABS[k].label) + '</button>';
    }).join('') + '</div>';
    app.innerHTML = head + tabs + (st.edit ? psyFormHtml() : st.tab === 'stats' ? psyStatsHtml() : psyListHtml());
  }

  function psyRows() { var st = psyState(); return psyFilter(S.psy[st.tab], psyFilters()); }

  // صفوف الفلتر: صفوف المدرسة، وما حُفظ في السجلات وإن لم يعد قائمًا
  function psyClasses(list) {
    var names = (typeof schoolClasses === 'function' ? schoolClasses() : []).slice();
    (list || []).forEach(function (r) { (r.class_names || [r.class_name]).forEach(function (c) { if (c && names.indexOf(c) < 0) names.push(c); }); });
    return names;
  }

  function psyListHtml() {
    var st = psyState(), d = PSY_TABS[st.tab], f = psyFilters();
    var field = function (label, html) { return '<div><label class="field">' + label + '</label>' + html + '</div>'; };
    return '<div class="card"><div class="psy-filters">' +
      field('من', '<input type="date" data-psyf="from" value="' + esc(f.from) + '">') +
      field('إلى', '<input type="date" data-psyf="to" value="' + esc(f.to) + '">') +
      field(d.kindLabel, '<select data-psyf="kind">' + psyOpts(d.kinds, f.kind, 'الكل') + '</select>') +
      field('الصف', '<select data-psyf="cls"><option value="">كل الصفوف</option>' + psyClasses(S.psy[st.tab]).map(function (c) { return '<option' + (c === f.cls ? ' selected' : '') + '>' + esc(c) + '</option>'; }).join('') + '</select>') +
      field(d.student ? 'اسم الطالب' : 'الموضوع', '<input type="search" data-psyf="name" value="' + esc(f.name) + '" placeholder="بحث">') +
      '</div><div class="actions">' + (psyWrites() ? psyBtn('add', d.add, 'primary') : '') + psyBtn('xlsx', 'Excel') + '</div></div>' +
      '<div class="card" id="psy-list">' + psyTableHtml() + '</div>';
  }

  function psyTableHtml() {
    var st = psyState(), d = PSY_TABS[st.tab], all = S.psy[st.tab], rows = psyRows();
    if (!rows.length) return '<div class="empty">' + (all.length ? 'لا سجلات بهذه الفلاتر.' : d.none) + '</div>';
    var head = (d.student ? ['الطالب', 'الصف'] : []).concat(d.head, 'سجّله', '');
    return '<p class="hint">عدد السجلات: ' + rows.length + (rows.length < all.length ? ' من ' + all.length : '') + '</p><div class="table-wrap"><table class="grid"><thead><tr>' +
      head.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' + rows.slice(0, st.shown).map(function (r) {
        var cells = (d.student ? ['<b>' + esc(r.student_name) + '</b>', esc(r.class_name)] : []).concat(d.cells(r), '<small>' + esc(r.created_by_name) + '</small>');
        var acts = d.acts ? d.acts(r) : (psyWrites() ? psyRowActions(r) : '');
        return '<tr data-id="' + esc(r.id) + '">' + cells.map(function (c) { return '<td>' + c + '</td>'; }).join('') + '<td><div class="psy-acts">' + acts + '</div></td></tr>';
      }).join('') + '</tbody></table></div>' + (rows.length > st.shown ? '<div class="actions">' + psyBtn('more', 'عرض المزيد') + '</div>' : '');
  }

  function psyRowActions(r) {
    var st = psyState();
    return (st.tab === 'consultations' && r.student_id ? (PSY_TABS.sessions ? psyBtn('to-session', 'فتح جلسة', 'sm') : '') + psyBtn('to-follow', 'إضافة للمتابعة', 'sm') : '') +
      psyBtn('edit', 'تعديل', 'sm') + psyBtn('delete', 'حذف', 'sm danger');
  }

  /* ----- النموذج ----- */
  function psyOpenForm(tab, row, studentId) {
    var st = psyState(), d = PSY_TABS[tab], values = d.blank();
    if (row) Object.keys(values).forEach(function (k) { values[k] = Array.isArray(row[k]) ? row[k].slice() : row[k]; });
    if (studentId) values.student_id = studentId;
    st.tab = tab;
    st.edit = { tab: tab, id: row ? row.id : null, updated_at: row ? row.updated_at : null, who: row && d.student ? row.student_name + ' — ' + row.class_name : '', values: values, query: '' };
    render();
    window.scrollTo(0, 0);
  }

  function psyPicksHtml() {
    var e = psyState().edit, words = norm(e.query || '').split(' ').filter(Boolean);
    var chosen = e.values.student_id && S.psy.students.filter(function (s) { return s.id === e.values.student_id; })[0];
    if (chosen) return '<p><b>' + esc(chosen.full_name) + '</b> <span class="tag">' + esc(chosen.class_name) + '</span> ' + psyBtn('unpick', 'تغيير', 'sm') + '</p>';
    if (!words.length) return '<p class="hint">اكتب اسم الطالب ثم اختره.</p>';
    var hits = S.psy.students.filter(function (s) { var t = norm(s.full_name); return words.every(function (w) { return t.indexOf(w) > -1; }); }).slice(0, 12);
    return hits.length ? '<div class="psy-hits">' + hits.map(function (s) {
      return '<button type="button" class="btn sm" data-psy="pick" data-student="' + esc(s.id) + '">' + esc(s.full_name) + ' — ' + esc(s.class_name) + '</button>';
    }).join('') + '</div>' : '<p class="hint">لا طالب بهذا الاسم.</p>';
  }

  function psyFieldHtml(f, v) {
    var id = 'psy-v-' + f.k, label = '<label class="field" for="' + id + '">' + f.label + (f.required ? ' <span class="req">*</span>' : '') + '</label>';
    var control = f.options ? '<select id="' + id + '" data-psyv="' + f.k + '">' + psyOpts(f.options, v) + '</select>'
      : f.type === 'area' ? '<textarea id="' + id + '" data-psyv="' + f.k + '" rows="4" maxlength="' + PSY.MAX + '">' + esc(v) + '</textarea>'
      : '<input id="' + id + '" data-psyv="' + f.k + '" type="' + (f.type || 'text') + '" value="' + esc(v) + '"' + (f.type ? '' : ' maxlength="' + PSY.MAX + '"') + '>';
    return '<div' + (f.type === 'area' || f.full ? ' class="psy-wide"' : '') + '>' + label + control + '</div>';
  }

  function psyFormHtml() {
    var e = psyState().edit, d = PSY_TABS[e.tab];
    return '<form class="card" id="psy-form" novalidate><h2>' + (e.id ? 'تعديل: ' : 'إضافة: ') + d.noun + '</h2>' +
      (e.who ? '<p class="hint">' + esc(e.who) + '</p>' : '') +
      (d.student && !e.id ? '<div style="margin-bottom:12px"><label class="field" for="psy-who">الطالب <span class="req">*</span></label>' +
        (e.values.student_id ? '' : '<input type="search" id="psy-who" autocomplete="off" value="' + esc(e.query || '') + '" placeholder="اسم الطالب">') +
        '<div id="psy-picks">' + psyPicksHtml() + '</div></div>' : '') +
      (d.extra ? d.extra(e) : '') +
      '<div class="grid2">' + d.fields.map(function (f) { return psyFieldHtml(f, e.values[f.k]); }).join('') + '</div>' +
      (e.error ? '<p class="psy-err" role="alert">' + esc(e.error) + '</p>' : '') +
      '<div class="actions"><button type="submit" class="btn primary"' + (e.busy ? ' disabled' : '') + '>' + (e.busy ? 'جارٍ الحفظ…' : 'حفظ') + '</button>' + psyBtn('cancel', 'إلغاء') + '</div></form>';
  }

  async function psySave() {
    var st = psyState(), e = st.edit, d = PSY_TABS[e.tab];
    if (!e || e.busy) return;
    var v = Object.assign({}, e.values), bad = '';
    if (d.student && !e.id && !v.student_id) bad = 'اختر الطالب';
    d.fields.forEach(function (f) {
      if (typeof v[f.k] === 'string') v[f.k] = v[f.k].trim();
      if (!bad && f.required && !v[f.k]) bad = f.label + ' مطلوب';
    });
    if (!bad && d.check) bad = d.check(v);
    if (bad) { e.error = bad; return render(); }
    if (e.id) delete v.student_id;
    e.error = ''; e.busy = true; render();
    var t = sb.from(d.table);
    // التعديل يشترط النسخة التي فُتحت: إن تغيّر السجل بعدها لا يتأثر صف
    var r = await (e.id ? t.update(v).eq('id', e.id).eq('updated_at', e.updated_at) : t.insert(v)).select('id');
    e.busy = false;
    if (r.error || !(r.data || []).length) {
      e.error = r.error ? 'لم يُحفظ: ' + r.error.message : 'تغيّر هذا السجل أو أُرسل للاعتماد أو حُذف بعد أن فتحته. انسخ ما كتبت ثم اضغط «إلغاء».';
      return render();
    }
    st.edit = null;
    toast('حُفظ السجل');
    psyReload();
  }

  async function psyDelete(row) {
    var st = psyState(), d = PSY_TABS[st.tab];
    if (!confirm('سيُحذف ' + d.noun + (d.student ? ' — ' + row.student_name : '') + ' بتاريخ ' + dmy(row.day) + ' نهائيًا. هل تريد المتابعة؟')) return;
    var r = await sb.from(d.table).delete().eq('id', row.id).select('id');
    if (r.error) return fail(r.error);
    toast((r.data || []).length ? 'حُذف السجل' : 'لم يُحذف: تغيّر السجل أو أُرسل للاعتماد', !(r.data || []).length);
    psyReload();
  }

  /* ----- الإحصائيات ----- */
  function psyStatsData() {
    var f = psyState().f.stats = psyState().f.stats || { from: '', to: '' };
    var s = psyStats(S.psy, f);
    var totals = [['إجمالي الاستشارات', s.consultations], ['حالات المتابعة المسجلة', s.followups], ['الجلسات الفردية', s.sessions], ['الجلسات الفردية المعتمدة', s.sessionsApproved],
      ['حصص التوجيه الجمعي', s.groups], ['حصص التوجيه المعتمدة', s.groupsApproved]];
    var kinds = Object.keys(PSY.KINDS).map(function (k) { return [PSY.KINDS[k], s.byKind[k]]; });
    var sources = Object.keys(PSY.SOURCES).map(function (k) { return [PSY.SOURCES[k], s.bySource[k]]; });
    return { f: f, totals: totals, kinds: kinds, sources: sources,
      rows: [['البيان', 'العدد']].concat(totals, kinds.map(function (x) { return ['استشارة: ' + x[0], x[1]]; }), sources.map(function (x) { return ['إحالة: ' + x[0], x[1]]; })) };
  }
  function psyStatsOut() {
    var d = psyStatsData();
    var card = function (title, list) {
      return '<div class="card"><h2>' + title + '</h2><div class="table-wrap"><table class="grid"><tbody>' + list.map(function (x) { return '<tr><td>' + x[0] + '</td><td><b>' + x[1] + '</b></td></tr>'; }).join('') + '</tbody></table></div></div>';
    };
    return '<div class="stats">' + d.totals.map(function (x) { return '<div class="card stat"><span class="lbl">' + x[0] + '</span><span class="num">' + x[1] + '</span></div>'; }).join('') + '</div>' +
      card('حسب نوع الاستشارة', d.kinds) + card('حسب مصدر الإحالة', d.sources);
  }
  function psyStatsHtml() {
    var d = psyStatsData();
    return '<div class="card"><div class="psy-filters"><div><label class="field">من</label><input type="date" data-psyf="from" value="' + esc(d.f.from) + '"></div>' +
      '<div><label class="field">إلى</label><input type="date" data-psyf="to" value="' + esc(d.f.to) + '"></div></div><div class="actions">' + psyBtn('xlsx', 'Excel') + '</div></div><div id="psy-stats">' + psyStatsOut() + '</div>';
  }

  /* ----- Excel ----- */
  async function psyXlsx() {
    var st = psyState(), name, aoa;
    if (st.tab === 'stats') { name = 'إحصائيات-الدعم-النفسي'; aoa = psyStatsData().rows; }
    else {
      var d = PSY_TABS[st.tab];
      name = d.title.replace(/ /g, '-');
      aoa = [(d.student ? ['اسم الطالب', 'الصف'] : []).concat(d.textHead || d.head)].concat(psyRows().slice().reverse().map(function (r) { return (d.student ? [r.student_name, r.class_name] : []).concat(d.textRow(r)); }));
    }
    try { await loadXlsx(); } catch (err) { return toast(err.message, true); }
    var wb = XLSX.utils.book_new(), ws = XLSX.utils.aoa_to_sheet(aoa);
    ws['!cols'] = aoa[0].map(function () { return { wch: 24 }; });
    wb.Workbook = { Views: [{ RTL: true }] };
    XLSX.utils.book_append_sheet(wb, ws, 'السجل');
    XLSX.writeFile(wb, name + '-' + todayISO() + '.xlsx');
  }

  /* ----- الأحداث ----- */
  var PSY_ACTS = {
    tab: function (b) { var st = psyState(); st.tab = b.getAttribute('data-tab'); st.edit = null; st.shown = PSY_PAGE; render(); },
    reload: function () { psyReload(); },
    add: function () { psyOpenForm(psyState().tab, null); },
    cancel: function () { psyState().edit = null; render(); },
    more: function () { psyState().shown += PSY_PAGE; render(); },
    xlsx: function () { psyXlsx(); },
    pick: function (b) { var e = psyState().edit; e.values.student_id = b.getAttribute('data-student'); e.query = ''; render(); },
    unpick: function () { psyState().edit.values.student_id = ''; render(); },
    edit: function (b, row) { psyOpenForm(psyState().tab, row); },
    'delete': function (b, row) { psyDelete(row); },
    'to-session': function (b, row) { psyOpenForm('sessions', null, row.student_id); },
    'to-follow': function (b, row) { psyOpenForm('followups', null, row.student_id); }
  };

  app.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-psy]');
    if (!b || !psyRole() || !S.psy) return;
    var tr = b.closest('tr[data-id]'), st = psyState();
    var row = tr && (S.psy[st.tab] || []).filter(function (x) { return x.id === tr.getAttribute('data-id'); })[0];
    var act = PSY_ACTS[b.getAttribute('data-psy')];
    if (act) act(b, row);
  });

  app.addEventListener('input', function (ev) {
    var el = ev.target;
    if (!el.closest || location.hash !== '#/psych') return;
    var st = psyState();
    if (el.hasAttribute('data-psyv')) st.edit.values[el.getAttribute('data-psyv')] = el.value;
    else if (el.id === 'psy-who') { st.edit.query = el.value; document.getElementById('psy-picks').innerHTML = psyPicksHtml(); }
    else if (el.hasAttribute('data-psyf')) {
      // لا تُعاد الشاشة كلها فيبقى المؤشر في خانته
      (st.tab === 'stats' ? st.f.stats : psyFilters())[el.getAttribute('data-psyf')] = el.value;
      st.shown = PSY_PAGE;
      if (st.tab === 'stats') document.getElementById('psy-stats').innerHTML = psyStatsOut();
      else document.getElementById('psy-list').innerHTML = psyTableHtml();
    }
  });

  app.addEventListener('submit', function (ev) {
    if (ev.target.id !== 'psy-form') return;
    ev.preventDefault();
    psySave();
  });
