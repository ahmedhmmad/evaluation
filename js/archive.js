'use strict';
  /* ---------- الأرشيف (#/archive) ----------
     وثائق المدرسة المحفوظة (supabase/archive.sql). التصميم من فيجما (archive): بطاقات إحصائية، عمود التصنيفات، شريط تحكم ثابت،
     عرض قائمة أو بطاقات مجمّعة حسب الشهر، ولوحة جانبية بتفاصيل الوثيقة وسجلها.
     ثلاثة أنواع: لقطة من النظام (ورقة تقرير مطبوعة تُحفظ كما هي)، ملف مرفوع (R2 عبر دالة staff-files)، محضر اجتماع (نموذج).
     أرشفة تقرير: زر «أرشفة» (أو «أرشفة تقرير» من الأرشيف ثم زر الطباعة في أي تقرير) فيُلتقط ما كان سيُطبع بدل الطباعة.
     الوثيقة المعتمدة مقفلة في القاعدة نفسها، والحذف إخفاء بسبب. الصلاحيات لكل تصنيف (عرض، إضافة، اعتماد، حذف) لكل دور. */
  var ARC = { loaded: false, busy: false, missing: false, error: '', cats: [], role: '', docs: [], at: null,
    html: {}, url: {}, log: {}, seen: {}, capture: false, modal: null, mf: null, set: null, sending: false };
  var pendingArc = null; // محضر للطباعة (buildCurrentSheet)
  var ARC_MONTHS = ['كانون الثاني', 'شباط', 'آذار', 'نيسان', 'أيار', 'حزيران', 'تموز', 'آب', 'أيلول', 'تشرين الأول', 'تشرين الثاني', 'كانون الأول'];
  var ARC_ROLES = [['manager', 'المدير والمشرف العام'], ['supervisor', 'المشرف التربوي'], ['registrar', 'مسجِّل الطلاب'], ['teacher', 'المعلمون'], ['memorizer', 'المحفظون']];
  var ARC_ACTS = [['view', 'عرض'], ['add', 'إضافة'], ['approve', 'اعتماد'], ['delete', 'حذف']];
  var ARC_KIND = { snapshot: 'لقطة نظام', upload: 'ملف مرفوع', minutes: 'محضر' };
  var ARC_STATUS = { draft: 'مسودة', pending: 'بانتظار الاعتماد', approved: 'معتمد' };
  var ARC_COLORS = ['#647CB0', '#A57D30', '#A65F58', '#408675', '#745F98', '#3F7FA6', '#8A6D3B', '#5E6B7D'];
  var ARC_ICONS = [['report', 'تقرير'], ['meeting', 'اجتماع'], ['decision', 'قرار'], ['mail', 'مراسلة'], ['exam', 'اختبار'], ['archive', 'أرشيف'], ['folder', 'مجلد']];
  var ARC_MTYPES = ['اجتماع الهيئة التدريسية', 'اجتماع مجلس الإدارة', 'اجتماع أولياء الأمور', 'اجتماع لجنة', 'اجتماع طارئ', 'أخرى'];
  var ARC_DST = [['todo', 'لم يبدأ'], ['doing', 'قيد التنفيذ'], ['done', 'منجز']];
  var ARC_LOG = { create: 'أرشفها', approve: 'اعتمدها', submit: 'أرسلها للاعتماد', edit: 'عدّلها', 'delete': 'حذفها', view: 'عرضها', download: 'نزّلها', print: 'طبعها' };
  var ARC_COLS = 'id, year, seq, code, category_id, parent_id, kind, status, title, period, doc_date, tags, note, source, meta, attendees, file_key, file_name, mime, size, file_ok, created_by, created_name, created_at, approved_name, approved_at';

  function arcIcon(name, size, cls) {
    var p = {
      archive: '<rect x="3" y="4" width="18" height="5" rx="2"/><path d="M5 9v10a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2V9M9 13h6"/>',
      upload: '<path d="M12 16V4m0 0-4 4m4-4 4 4"/><path d="M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4"/>',
      meeting: '<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M16 11a4 4 0 0 1 0-8m2 12a4 4 0 0 1 4 4v2"/>',
      mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 7 9 6 9-6"/>',
      report: '<path d="M6 2h9l4 4v16H6z"/><path d="M14 2v5h5M9 13h6M9 17h6M9 9h1"/>',
      decision: '<path d="M6 2h9l4 4v16H6z"/><path d="M14 2v5h5"/><path d="m9 14 2 2 4-4"/>',
      exam: '<path d="M9 4h6v3H9z"/><path d="M7 5H5v16h14V5h-2"/><path d="m9 13 2 2 4-4"/>',
      folder: '<path d="M3 6a2 2 0 0 1 2-2h4l2 3h8a2 2 0 0 1 2 2v9a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/>',
      search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-4-4"/>',
      grid: '<rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/>',
      list: '<path d="M8 6h13M8 12h13M8 18h13"/><circle cx="3.5" cy="6" r=".5"/><circle cx="3.5" cy="12" r=".5"/><circle cx="3.5" cy="18" r=".5"/>',
      eye: '<path d="M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
      download: '<path d="M12 3v13m0 0 5-5m-5 5-5-5M4 21h16"/>',
      print: '<path d="M7 8V3h10v5M7 17H5a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M7 14h10v7H7z"/>',
      lock: '<rect x="5" y="10" width="14" height="11" rx="2"/><path d="M8 10V7a4 4 0 0 1 8 0v3"/>',
      calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
      chevron: '<path d="m9 18 6-6-6-6"/>',
      close: '<path d="M18 6 6 18M6 6l12 12"/>',
      plus: '<path d="M12 5v14M5 12h14"/>',
      settings: '<circle cx="12" cy="12" r="3"/><path d="M12 2v3M12 19v3M4.2 4.2l2.1 2.1M17.7 17.7l2.1 2.1M2 12h3M19 12h3M4.2 19.8l2.1-2.1M17.7 6.3l2.1-2.1"/>',
      file: '<path d="M6 2h9l4 4v16H6z"/><path d="M14 2v5h5"/>',
      link: '<path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71"/><path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.7-1.7"/>',
      trash: '<path d="M3 6h18M8 6V3h8v3M19 6l-1 15H6L5 6M10 11v6M14 11v6"/>',
      up: '<path d="m18 15-6-6-6 6"/>',
      down: '<path d="m6 9 6 6 6-6"/>',
      check: '<path d="m5 12 5 5L20 7"/>',
      send: '<path d="M22 2 11 13M22 2l-7 20-4-9-9-4z"/>',
      alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 17h.01"/>'
    };
    return '<svg class="arc-i' + (cls ? ' ' + cls : '') + '" width="' + (size || 20) + '" height="' + (size || 20) + '" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">' + (p[name] || p.file) + '</svg>';
  }

  /* ----- الصلاحيات ----- */
  function arcHas(c, act) { var l = (c && c.perms && c.perms[act]) || []; return l.indexOf(ARC.role) > -1; }
  function arcCan(c, act) {
    if (!c) return false;
    if (isAdmin()) return true;
    if (act !== 'view' && (isReadOnly() || !c.active)) return false;
    if (act === 'view') return arcHas(c, 'view') || arcHas(c, 'add') || arcHas(c, 'approve');
    return arcHas(c, act);
  }
  function arcCat(id) { return ARC.cats.filter(function (c) { return c.id === id; })[0] || null; }
  function arcCatKey(k) { return ARC.cats.filter(function (c) { return c.key === k; })[0] || null; }
  function arcAddCats() { return ARC.cats.filter(function (c) { return c.active && arcCan(c, 'add'); }); }
  function arcViewCats() { return ARC.cats.filter(function (c) { return (c.active || isAdmin()) && arcCan(c, 'view'); }); }
  function arcNavOk() {
    if (!S.uid || ['pending', 'viewer', 'attclerk'].indexOf(role()) > -1) return false;
    if (isAdmin()) return true;
    return !ARC.missing && arcViewCats().length > 0;
  }
  function arcCanEdit(d) {
    var c = arcCat(d.category_id);
    return d.status !== 'approved' && ((d.created_by === S.uid && arcCan(c, 'add')) || arcCan(c, 'approve'));
  }
  // يُستدعى من loadAll: التصنيفات ودور المستخدم (لتظهر الشاشة في القائمة لمن له تصنيف يراه)
  async function arcPrefetch() {
    ARC.loaded = false; ARC.docs = []; ARC.html = {}; ARC.url = {}; ARC.log = {};
    if (!S.profile || ['pending', 'viewer', 'attclerk'].indexOf(S.profile.role) > -1) { ARC.cats = []; return; }
    var r = await Promise.all([sb.from('archive_categories').select('*').order('sort').order('created_at'), sb.rpc('archive_role')]);
    ARC.missing = !!r[0].error;
    ARC.cats = r[0].data || [];
    ARC.role = r[1].data || '';
  }

  /* ----- البيانات ----- */
  async function arcLoad() {
    if (ARC.busy) return; ARC.busy = true;
    if (!ARC.cats.length) await arcPrefetch();
    var rows = ARC.missing ? null : await fetchAll(function () { return sb.from('archive_docs').select(ARC_COLS).is('deleted_at', null).order('created_at', { ascending: false }); });
    ARC.busy = false;
    if (ARC.missing) ARC.error = '';
    else if (rows == null) ARC.error = 'تعذّر جلب وثائق الأرشيف';
    else { ARC.docs = rows; ARC.error = ''; ARC.at = new Date(); }
    ARC.loaded = true; render();
  }
  function arcDoc(id) { return ARC.docs.filter(function (d) { return d.id === id; })[0] || null; }
  // الوثائق الظاهرة في القائمة: بلا مرفقات المحاضر، وبلا ملف لم يكتمل رفعه (إلا لصاحبه)
  function arcListed() {
    return ARC.docs.filter(function (d) { return !d.parent_id && (d.kind !== 'upload' || d.file_ok || d.created_by === S.uid) && arcCat(d.category_id); });
  }
  function arcDate(d) { return String(d.doc_date || (d.period ? d.period + '-01' : '') || d.created_at || '').slice(0, 10); }
  function arcSchoolYear(iso) { var y = +iso.slice(0, 4), m = +iso.slice(5, 7); return m >= 9 ? y + '/' + (y + 1) : (y - 1) + '/' + y; }
  function arcMonthName(ym) { var m = +String(ym).slice(5, 7); return m ? ARC_MONTHS[m - 1] + ' ' + String(ym).slice(0, 4) : ''; }
  function arcDayLabel(iso) { iso = String(iso || '').slice(0, 10); if (!iso) return ''; return +iso.slice(8, 10) + ' ' + ARC_MONTHS[+iso.slice(5, 7) - 1] + ' ' + iso.slice(0, 4); }
  function arcWhen(ts) {
    if (!ts) return '';
    var d = new Date(ts), h = d.getHours(), m = ('0' + d.getMinutes()).slice(-2);
    return d.getDate() + ' ' + ARC_MONTHS[d.getMonth()] + ' ' + d.getFullYear() + '، ' + ((h % 12) || 12) + ':' + m + (h < 12 ? ' ص' : ' م');
  }
  function arcPeriodText(d) { return d.period ? arcMonthName(d.period) : arcDayLabel(arcDate(d)); }
  function arcMyName() { return (S.profile && S.profile.full_name) || displayName(S.email); }
  function arcSize(n) { n = Number(n) || 0; return n > 1048576 ? (n / 1048576).toFixed(1) + ' ميجابايت' : Math.max(1, Math.round(n / 1024)) + ' كيلوبايت'; }

  /* ----- قطع الواجهة ----- */
  function arcLockBadge(compact) { return '<span class="arc-lock' + (compact ? ' compact' : '') + '">' + arcIcon('lock', 13) + (compact ? 'نسخة ثابتة' : 'مؤرشف — نسخة ثابتة') + '</span>'; }
  function arcTint(hex) { return hex + '1A'; }
  function arcCatBadge(c) {
    if (!c) return '';
    return '<span class="arc-cat" style="color:' + esc(c.color) + ';background:' + esc(arcTint(c.color)) + '"><i style="background:' + esc(c.color) + '"></i>' + esc(c.name) + '</span>';
  }
  function arcStatusBadge(d) { return '<span class="arc-st ' + d.status + '">' + ARC_STATUS[d.status] + '</span>'; }
  function arcStat(icon, label, value, detail) {
    return '<div class="arc-stat"><div class="arc-stat-i">' + arcIcon(icon, 21) + '</div><div><p>' + label + '</p><strong>' + value + '</strong><span>' + detail + '</span></div></div>';
  }
  function arcUi() { return ui.arc || (ui.arc = { cat: '', q: '', year: '', month: '', type: '', status: '', view: 'list', lim: 40 }); }
  function arcMatch(d, u) {
    if (u.cat && d.category_id !== u.cat) return false;
    if (u.type && d.kind !== u.type) return false;
    if (u.status === 'approved' && d.status !== 'approved') return false;
    if (u.status === 'draft' && d.status === 'approved') return false;
    var iso = arcDate(d);
    if (u.year && arcSchoolYear(iso) !== u.year) return false;
    if (u.month && iso.slice(5, 7) !== u.month) return false;
    var q = norm(u.q);
    if (!q) return true;
    var m = d.meta || {};
    return norm([d.title, d.code, (d.tags || []).join(' '), d.note, m.ref || '', m.party || '', d.file_name || ''].join(' ')).indexOf(q) > -1;
  }

  function renderArchive() {
    if (!arcNavOk()) return go('#/');
    var h = location.hash;
    if (ARC.missing) {
      app.innerHTML = '<div class="arc"><div class="arc-empty">' + arcIcon('archive', 34) + '<h3>الأرشيف يحتاج إلى إعداد القاعدة</h3><p>شغّل الملف <code dir="ltr">supabase/archive.sql</code> في محرر SQL في Supabase، وانشر الدالة <code dir="ltr">staff-files</code> من جديد، ثم اضغط «مزامنة البيانات».</p></div></div>';
      return;
    }
    if (!ARC.loaded) { app.innerHTML = '<div class="arc"><div class="arc-empty"><b>جارٍ تحميل الأرشيف…</b><div class="arc-skel"><i></i><i></i><i></i></div></div></div>'; arcLoad(); return; }
    if (ARC.error) { app.innerHTML = '<div class="arc"><div class="arc-empty">' + arcIcon('alert', 30) + '<h3>تعذّر تحميل الأرشيف</h3><p>' + esc(ARC.error) + '</p><button type="button" class="arc-btn sec" data-arc-reload data-ro-ok>إعادة المحاولة</button></div></div>'; return; }
    if (h === '#/archive/settings') return isAdmin() ? arcRenderSettings() : go('#/archive');
    var mm = h.match(/^#\/archive\/minutes\/(.+)$/);
    if (mm) return arcRenderMinutes(mm[1]);
    var dm = h.match(/^#\/archive\/([0-9a-f-]{36})$/);
    arcRenderMain(dm ? dm[1] : null);
  }

  function arcRenderMain(openId) {
    var u = arcUi(), list = arcListed(), cats = arcViewCats(), now = new Date(), ym = todayISO().slice(0, 7), yr = String(now.getFullYear());
    if (u.cat && !arcCat(u.cat)) u.cat = '';
    var mailCat = arcCatKey('mail'), minCat = arcCatKey('minutes');
    var mails = mailCat ? list.filter(function (d) { return d.category_id === mailCat.id && arcDate(d).slice(0, 4) === yr; }) : [];
    var inN = mails.filter(function (d) { return (d.meta || {}).dir === 'in'; }).length;
    var thisMonth = list.filter(function (d) { return String(d.approved_at || '').slice(0, 7) === ym; }).length;
    var pend = list.filter(function (d) { return d.kind === 'minutes' && d.status === 'pending'; }).length;
    var addCats = arcAddCats(), canMin = minCat && arcCan(minCat, 'add');
    var head = '<header class="arc-head"><div><span class="arc-eye">إدارة الوثائق</span><h1>الأرشيف</h1><p>حفظ وتنظيم وثائق المدرسة وسجلاتها الرسمية في مكان واحد.</p></div>' +
      '<div class="arc-head-acts">' + (addCats.length ? '<button type="button" class="arc-btn pri" data-arc-upload data-ro-ok>' + arcIcon('upload', 18) + 'رفع وثيقة</button>' +
        '<button type="button" class="arc-btn sec" data-arc-arm data-ro-ok title="افتح أي تقرير بعدها واضغط زر الطباعة فيه، فيُحفظ في الأرشيف بدل الطباعة">' + arcIcon('report', 18) + 'أرشفة تقرير</button>' : '') +
        (canMin ? '<button type="button" class="arc-btn sec gold" data-arc-newmin data-ro-ok>' + arcIcon('meeting', 18) + 'محضر اجتماع جديد</button>' : '') + '</div></header>';
    var stats = '<div class="arc-stats">' + arcStat('archive', 'إجمالي الوثائق', list.length, (thisMonth ? '+ ' + thisMonth + ' هذا الشهر' : 'لا جديد هذا الشهر')) +
      arcStat('calendar', 'المؤرشف هذا الشهر', thisMonth, ARC_MONTHS[now.getMonth()] + ' ' + yr) +
      arcStat('meeting', 'بانتظار الاعتماد', pend, 'محاضر اجتماعات') +
      arcStat('mail', 'مراسلات هذا العام', mails.length, inN + ' وارد · ' + (mails.length - inN) + ' صادر') + '</div>';
    var side = '<aside class="arc-side"><div class="arc-side-t"><h3>التصنيفات</h3><span>' + list.length + ' وثيقة</span></div>' +
      '<button type="button" class="arc-catitem' + (!u.cat ? ' on' : '') + '" data-arc-cat="" data-ro-ok><span class="arc-ci all">' + arcIcon('archive', 18) + '</span><strong>كل الوثائق</strong><b>' + list.length + '</b></button>' +
      cats.map(function (c) {
        var n = list.filter(function (d) { return d.category_id === c.id; }).length;
        return '<button type="button" class="arc-catitem' + (u.cat === c.id ? ' on' : '') + (c.active ? '' : ' off') + '" data-arc-cat="' + c.id + '" data-ro-ok><span class="arc-ci" style="color:' + esc(c.color) + ';background:' + esc(arcTint(c.color)) + '">' + arcIcon(c.icon, 18) + '</span><strong>' + esc(c.name) + '</strong><b>' + n + '</b></button>';
      }).join('') +
      (isAdmin() ? '<div class="arc-side-f"><button type="button" data-arc-settings data-ro-ok>' + arcIcon('settings', 17) + 'إدارة التصنيفات والصلاحيات</button></div>' : '<div class="arc-side-pad"></div>') + '</aside>';
    var years = {}; years[arcSchoolYear(todayISO())] = 1; list.forEach(function (d) { years[arcSchoolYear(arcDate(d))] = 1; });
    var chips = function (label, key, opts, cls) {
      return '<div class="arc-fg' + (cls ? ' ' + cls : '') + '"><span>' + label + '</span>' + opts.map(function (o) { return '<button type="button" class="' + (u[key] === o[0] ? 'on' : '') + '" data-arc-f="' + key + '" data-v="' + o[0] + '" data-ro-ok>' + o[1] + '</button>'; }).join('') + '</div>';
    };
    var bar = '<div class="arc-bar"><div class="arc-bar-top"><label class="arc-search">' + arcIcon('search', 19) + '<input id="arc-q" type="search" data-ro-ok value="' + esc(u.q) + '" placeholder="ابحث بالعنوان أو الرقم الأرشيفي أو الرقم المرجعي أو الوسم…" autocomplete="off"></label>' +
      '<select id="arc-year" data-ro-ok aria-label="السنة الدراسية"><option value="">كل السنوات</option>' + Object.keys(years).sort().reverse().map(function (y) { return '<option value="' + y + '"' + (u.year === y ? ' selected' : '') + '>السنة ' + y + '</option>'; }).join('') + '</select>' +
      '<select id="arc-month" data-ro-ok aria-label="الشهر"><option value="">كل الأشهر</option>' + ARC_MONTHS.map(function (m, i) { var v = ('0' + (i + 1)).slice(-2); return '<option value="' + v + '"' + (u.month === v ? ' selected' : '') + '>' + m + '</option>'; }).join('') + '</select></div>' +
      '<div class="arc-bar-bot">' + chips('النوع', 'type', [['', 'الكل'], ['snapshot', 'لقطة نظام'], ['upload', 'ملف مرفوع'], ['minutes', 'محضر']]) +
      chips('الحالة', 'status', [['', 'الكل'], ['approved', 'معتمد'], ['draft', 'مسودة']], 'st') +
      '<div class="arc-vt"><button type="button" class="' + (u.view === 'list' ? 'on' : '') + '" data-arc-view="list" data-ro-ok aria-label="قائمة">' + arcIcon('list', 18) + '</button><button type="button" class="' + (u.view === 'grid' ? 'on' : '') + '" data-arc-view="grid" data-ro-ok aria-label="بطاقات">' + arcIcon('grid', 17) + '</button></div></div></div>';
    var rows = list.filter(function (d) { return arcMatch(d, u); }).sort(function (a, b) { return arcDate(b).localeCompare(arcDate(a)) || String(b.created_at).localeCompare(String(a.created_at)); });
    var body;
    if (!list.length) {
      body = '<div class="arc-empty">' + arcIcon('archive', 34) + '<h3>لا وثائق بعد</h3><p>' + (addCats.length ? 'ارفع وثيقة أو أرشف تقريرًا من النظام لتبدأ.' : 'ستظهر هنا الوثائق التي يُسمح لك بعرضها.') + '</p>' + (addCats.length ? '<button type="button" class="arc-btn pri" data-arc-upload data-ro-ok>' + arcIcon('upload', 18) + 'رفع وثيقة</button>' : '') + '</div>';
    } else if (!rows.length) {
      body = '<div class="arc-empty">' + arcIcon('search', 34) + '<h3>لا توجد نتائج مطابقة</h3><p>جرّب تعديل كلمات البحث أو إزالة بعض عوامل التصفية.</p><button type="button" class="arc-btn sec" data-arc-clear data-ro-ok>مسح عوامل التصفية</button></div>';
    } else {
      var shown = rows.slice(0, u.lim), groups = [], gi = {};
      shown.forEach(function (d) { var k = arcDate(d).slice(0, 7); if (gi[k] == null) { gi[k] = groups.length; groups.push({ k: k, list: [] }); } groups[gi[k]].list.push(d); });
      body = groups.map(function (g) {
        return '<div class="arc-month"><div><h2>' + arcMonthName(g.k) + '</h2><span>' + g.list.length + ' ' + (g.list.length > 2 && g.list.length < 11 ? 'وثائق' : 'وثيقة') + '</span></div><i></i></div>' +
          (u.view === 'grid' ? '<div class="arc-cards">' + g.list.map(arcCard).join('') + '</div>' :
            '<div class="arc-tw arc-list"><table class="arc-tbl"><thead><tr><th>الرقم الأرشيفي</th><th>عنوان الوثيقة</th><th>التصنيف</th><th>الفترة / التاريخ</th><th>النوع</th><th>أرشفه / تاريخ الأرشفة</th><th>الحالة</th><th aria-label="الإجراءات"></th></tr></thead><tbody>' + g.list.map(arcRow).join('') + '</tbody></table></div>');
      }).join('') + '<div class="arc-pg"><span>عرض ' + shown.length + ' من أصل ' + rows.length + '</span>' + (rows.length > u.lim ? '<button type="button" class="arc-btn sec small" data-arc-more data-ro-ok>عرض المزيد</button>' : '') + '</div>';
    }
    if (openId && !arcDoc(openId)) { toast('الوثيقة غير موجودة أو ليست لديك صلاحية عرضها', true); openId = null; history.replaceState(null, '', '#/archive'); }
    app.innerHTML = '<div class="arc">' + head + stats + '<div class="arc-layout">' + side + '<section class="arc-panel">' + bar + body + '</section></div></div>' + (openId ? arcDrawer(arcDoc(openId)) : '');
    if (openId) arcDrawerLoad(arcDoc(openId));
  }
  function arcTypeIcon(d) { return d.kind === 'snapshot' ? 'report' : d.kind === 'minutes' ? 'meeting' : 'upload'; }
  function arcRow(d) {
    var c = arcCat(d.category_id);
    return '<tr data-arc-open="' + d.id + '"><td><span class="arc-no">' + esc(d.code) + '</span></td>' +
      '<td><div class="arc-dt"><span class="arc-fi">' + arcIcon(arcTypeIcon(d), 18) + '</span><div><strong>' + esc(d.title) + '</strong>' + (d.status === 'approved' ? arcLockBadge(true) : '') + (d.kind === 'upload' && !d.file_ok ? '<em class="arc-warn">لم يكتمل رفع الملف</em>' : '') + '</div></div></td>' +
      '<td>' + arcCatBadge(c) + '</td><td>' + esc(arcPeriodText(d)) + '</td>' +
      '<td><span class="arc-ty">' + arcIcon(arcTypeIcon(d), 16) + ARC_KIND[d.kind] + '</span></td>' +
      '<td><div class="arc-own"><strong>' + esc(d.created_name || '—') + '</strong><span>' + esc(arcWhen(d.approved_at || d.created_at)) + '</span></div></td>' +
      '<td>' + arcStatusBadge(d) + '</td>' +
      '<td><div class="arc-ra"><button type="button" data-arc-open="' + d.id + '" title="عرض" aria-label="عرض">' + arcIcon('eye', 17) + '</button>' +
        (d.kind === 'upload' ? '<button type="button" data-arc-dl="' + d.id + '" title="تنزيل" aria-label="تنزيل">' + arcIcon('download', 17) + '</button>' : '') +
        '<button type="button" data-arc-print="' + d.id + '" title="طباعة" aria-label="طباعة">' + arcIcon('print', 17) + '</button></div></td></tr>';
  }
  function arcCard(d) {
    return '<article class="arc-card" data-arc-open="' + d.id + '"><div class="arc-cp"><div class="arc-mini"><img src="' + REPORT.logo + '" alt=""><i></i><i></i><i></i><b></b></div>' + (d.status === 'approved' ? arcLockBadge(true) : arcStatusBadge(d)) + '</div>' +
      '<div class="arc-cb"><span class="arc-no">' + esc(d.code) + '</span><h3>' + esc(d.title) + '</h3>' + arcCatBadge(arcCat(d.category_id)) +
      '<div class="arc-cm"><span>' + arcIcon('calendar', 15) + esc(arcPeriodText(d)) + '</span><button type="button" data-arc-open="' + d.id + '" aria-label="عرض">' + arcIcon('eye', 17) + '</button></div></div></article>';
  }

  /* ----- لوحة تفاصيل الوثيقة ----- */
  function arcDrawer(d) {
    var c = arcCat(d.category_id), m = d.meta || {}, kids = ARC.docs.filter(function (x) { return x.parent_id === d.id && x.file_ok; });
    var dd = function (k, v, cls) { return v ? '<div' + (cls ? ' class="' + cls + '"' : '') + '><dt>' + k + '</dt><dd>' + v + '</dd></div>' : ''; };
    var preview;
    if (d.kind === 'minutes') {
      preview = '<div class="arc-mprev"><b>' + esc(m.mtype || 'اجتماع') + '</b><span>' + esc(arcDayLabel(d.doc_date)) + (m.time ? ' — ' + esc(m.time) : '') + (m.place ? ' — ' + esc(m.place) : '') + '</span>' +
        '<div><span><b>' + (m.people || []).filter(function (p) { return p.st === 'present'; }).length + '</b> حاضر</span><span><b>' + (m.items || []).length + '</b> بنود</span><span><b>' + (m.decisions || []).length + '</b> قرارات</span></div>' +
        '<button type="button" class="arc-btn sec small" data-arc-minopen="' + d.id + '" data-ro-ok>' + arcIcon('eye', 16) + (arcCanEdit(d) ? 'فتح المحضر وتعديله' : 'فتح المحضر') + '</button></div>';
    } else preview = '<div class="arc-prev" id="arc-prev"><div class="arc-empty small"><b>جارٍ تحميل المعاينة…</b></div></div>';
    var acts = d.kind === 'upload' ? '<button type="button" class="arc-btn pri small" data-arc-dl="' + d.id + '" data-ro-ok>' + arcIcon('download', 17) + 'تنزيل</button><button type="button" class="arc-btn sec small" data-arc-print="' + d.id + '" data-ro-ok>' + arcIcon('print', 17) + 'فتح للطباعة</button>'
      : '<button type="button" class="arc-btn pri small" data-arc-print="' + d.id + '" data-ro-ok>' + arcIcon('print', 17) + 'طباعة / PDF</button>';
    acts += '<button type="button" class="arc-btn sec small" data-arc-link="' + d.id + '" data-ro-ok>' + arcIcon('link', 17) + 'نسخ الرابط</button>';
    var src = d.kind === 'snapshot' ? 'لقطة نظام' + (d.source ? ' · ' + esc(d.source) : '') : d.kind === 'minutes' ? 'محضر اجتماع (نموذج في النظام)' : 'ملف مرفوع' + (d.file_name ? ' · <span dir="auto">' + esc(d.file_name) + '</span> (' + arcSize(d.size) + ')' : '');
    var mail = m.dir ? dd('الاتجاه', m.dir === 'in' ? 'وارد' : 'صادر') + dd('الرقم المرجعي', esc(m.ref || '')) + dd('الجهة', esc(m.party || '')) + dd('تاريخ الكتاب', esc(arcDayLabel(m.letter_date))) : '';
    var fix = d.kind === 'upload' && !d.file_ok && d.created_by === S.uid ? '<div class="arc-note warn">' + arcIcon('alert', 16) + '<span>لم يكتمل رفع الملف. <label class="arc-link">اختر الملف لإعادة رفعه<input type="file" data-arc-refile="' + d.id + '" hidden></label></span></div>' : '';
    return '<div class="arc-layer" data-arc-close role="presentation"><aside class="arc-drawer" role="dialog" aria-modal="true" aria-labelledby="arc-dt">' +
      '<div class="arc-dh"><div><span class="arc-eye">تفاصيل الوثيقة</span><h2 id="arc-dt">' + esc(d.title) + '</h2></div><button type="button" class="arc-ib" data-arc-close data-ro-ok aria-label="إغلاق">' + arcIcon('close') + '</button></div>' +
      '<div class="arc-ds">' + fix + preview + '<div class="arc-da">' + acts + '</div>' +
      '<section class="arc-sec"><div class="arc-sec-t"><h3>بيانات الوثيقة</h3>' + (d.status === 'approved' ? arcLockBadge(true) : arcStatusBadge(d)) + '</div><dl class="arc-dl">' +
        dd('الرقم الأرشيفي', esc(d.code), 'code') + dd('التصنيف', arcCatBadge(c)) + dd(d.period ? 'الفترة' : 'التاريخ', esc(arcPeriodText(d))) + dd('المصدر', src) + mail +
        ((d.tags || []).length ? '<div class="full"><dt>الوسوم</dt><dd class="arc-tags">' + d.tags.map(function (t) { return '<span>' + esc(t) + '</span>'; }).join('') + '</dd></div>' : '') +
        dd('ملاحظات', esc(d.note || ''), 'full') +
        (kids.length ? '<div class="full"><dt>المرفقات</dt><dd class="arc-kids">' + kids.map(function (k) { return '<button type="button" data-arc-dl="' + k.id + '" data-ro-ok>' + arcIcon('file', 15) + esc(k.file_name || k.title) + '</button>'; }).join('') + '</dd></div>' : '') +
      '</dl></section>' +
      '<section class="arc-sec"><h3>سجل الوثيقة</h3><div class="arc-tl" id="arc-log">' + arcLogHtml(d) + '</div></section>' +
      (d.status === 'approved' ? '<div class="arc-note">' + arcIcon('lock', 16) + (d.kind === 'snapshot' ? 'هذه نسخة ثابتة؛ لإصدار نسخة محدّثة أنشئ التقرير من جديد وأرشفه.' : 'هذه نسخة ثابتة؛ لا تُعدَّل بعد أرشفتها.') + '</div>' : '') +
      (arcCan(c, 'delete') ? '<button type="button" class="arc-del" data-arc-del="' + d.id + '" data-ro-ok>' + arcIcon('trash', 17) + 'حذف الوثيقة</button>' : '') +
      '</div></aside></div>';
  }
  function arcLogHtml(d) {
    var l = ARC.log[d.id];
    if (!l) return '<p class="arc-mute">جارٍ التحميل…</p>';
    if (!l.length) return '<p class="arc-mute">لا سجل.</p>';
    return l.map(function (x) {
      var verb = x.action === 'create' && d.kind === 'minutes' ? 'أنشأ المسودة' : ARC_LOG[x.action] || x.action;
      return '<div><i></i><p><strong>' + esc(verb) + ' ' + esc(x.by_name || '') + '</strong><span>' + esc(arcWhen(x.at)) + '</span></p></div>';
    }).join('');
  }
  async function arcDrawerLoad(d) {
    if (!ARC.seen[d.id]) { ARC.seen[d.id] = 1; arcLogAdd(d.id, 'view'); }
    var lr = await sb.from('archive_log').select('action, by_name, at').eq('doc_id', d.id).order('at');
    ARC.log[d.id] = lr.data || [];
    var lg = document.getElementById('arc-log'); if (lg) lg.innerHTML = arcLogHtml(d);
    if (d.kind === 'minutes') return;
    var box = document.getElementById('arc-prev'); if (!box) return;
    if (d.kind === 'snapshot') {
      var html = await arcGetHtml(d.id);
      box = document.getElementById('arc-prev'); if (!box) return;
      if (!html) { box.innerHTML = '<div class="arc-empty small"><b>تعذّر تحميل المعاينة</b></div>'; return; }
      box.innerHTML = '<div class="arc-frame"><iframe title="معاينة الوثيقة" sandbox="allow-same-origin" loading="lazy"></iframe></div>';
      var fr = box.querySelector('iframe'); fr.srcdoc = html;
      return;
    }
    if (!d.file_ok) { box.innerHTML = '<div class="arc-empty small"><b>لا ملف بعد</b></div>'; return; }
    var url = await arcFileUrl(d, false);
    box = document.getElementById('arc-prev'); if (!box) return;
    if (!url) { box.innerHTML = '<div class="arc-empty small"><b>تعذّر فتح الملف</b></div>'; return; }
    var mime = d.mime || '';
    box.innerHTML = /^image\//.test(mime) ? '<img class="arc-img" src="' + esc(url) + '" alt="' + esc(d.title) + '">' :
      mime === 'application/pdf' ? '<iframe class="arc-pdf" title="معاينة الملف" src="' + esc(url) + '"></iframe>' :
      '<div class="arc-empty small">' + arcIcon('file', 30) + '<b>لا معاينة لهذا النوع من الملفات</b><p>استعمل «تنزيل» لفتحه.</p></div>';
  }
  function arcLogAdd(id, action) { sb.from('archive_log').insert({ doc_id: id, action: action, by_name: arcMyName() }).then(function () { delete ARC.log[id]; }); }
  async function arcGetHtml(id) {
    if (ARC.html[id]) return ARC.html[id];
    var r = await sb.from('archive_docs').select('html').eq('id', id).maybeSingle();
    if (r.error || !r.data) return '';
    return (ARC.html[id] = r.data.html || '');
  }
  async function arcFileUrl(d, download) {
    var k = d.id + (download ? ':d' : '');
    if (ARC.url[k] && ARC.url[k].t > Date.now() - 240000) return ARC.url[k].u;
    var r = await sb.functions.invoke('staff-files', { body: { action: 'archive_open', doc_id: d.id, download: !!download } });
    if (r.error || !r.data || !r.data.url) { toast('تعذّر فتح الملف' + (r.data && r.data.error ? ': ' + r.data.error : ''), true); return ''; }
    ARC.url[k] = { u: r.data.url, t: Date.now() };
    return r.data.url;
  }

  /* ----- الطباعة والتنزيل ----- */
  async function arcPrintDoc(d) {
    if (d.kind === 'minutes') { pendingArc = d; arcLogAdd(d.id, 'print'); return printNow(); }
    if (d.kind === 'upload') {
      var w = window.open('', '_blank');
      var url = await arcFileUrl(d, false);
      if (!url) { if (w) w.close(); return; }
      arcLogAdd(d.id, 'print');
      if (w) w.location.href = url; else location.href = url;
      return;
    }
    var html = await arcGetHtml(d.id);
    if (!html) return toast('تعذّر تحميل الوثيقة', true);
    arcLogAdd(d.id, 'print');
    var old = document.getElementById('print-frame'); if (old) old.remove();
    var frame = document.createElement('iframe');
    frame.id = 'print-frame'; frame.setAttribute('aria-hidden', 'true');
    frame.style.cssText = 'position:fixed;right:0;bottom:0;width:0;height:0;border:0';
    document.body.appendChild(frame);
    var doc = frame.contentDocument; doc.open(); doc.write(html); doc.close();
    var imgs = Array.prototype.map.call(doc.images, function (img) { return img.complete ? null : new Promise(function (res) { img.addEventListener('load', res); img.addEventListener('error', res); }); });
    var link = doc.querySelector('link[rel="stylesheet"]');
    var cssReady = !link || link.sheet ? Promise.resolve() : new Promise(function (res) { link.addEventListener('load', res); link.addEventListener('error', res); });
    await Promise.race([Promise.all(imgs.concat([cssReady.then(function () { return reportFontsReady(doc); })])), new Promise(function (res) { setTimeout(res, 6000); })]);
    if (!frame.isConnected) return;
    frame.contentWindow.focus(); frame.contentWindow.print();
  }
  async function arcDownload(d) {
    var url = await arcFileUrl(d, true);
    if (!url) return;
    arcLogAdd(d.id, 'download');
    var a = document.createElement('a'); a.href = url; a.rel = 'noopener'; document.body.appendChild(a); a.click(); a.remove();
  }

  /* ----- أرشفة تقرير (لقطة) -----
     ARC.capture: الطباعة التالية تُحفظ في الأرشيف بدل أن تُطبع (printNow تسأل arcTakeCapture قبل فتح نافذة الطباعة) */
  function arcArm(on) {
    ARC.capture = !!on;
    var b = document.getElementById('arc-armbar');
    if (!on) { if (b) b.remove(); return; }
    if (!b) { b = document.createElement('div'); b.id = 'arc-armbar'; b.className = 'arc-armbar no-print'; document.body.appendChild(b); }
    b.innerHTML = arcIcon('archive', 18) + '<span><b>وضع الأرشفة:</b> افتح التقرير المطلوب واضغط زر الطباعة فيه، فيُحفظ في الأرشيف بدل الطباعة.</span><button type="button" data-arc-disarm>إلغاء</button>';
  }
  // من printNow: لا ورقة لهذه الشاشة
  function arcNoSheet() {
    if (!ARC.capture) return false;
    toast('هذه الشاشة لا تطبع تقريرًا. افتح تقريرًا واضغط زر الطباعة فيه.', true);
    return true;
  }
  // من printNow بعد تجهيز إطار الطباعة: يُلتقط بدل الطباعة
  function arcTakeCapture(doc, frame) {
    if (!ARC.capture) return false;
    arcArm(false);
    // ورقة سرية (الدعم النفسي): لا تُطبع ولا تُحفظ في تصنيف يطّلع عليه غير المخوّلين
    var page = doc.getElementById('print-sheet');
    if (page && page.hasAttribute('data-private')) {
      frame.remove();
      printLandscape = false;
      toast('سجلات الدعم النفسي سرية ولا تُؤرشف. اضغط الطباعة مرة أخرى لطباعتها.', true);
      return true;
    }
    var html = '<!DOCTYPE html>' + doc.documentElement.outerHTML;
    var h1 = doc.querySelector('.rt h1, h1');
    var title = h1 ? h1.textContent.replace(/\s+/g, ' ').trim() : '';
    frame.remove();
    printLandscape = false;
    var cats = arcAddCats(), mc = arcCatKey('monthly');
    if (!cats.length) { toast('ليست لديك صلاحية الإضافة إلى أي تصنيف في الأرشيف', true); return true; }
    var ym = todayISO().slice(0, 7);
    ARC.modal = { type: 'snap', html: html, f: { title: title || 'تقرير', cat: mc && cats.indexOf(mc) > -1 ? mc.id : cats[0].id, period: ym, tags: '', note: '' }, src: title, done: null };
    arcModalRender();
    return true;
  }

  /* ----- النوافذ (طبقة فوق أي شاشة) ----- */
  function arcModalEl() {
    var el = document.getElementById('arc-modal');
    if (!el) { el = document.createElement('div'); el.id = 'arc-modal'; document.body.appendChild(el); }
    return el;
  }
  function arcModalClose() { ARC.modal = null; var el = document.getElementById('arc-modal'); if (el) el.remove(); }
  function arcGrab() {
    var md = ARC.modal; if (!md) return;
    Array.prototype.forEach.call(document.querySelectorAll('#arc-modal [data-mfld]'), function (el) {
      md.f[el.getAttribute('data-mfld')] = el.type === 'checkbox' ? el.checked : el.value;
    });
  }
  function arcField(label, html, cls) { return '<label class="arc-fl' + (cls ? ' ' + cls : '') + '"><span>' + label + '</span>' + html + '</label>'; }
  function arcInput(k, v, attrs) { return '<input class="arc-in" data-mfld="' + k + '" value="' + esc(v == null ? '' : v) + '" ' + (attrs || '') + '>'; }
  function arcCatOptions(list, cur) { return list.map(function (c) { return '<option value="' + c.id + '"' + (c.id === cur ? ' selected' : '') + '>' + esc(c.name) + '</option>'; }).join(''); }
  function arcModalRender() {
    var md = ARC.modal; if (!md) return arcModalClose();
    var el = arcModalEl(), f = md.f, body = '', foot = '', eye = '', title = '';
    if (md.type === 'snap') {
      eye = 'أرشفة من النظام'; title = 'أرشفة التقرير';
      if (md.done) {
        body = '<div class="arc-ok">' + arcIcon('check', 30) + '<h3>أُرشف التقرير</h3><p>الرقم الأرشيفي: <b>' + esc(md.done.code) + '</b></p></div>';
        foot = '<button type="button" class="arc-btn pri" data-arc-goto="' + md.done.id + '">' + arcIcon('archive', 18) + 'فتح في الأرشيف</button><button type="button" class="arc-btn sec" data-arc-mclose>إغلاق</button>';
      } else {
        var dup = ARC.docs.filter(function (d) { return !d.parent_id && d.kind === 'snapshot' && d.category_id === f.cat && f.period && d.period === f.period; })[0];
        body = '<div class="arc-sprev"><iframe title="معاينة التقرير" sandbox="allow-same-origin"></iframe></div>' +
          '<div class="arc-form">' + arcField('العنوان', arcInput('title', f.title), 'full') +
          arcField('التصنيف', '<select class="arc-in" data-mfld="cat" data-arc-recat>' + arcCatOptions(arcAddCats(), f.cat) + '</select>') +
          arcField('الفترة (الشهر)', arcInput('period', f.period, 'type="month" data-arc-recat')) +
          arcField('الوسوم <em>اختياري، افصل بينها بفاصلة</em>', arcInput('tags', f.tags, 'placeholder="تقارير دورية، 2026"'), 'full') +
          arcField('ملاحظة <em>اختياري</em>', '<textarea class="arc-in" rows="2" data-mfld="note">' + esc(f.note) + '</textarea>', 'full') + '</div>' +
          '<div class="arc-note">' + arcIcon('lock', 16) + 'سيُحفظ التقرير كما هو الآن ولن يتغيّر لاحقًا.</div>' +
          (dup ? '<div class="arc-note warn">' + arcIcon('alert', 16) + 'يوجد أرشيف لهذه الفترة في هذا التصنيف (' + esc(dup.code) + ') — سيُحفظ هذا نسخة جديدة.</div>' : '');
        foot = '<button type="button" class="arc-btn pri" data-arc-snapsave' + (ARC.sending ? ' disabled' : '') + '>' + arcIcon('archive', 18) + (dup ? 'حفظ كنسخة جديدة' : 'أرشفة') + '</button><button type="button" class="arc-btn sec" data-arc-mclose>إلغاء</button>';
      }
    } else if (md.type === 'upload') {
      eye = md.parent ? 'مرفق المحضر' : 'إضافة إلى الأرشيف'; title = md.parent ? 'إرفاق ملف بالمحضر' : 'رفع وثيقة جديدة';
      var c = arcCat(f.cat), key = c && c.key, file = md.file;
      var extra = '';
      if (!md.parent && key === 'mail') extra = arcField('الاتجاه', '<select class="arc-in" data-mfld="dir"><option value="in"' + (f.dir !== 'out' ? ' selected' : '') + '>وارد</option><option value="out"' + (f.dir === 'out' ? ' selected' : '') + '>صادر</option></select>') +
        arcField('الرقم المرجعي', arcInput('ref', f.ref)) + arcField('الجهة', arcInput('party', f.party, 'placeholder="مثل: مديرية التربية والتعليم"')) + arcField('تاريخ الكتاب', arcInput('letter_date', f.letter_date, 'type="date"'));
      if (!md.parent && key === 'monthly') extra = arcField('الفترة (الشهر)', arcInput('period', f.period, 'type="month"'));
      if (!md.parent && key === 'minutes') extra = arcField('نوع الاجتماع', '<select class="arc-in" data-mfld="mtype">' + ARC_MTYPES.map(function (t) { return '<option' + (f.mtype === t ? ' selected' : '') + '>' + t + '</option>'; }).join('') + '</select>') +
        arcField('الحضور من العاملين <em>اختياري</em>', arcPeoplePick(f.people || []), 'full');
      body = (md.parent ? '' : arcField('التصنيف', '<select class="arc-in" data-mfld="cat" data-arc-recat>' + arcCatOptions(arcAddCats(), f.cat) + '</select>', 'full')) +
        '<label class="arc-drop' + (file ? ' has' : '') + '" data-arc-drop><input type="file" data-arc-file accept=".pdf,.jpg,.jpeg,.png,.webp,.doc,.docx,.xls,.xlsx" hidden>' +
          '<span class="arc-up">' + arcIcon(file ? 'file' : 'upload') + '</span>' +
          (file ? '<strong dir="auto">' + esc(file.name) + '</strong><span>' + arcSize(file.size) + ' · اضغط لاختيار ملف آخر</span>' : '<strong>اسحب الملف هنا أو اضغط للاختيار</strong><span>PDF، JPG، PNG · الحد الأقصى 50 ميجابايت</span><span class="arc-btn sec small">اختيار ملف</span>') + '</label>' +
        (md.progress ? '<div class="arc-prog"><i style="width:' + md.progress + '%"></i></div>' : '') +
        '<div class="arc-form">' + (md.parent ? '' : arcField('عنوان الوثيقة', arcInput('title', f.title, 'placeholder="اكتب عنوانًا واضحًا للوثيقة"'), 'full') +
          arcField(key === 'minutes' ? 'تاريخ الاجتماع' : 'التاريخ', arcInput('date', f.date, 'type="date"')) + extra +
          arcField('الوسوم <em>اختياري، افصل بينها بفاصلة</em>', arcInput('tags', f.tags), 'full')) +
          arcField('ملاحظة <em>اختياري</em>', '<textarea class="arc-in" rows="2" data-mfld="note" placeholder="أي معلومات إضافية…">' + esc(f.note || '') + '</textarea>', 'full') + '</div>' +
        (md.parent ? '' : '<div class="arc-note">' + arcIcon('lock', 16) + 'تُحفظ الوثيقة نسخة ثابتة لا تُعدَّل بعد رفعها.</div>');
      foot = '<button type="button" class="arc-btn pri" data-arc-upsave' + (ARC.sending ? ' disabled' : '') + '>' + arcIcon('upload', 18) + (ARC.sending ? 'جارٍ الرفع…' : md.parent ? 'رفع وإرفاق' : 'رفع وأرشفة') + '</button><button type="button" class="arc-btn sec" data-arc-mclose>إلغاء</button>';
    } else if (md.type === 'del') {
      var dd = arcDoc(md.id);
      eye = 'حذف من الأرشيف'; title = 'حذف «' + (dd ? dd.title : '') + '»';
      body = '<p class="arc-p">تختفي الوثيقة من الأرشيف ويبقى سجلها (من حذفها ومتى ولماذا) محفوظًا في القاعدة.</p>' + arcField('سبب الحذف', '<textarea class="arc-in" rows="3" data-mfld="reason" placeholder="اكتب سبب الحذف"></textarea>', 'full');
      foot = '<button type="button" class="arc-btn danger" data-arc-delok' + (ARC.sending ? ' disabled' : '') + '>' + arcIcon('trash', 18) + 'حذف</button><button type="button" class="arc-btn sec" data-arc-mclose>إلغاء</button>';
    }
    el.innerHTML = '<div class="arc-ov" data-arc-mclose role="presentation"><div class="arc-modal' + (md.type === 'snap' ? ' wide' : '') + '" role="dialog" aria-modal="true" aria-labelledby="arc-mt">' +
      '<div class="arc-mh"><div><span class="arc-eye">' + eye + '</span><h2 id="arc-mt">' + esc(title) + '</h2></div><button type="button" class="arc-ib" data-arc-mclose aria-label="إغلاق">' + arcIcon('close') + '</button></div>' +
      '<div class="arc-mb">' + body + '</div><div class="arc-mf">' + foot + '</div></div></div>';
    var fr = el.querySelector('.arc-sprev iframe'); if (fr) fr.srcdoc = md.html;
  }
  // اختيار العاملين: قائمة بحث تضيف إلى شرائح
  function arcPeoplePick(people, withStatus) {
    var staff = (S.teachers || []).filter(function (t) { return !t.not_staff; });
    var chosen = {}; people.forEach(function (p) { if (p.id) chosen[p.id] = 1; });
    var chips = people.map(function (p, i) {
      return '<span class="arc-chip ' + (withStatus ? (p.st || 'present') : '') + '">' + esc(p.name) +
        (withStatus ? '<select data-arc-pst="' + i + '" aria-label="الحالة"><option value="present"' + (p.st === 'present' ? ' selected' : '') + '>حاضر</option><option value="absent"' + (p.st === 'absent' ? ' selected' : '') + '>غائب</option><option value="excused"' + (p.st === 'excused' ? ' selected' : '') + '>معتذر</option></select>' : '') +
        '<button type="button" data-arc-prm="' + i + '" aria-label="إزالة">' + arcIcon('close', 13) + '</button></span>';
    }).join('');
    return '<div class="arc-people">' + (chips || '<span class="arc-mute">لم يُضف أحد بعد</span>') + '</div>' +
      '<div class="arc-padd"><input class="arc-in" list="arc-staff" data-arc-padd placeholder="' + (staff.length ? 'اكتب اسم العامل واختره، أو اكتب اسمًا من خارج العاملين ثم Enter' : 'اكتب الاسم ثم Enter') + '">' +
      '<datalist id="arc-staff">' + arcGroups().map(function (g) { return '<option value="' + esc(g.label) + '">'; }).join('') +
        staff.filter(function (t) { return !chosen[t.id]; }).map(function (t) { return '<option value="' + esc(t.name) + '">'; }).join('') + '</datalist></div>';
  }
  // المجموعات في قائمة الحضور: اختيار مجموعة يضيف كل العاملين فيها (على رأس عملهم اليوم)
  var ARC_GROUPS = [['', 'جميع العاملين'], ['هيئة تدريس', 'الهيئة التدريسية'], ['إدارية', 'الهيئة الإدارية'], ['محفظون', 'المحفظون'], ['خدمات مساندة', 'الخدمات المساندة'], ['خدمات معاونة', 'الخدمات المعاونة']];
  function arcGroups() {
    var staff = staffList().filter(function (t) { return employedOn(t, todayISO()); });
    return ARC_GROUPS.map(function (g) {
      var m = staff.filter(function (t) { return !g[0] || staffCat(t) === g[0]; });
      return { label: 'مجموعة: ' + g[1] + ' (' + m.length + ')', members: m };
    }).filter(function (g) { return g.members.length; });
  }
  function arcPickKnown(v) {
    return (S.teachers || []).some(function (x) { return x.name === v; }) || arcGroups().some(function (g) { return g.label === v; });
  }
  function arcAddPerson(list, name, withStatus) {
    name = String(name || '').trim(); if (!name) return false;
    var g = arcGroups().filter(function (x) { return x.label === name; })[0];
    if (g) return g.members.reduce(function (any, t) { return arcAddPerson(list, t.name, withStatus) || any; }, false);
    var t = (S.teachers || []).filter(function (x) { return x.name === name; })[0];
    if (list.some(function (p) { return t ? p.id === t.id : p.name === name; })) return false;
    list.push(Object.assign({ id: t ? t.id : null, name: t ? t.name : name }, withStatus ? { st: 'present' } : {}));
    return true;
  }
  function arcTags(s) { return String(s || '').split(/[،,]/).map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 20); }

  async function arcSnapSave() {
    arcGrab();
    var md = ARC.modal, f = md.f;
    if (!String(f.title || '').trim()) return toast('اكتب عنوان التقرير', true);
    ARC.sending = true; arcModalRender();
    var r = await sb.from('archive_docs').insert({ category_id: f.cat, kind: 'snapshot', title: f.title.trim(), period: f.period || '', doc_date: f.period ? f.period + '-01' : todayISO(),
      tags: arcTags(f.tags), note: String(f.note || '').trim(), source: md.src || '', html: md.html }).select(ARC_COLS).single();
    ARC.sending = false;
    if (r.error) { arcModalRender(); return fail(r.error); }
    ARC.docs.unshift(r.data); ARC.html[r.data.id] = md.html;
    md.done = r.data; arcModalRender();
    if (/^#\/archive/.test(location.hash)) render();
  }

  async function arcUploadSave() {
    arcGrab();
    var md = ARC.modal, f = md.f, file = md.file, parent = md.parent ? arcDoc(md.parent) : null;
    if (!file) return toast('اختر الملف', true);
    if (file.size > 50 * 1024 * 1024) return toast('الملف أكبر من 50 ميجابايت', true);
    if (!parent && !String(f.title || '').trim()) return toast('اكتب عنوان الوثيقة', true);
    var c = parent ? arcCat(parent.category_id) : arcCat(f.cat);
    if (!c) return toast('اختر التصنيف', true);
    var meta = {}, people = (f.people || []).map(function (p) { return { id: p.id, name: p.name, st: 'present' }; });
    if (!parent && c.key === 'mail') meta = { dir: f.dir === 'out' ? 'out' : 'in', ref: String(f.ref || '').trim(), party: String(f.party || '').trim(), letter_date: f.letter_date || null };
    if (!parent && c.key === 'minutes') meta = { mtype: f.mtype || ARC_MTYPES[0], people: people, scanned: true };
    var id = (crypto.randomUUID ? crypto.randomUUID() : null);
    if (!id) return toast('المتصفح قديم ولا يدعم الرفع', true);
    var ext = (/\.([A-Za-z0-9]{1,6})$/.exec(file.name) || [0, 'bin'])[1].toLowerCase();
    ARC.sending = true; md.progress = 10; arcModalRender();
    var row = parent ? { id: id, category_id: parent.category_id, parent_id: parent.id, kind: 'upload', title: 'مرفق: ' + file.name, doc_date: parent.doc_date, note: String(f.note || '').trim(), attendees: parent.attendees || [] }
      : { id: id, category_id: c.id, kind: 'upload', title: f.title.trim(), doc_date: f.date || (f.period ? f.period + '-01' : todayISO()), period: c.key === 'monthly' ? (f.period || '') : '',
          tags: arcTags(f.tags), note: String(f.note || '').trim(), meta: meta, attendees: people.map(function (p) { return p.id; }).filter(Boolean) };
    Object.assign(row, { file_key: 'archive/' + id + '/file.' + ext, file_name: file.name, mime: file.type || '', size: file.size });
    var ins = await sb.from('archive_docs').insert(row).select(ARC_COLS).single();
    if (ins.error) { ARC.sending = false; md.progress = 0; arcModalRender(); return fail(ins.error); }
    ARC.docs.unshift(ins.data);
    var ok = await arcPutFile(ins.data, file, function (p) { md.progress = 10 + Math.round(p * 85); var b = document.querySelector('#arc-modal .arc-prog i'); if (b) b.style.width = md.progress + '%'; });
    ARC.sending = false;
    if (!ok) { md.progress = 0; arcModalRender(); render(); return toast('حُفظت بيانات الوثيقة ولم يكتمل رفع الملف. افتحها من الأرشيف وأعد رفع الملف.', true); }
    arcModalClose();
    toast((parent ? 'أُرفق الملف بالمحضر' : 'أُرشفت الوثيقة برقم ' + ins.data.code));
    render();
  }
  // رفع الملف إلى R2 برابط مؤقت، ثم تسجيل اكتمال الرفع
  async function arcPutFile(d, file, onProgress) {
    var r = await sb.functions.invoke('staff-files', { body: { action: 'archive_upload', doc_id: d.id, size: file.size } });
    if (r.error || !r.data || !r.data.url) return false;
    var ok = await new Promise(function (resolve) {
      var x = new XMLHttpRequest();
      x.open('PUT', r.data.url);
      if (file.type) x.setRequestHeader('Content-Type', file.type);
      x.upload.onprogress = function (e) { if (e.lengthComputable && onProgress) onProgress(e.loaded / e.total); };
      x.onload = function () { resolve(x.status >= 200 && x.status < 300); };
      x.onerror = function () { resolve(false); };
      x.send(file);
    });
    if (!ok) return false;
    var u = await sb.from('archive_docs').update({ file_ok: true }).eq('id', d.id);
    if (u.error) return false;
    d.file_ok = true;
    return true;
  }

  async function arcDeleteDoc() {
    arcGrab();
    var md = ARC.modal, reason = String(md.f.reason || '').trim();
    if (!reason) return toast('اكتب سبب الحذف', true);
    ARC.sending = true; arcModalRender();
    var r = await sb.from('archive_docs').update({ deleted_at: new Date().toISOString(), delete_reason: reason }).eq('id', md.id);
    ARC.sending = false;
    if (r.error) { arcModalRender(); return fail(r.error); }
    ARC.docs = ARC.docs.filter(function (d) { return d.id !== md.id && d.parent_id !== md.id; });
    arcModalClose(); toast('حُذفت الوثيقة من الأرشيف');
    go('#/archive');
  }

  /* ----- محضر الاجتماع ----- */
  function arcMinBlank() {
    return { title: '', mtype: ARC_MTYPES[0], date: todayISO(), time: '', place: '', chair: '', recorder: arcMyName(), people: [], guests: '', items: [{ t: '', d: '' }], decisions: [], note: '' };
  }
  function arcRenderMinutes(id) {
    var minCat = arcCatKey('minutes'), d = id === 'new' ? null : arcDoc(id);
    if (id !== 'new' && !d) { toast('المحضر غير موجود أو ليست لديك صلاحية عرضه', true); return go('#/archive'); }
    if (id === 'new' && !(minCat && arcCan(minCat, 'add'))) return go('#/archive');
    if (!ARC.mf || ARC.mf.id !== id) {
      var m = d ? d.meta || {} : {};
      ARC.mf = { id: id, f: d ? Object.assign(arcMinBlank(), m, { title: d.title, date: d.doc_date || '', note: d.note || '', people: (m.people || []).slice(), items: (m.items || []).map(function (x) { return Object.assign({}, x); }), decisions: (m.decisions || []).map(function (x) { return Object.assign({}, x); }) }) : arcMinBlank() };
    }
    var f = ARC.mf.f, edit = !d || arcCanEdit(d), c = d ? arcCat(d.category_id) : minCat, approver = arcCan(c, 'approve');
    var st = d ? d.status : 'draft', steps = [['draft', 'مسودة'], ['pending', 'بانتظار الاعتماد'], ['approved', 'معتمد ومؤرشف']], si = steps.map(function (s) { return s[0]; }).indexOf(st);
    var ro = edit ? '' : ' disabled';
    var inp = function (k, v, attrs) { return '<input class="arc-in" data-mf="' + k + '" value="' + esc(v == null ? '' : v) + '"' + ro + ' ' + (attrs || '') + '>'; };
    var staffList = '<datalist id="arc-staff-all">' + (S.teachers || []).filter(function (t) { return !t.not_staff; }).map(function (t) { return '<option value="' + esc(t.name) + '">'; }).join('') + '</datalist>';
    var people = f.people || [];
    var grp = function (k, label) { var l = people.filter(function (p) { return (p.st || 'present') === k; }); return '<div class="arc-pg-g"><b>' + label + ' (' + l.length + ')</b>' + (l.length ? l.map(function (p) { return '<span>' + esc(p.name) + '</span>'; }).join('') : '<span class="arc-mute">—</span>') + '</div>'; };
    var items = (f.items || []).map(function (x, i) {
      return '<div class="arc-item"><span class="arc-num">' + (i + 1) + '</span><div class="arc-item-b">' + '<input class="arc-in" data-mfi="items.' + i + '.t" value="' + esc(x.t || '') + '" placeholder="عنوان البند"' + ro + '>' +
        '<textarea class="arc-in" rows="2" data-mfi="items.' + i + '.d" placeholder="النقاش"' + ro + '>' + esc(x.d || '') + '</textarea></div>' +
        (edit ? '<div class="arc-item-a"><button type="button" class="arc-ib sm" data-arc-mv="items.' + i + '.-1" aria-label="نقل للأعلى"' + (i ? '' : ' disabled') + '>' + arcIcon('up', 15) + '</button><button type="button" class="arc-ib sm" data-arc-mv="items.' + i + '.1" aria-label="نقل للأسفل"' + (i < f.items.length - 1 ? '' : ' disabled') + '>' + arcIcon('down', 15) + '</button><button type="button" class="arc-ib sm" data-arc-rm="items.' + i + '" aria-label="حذف البند">' + arcIcon('trash', 15) + '</button></div>' : '') + '</div>';
    }).join('');
    var decs = (f.decisions || []).map(function (x, i) {
      return '<tr><td class="c">' + (i + 1) + '</td><td><textarea class="arc-in" rows="1" data-mfi="decisions.' + i + '.t" placeholder="نص القرار"' + ro + '>' + esc(x.t || '') + '</textarea></td>' +
        '<td><input class="arc-in" list="arc-staff-all" data-mfi="decisions.' + i + '.who" value="' + esc(x.who || '') + '" placeholder="المسؤول"' + ro + '></td>' +
        '<td><input class="arc-in" type="date" data-mfi="decisions.' + i + '.due" value="' + esc(x.due || '') + '"' + ro + '></td>' +
        '<td><select class="arc-in" data-mfi="decisions.' + i + '.st"' + ro + '>' + ARC_DST.map(function (s) { return '<option value="' + s[0] + '"' + ((x.st || 'todo') === s[0] ? ' selected' : '') + '>' + s[1] + '</option>'; }).join('') + '</select></td>' +
        '<td>' + (edit ? '<button type="button" class="arc-ib sm" data-arc-rm="decisions.' + i + '" aria-label="حذف القرار">' + arcIcon('trash', 15) + '</button>' : '') + '</td></tr>';
    }).join('');
    var kids = d ? ARC.docs.filter(function (x) { return x.parent_id === d.id && x.file_ok; }) : [];
    var acts = '';
    if (edit) {
      acts += '<button type="button" class="arc-btn sec" data-arc-msave="draft">' + arcIcon('check', 18) + 'حفظ مسودة</button>';
      if (!approver && st !== 'pending') acts += '<button type="button" class="arc-btn sec gold" data-arc-msave="pending">' + arcIcon('send', 18) + 'إرسال للاعتماد</button>';
    }
    if (d) acts += '<button type="button" class="arc-btn sec" data-arc-print="' + d.id + '">' + arcIcon('print', 18) + 'معاينة الطباعة</button>';
    if (edit && approver) acts += '<button type="button" class="arc-btn pri" data-arc-msave="approved">' + arcIcon('lock', 18) + 'اعتماد وأرشفة</button>';
    app.innerHTML = '<div class="arc arc-min">' + staffList +
      '<header class="arc-head"><div><button type="button" class="arc-back" data-arc-back>' + arcIcon('chevron', 16) + 'الأرشيف</button><span class="arc-eye">محاضر الاجتماعات' + (d ? ' · ' + esc(d.code) : '') + '</span><h1>' + (d ? esc(d.title) : 'محضر اجتماع جديد') + '</h1></div>' +
        (st === 'approved' ? arcLockBadge(false) : '') + '</header>' +
      '<ol class="arc-steps">' + steps.map(function (s, i) { return '<li class="' + (i < si ? 'done' : i === si ? 'on' : '') + '"><b>' + (i < si ? '✓' : i + 1) + '</b>' + s[1] + '</li>'; }).join('') + '</ol>' +
      (st === 'approved' ? '<div class="arc-note">' + arcIcon('lock', 16) + 'اعتُمد هذا المحضر' + (d.approved_name ? ' من ' + esc(d.approved_name) : '') + ' في ' + esc(arcWhen(d.approved_at)) + '، وصار نسخة ثابتة للقراءة فقط.</div>' :
        !edit ? '<div class="arc-note">' + arcIcon('eye', 16) + 'عرض فقط: التعديل لصاحب المحضر ولمن له الاعتماد.</div>' : '') +
      '<section class="arc-card2"><h2>بيانات الاجتماع</h2><div class="arc-form three">' +
        arcField('عنوان الاجتماع', inp('title', f.title, 'placeholder="مثل: اجتماع الهيئة التدريسية الرابع"'), 'full') +
        arcField('نوع الاجتماع', '<select class="arc-in" data-mf="mtype"' + ro + '>' + ARC_MTYPES.concat(ARC_MTYPES.indexOf(f.mtype) < 0 && f.mtype ? [f.mtype] : []).map(function (t) { return '<option' + (f.mtype === t ? ' selected' : '') + '>' + esc(t) + '</option>'; }).join('') + '</select>') +
        arcField('التاريخ', inp('date', f.date, 'type="date"')) + arcField('الوقت', inp('time', f.time, 'type="time"')) +
        arcField('المكان', inp('place', f.place, 'placeholder="مثل: قاعة الاجتماعات"')) +
        arcField('رئيس الاجتماع', inp('chair', f.chair, 'list="arc-staff-all"')) + arcField('المقرِّر', inp('recorder', f.recorder, 'list="arc-staff-all"')) +
      '</div></section>' +
      '<section class="arc-card2"><h2>الحضور</h2>' + (edit ? arcPeoplePick(people, true) : '<div class="arc-pgroups">' + grp('present', 'الحاضرون') + grp('absent', 'الغائبون') + grp('excused', 'المعتذرون') + '</div>') +
        arcField('حضور من خارج العاملين <em>اختياري</em>', inp('guests', f.guests, 'placeholder="مثل: ممثل أولياء الأمور، مندوب المديرية"'), 'full mt') + '</section>' +
      '<section class="arc-card2"><div class="arc-card2-h"><h2>جدول الأعمال</h2>' + (edit ? '<button type="button" class="arc-btn sec small" data-arc-addrow="items">' + arcIcon('plus', 16) + 'إضافة بند</button>' : '') + '</div>' + (items || '<p class="arc-mute">لا بنود.</p>') + '</section>' +
      '<section class="arc-card2"><div class="arc-card2-h"><h2>القرارات والتكليفات</h2>' + (edit ? '<button type="button" class="arc-btn sec small" data-arc-addrow="decisions">' + arcIcon('plus', 16) + 'إضافة قرار</button>' : '') + '</div>' +
        (decs ? '<div class="arc-tw"><table class="arc-tbl arc-dec"><thead><tr><th>م</th><th>القرار</th><th>المسؤول</th><th>موعد التنفيذ</th><th>الحالة</th><th></th></tr></thead><tbody>' + decs + '</tbody></table></div>' : '<p class="arc-mute">لا قرارات بعد.</p>') + '</section>' +
      '<section class="arc-card2"><div class="arc-card2-h"><h2>المرفقات</h2>' + (d && edit ? '<button type="button" class="arc-btn sec small" data-arc-attach="' + d.id + '">' + arcIcon('upload', 16) + 'إرفاق ملف</button>' : '') + '</div>' +
        (kids.length ? '<div class="arc-kids">' + kids.map(function (k) { return '<button type="button" data-arc-dl="' + k.id + '">' + arcIcon('file', 15) + esc(k.file_name || k.title) + '</button>'; }).join('') + '</div>' : '<p class="arc-mute">' + (d ? 'لا مرفقات.' : 'احفظ المسودة أولًا ثم أرفق الملفات.') + '</p>') + '</section>' +
      '<div class="arc-minbar">' + acts + '</div></div>';
  }
  function arcMinGrab() {
    var f = ARC.mf && ARC.mf.f; if (!f) return;
    Array.prototype.forEach.call(app.querySelectorAll('[data-mf]'), function (el) { f[el.getAttribute('data-mf')] = el.value; });
    Array.prototype.forEach.call(app.querySelectorAll('[data-mfi]'), function (el) {
      var p = el.getAttribute('data-mfi').split('.'), row = (f[p[0]] || [])[+p[1]]; if (row) row[p[2]] = el.value;
    });
    Array.prototype.forEach.call(app.querySelectorAll('[data-arc-pst]'), function (el) { var p = f.people[+el.getAttribute('data-arc-pst')]; if (p) p.st = el.value; });
  }
  async function arcMinSave(status) {
    arcMinGrab();
    var mf = ARC.mf, f = mf.f, d = mf.id === 'new' ? null : arcDoc(mf.id), c = d ? arcCat(d.category_id) : arcCatKey('minutes');
    if (!String(f.title || '').trim()) return toast('اكتب عنوان الاجتماع', true);
    if (!f.date) return toast('اختر تاريخ الاجتماع', true);
    f.items = (f.items || []).filter(function (x) { return String(x.t || '').trim() || String(x.d || '').trim(); });
    f.decisions = (f.decisions || []).filter(function (x) { return String(x.t || '').trim(); });
    if (status === 'approved' && !confirm('اعتماد المحضر وأرشفته؟ يصبح بعدها نسخة ثابتة لا تُعدَّل.')) return;
    var meta = { mtype: f.mtype, time: f.time, place: f.place, chair: f.chair, recorder: f.recorder, people: f.people, guests: f.guests, items: f.items, decisions: f.decisions };
    var row = { title: f.title.trim(), doc_date: f.date, meta: meta, status: status,
      attendees: (f.people || []).filter(function (p) { return p.id && (p.st || 'present') === 'present'; }).map(function (p) { return p.id; }) };
    if (ARC.sending) return; ARC.sending = true;
    var r = d ? await sb.from('archive_docs').update(row).eq('id', d.id).select(ARC_COLS).single()
      : await sb.from('archive_docs').insert(Object.assign(row, { category_id: c.id, kind: 'minutes' })).select(ARC_COLS).single();
    ARC.sending = false;
    if (r.error) return fail(r.error);
    if (d) ARC.docs = ARC.docs.map(function (x) { return x.id === d.id ? r.data : x; }); else ARC.docs.unshift(r.data);
    delete ARC.log[r.data.id];
    ARC.mf = null;
    toast(status === 'approved' ? 'اعتُمد المحضر وأُرشف برقم ' + r.data.code : status === 'pending' ? 'أُرسل المحضر للاعتماد' : 'حُفظت المسودة');
    if (!d) return go('#/archive/minutes/' + r.data.id);
    render();
  }
  // ورقة المحضر المطبوعة (من buildCurrentSheet)
  function buildArcMinutesSheet(d) {
    var m = d.meta || {}, n = 4, people = m.people || [];
    var names = function (k) { return people.filter(function (p) { return (p.st || 'present') === k; }).map(function (p) { return esc(p.name); }); };
    var head = reportHead('محضر اجتماع', [['الرقم الأرشيفي', d.code], ['التاريخ', dmy(d.doc_date)], ['الوقت', m.time || ''], ['المكان', m.place || '']], { noIssueDate: true }).replace(/^<img class="wm"[^>]*>/, '');
    var sec = function (t) { return '<tr><td class="bf-sec" style="background:var(--navy);color:#fff" colspan="' + n + '">' + t + '</td></tr>'; };
    var kv = function (a, b, c2, d2) { return '<tr><th style="width:18%">' + a + '</th><td style="width:32%">' + (b || '—') + '</td><th style="width:18%">' + c2 + '</th><td>' + (d2 || '—') + '</td></tr>'; };
    var listRow = function (label, arr) { return '<tr><th>' + label + ' (' + arr.length + ')</th><td colspan="3">' + (arr.length ? arr.join('، ') : '—') + '</td></tr>'; };
    var body = sec('بيانات الاجتماع') + '<tr><th>عنوان الاجتماع</th><td colspan="3"><b>' + esc(d.title) + '</b></td></tr>' +
      kv('نوع الاجتماع', esc(m.mtype || ''), 'رئيس الاجتماع', esc(m.chair || '')) + kv('المقرِّر', esc(m.recorder || ''), 'التاريخ', dmy(d.doc_date) + (m.time ? ' — ' + esc(m.time) : '')) +
      sec('الحضور') + listRow('الحاضرون', names('present')) + listRow('الغائبون', names('absent')) + listRow('المعتذرون', names('excused')) +
      (m.guests ? '<tr><th>من خارج العاملين</th><td colspan="3">' + esc(m.guests) + '</td></tr>' : '') +
      sec('جدول الأعمال') + ((m.items || []).length ? '<tr><th class="c">م</th><th>البند</th><th colspan="2">النقاش</th></tr>' + m.items.map(function (x, i) { return '<tr><td class="c">' + (i + 1) + '</td><td><b>' + esc(x.t || '') + '</b></td><td colspan="2" style="white-space:pre-wrap">' + esc(x.d || '') + '</td></tr>'; }).join('') : '<tr><td colspan="4" class="c">—</td></tr>') +
      sec('القرارات والتكليفات') + ((m.decisions || []).length ? '<tr><th class="c">م</th><th>القرار</th><th>المسؤول</th><th>موعد التنفيذ</th></tr>' + m.decisions.map(function (x, i) { return '<tr><td class="c">' + (i + 1) + '</td><td style="white-space:pre-wrap">' + esc(x.t || '') + '</td><td>' + esc(x.who || '') + '</td><td class="c">' + (x.due ? dmy(x.due) : '—') + '</td></tr>'; }).join('') : '<tr><td colspan="4" class="c">—</td></tr>');
    sheet.className = 'ls';
    sheet.removeAttribute('data-fit');
    sheet.style.fontSize = '';
    sheet.innerHTML = '<img class="wm" src="' + REPORT.logo + '" alt="">' +
      '<table class="rz"><thead><tr><td class="pg-space" colspan="' + n + '"></td></tr><tr><td class="ls-head" colspan="' + n + '">' + head + '</td></tr></thead><tbody>' + body + '</tbody>' +
      '<tfoot><tr><td class="pg-space" colspan="' + n + '"></td></tr></tfoot></table>' +
      reportSigns([['رئيس الاجتماع', m.chair || ''], ['المقرِّر', m.recorder || ''], [principalTitle(), principalName()]]);
  }

  /* ----- إدارة التصنيفات والصلاحيات (مدير النظام) ----- */
  function arcRenderSettings() {
    if (!ARC.set) ARC.set = { list: ARC.cats.map(function (c) { return JSON.parse(JSON.stringify(c)); }) };
    var list = ARC.set.list;
    app.innerHTML = '<div class="arc">' +
      '<header class="arc-head"><div><button type="button" class="arc-back" data-arc-back>' + arcIcon('chevron', 16) + 'الأرشيف</button><span class="arc-eye">الأرشيف</span><h1>التصنيفات والصلاحيات</h1><p>لكل تصنيف: من يعرض وثائقه، ومن يضيف إليه، ومن يعتمد المحاضر، ومن يحذف. مدير النظام له كل شيء دائمًا.</p></div>' +
        '<div class="arc-head-acts"><button type="button" class="arc-btn pri" data-arc-newcat>' + arcIcon('plus', 18) + 'تصنيف جديد</button></div></header>' +
      list.map(function (c, i) {
        var n = ARC.docs.filter(function (d) { return d.category_id === c.id && !d.parent_id; }).length;
        return '<section class="arc-card2 arc-cs' + (c.active ? '' : ' off') + '" data-arc-ci="' + i + '"><div class="arc-cs-h"><span class="arc-ci big" style="color:' + esc(c.color) + ';background:' + esc(arcTint(c.color)) + '">' + arcIcon(c.icon, 22) + '</span>' +
          '<input class="arc-in arc-cs-name" data-cs="name" value="' + esc(c.name) + '" placeholder="اسم التصنيف" aria-label="اسم التصنيف"><span class="arc-mute">' + (c.id ? n + ' وثيقة' : 'جديد') + '</span>' +
          '<label class="arc-sw"><input type="checkbox" data-cs="active"' + (c.active ? ' checked' : '') + '><span>مفعّل</span></label></div>' +
          '<div class="arc-cs-row"><div><span class="arc-lbl">الأيقونة</span><div class="arc-icons">' + ARC_ICONS.map(function (x) { return '<button type="button" class="' + (c.icon === x[0] ? 'on' : '') + '" data-arc-csicon="' + x[0] + '" title="' + x[1] + '" aria-label="' + x[1] + '">' + arcIcon(x[0], 18) + '</button>'; }).join('') + '</div></div>' +
          '<div><span class="arc-lbl">اللون</span><div class="arc-colors">' + ARC_COLORS.map(function (x) { return '<button type="button" class="' + (c.color === x ? 'on' : '') + '" style="background:' + x + '" data-arc-cscolor="' + x + '" aria-label="لون ' + x + '"></button>'; }).join('') + '</div></div>' +
          '<div><span class="arc-lbl">الترتيب</span><input class="arc-in arc-sort" type="number" data-cs="sort" value="' + (c.sort || 0) + '"></div></div>' +
          '<div class="arc-tw"><table class="arc-tbl arc-perm"><thead><tr><th>الدور</th>' + ARC_ACTS.map(function (a) { return '<th>' + a[1] + '</th>'; }).join('') + '</tr></thead><tbody>' +
            ARC_ROLES.map(function (r) { return '<tr><td>' + r[1] + '</td>' + ARC_ACTS.map(function (a) { var on = ((c.perms || {})[a[0]] || []).indexOf(r[0]) > -1; return '<td class="c"><input type="checkbox" data-arc-perm="' + a[0] + '|' + r[0] + '"' + (on ? ' checked' : '') + ' aria-label="' + r[1] + ' — ' + a[1] + '"></td>'; }).join('') + '</tr>'; }).join('') +
          '</tbody></table></div>' +
          '<label class="arc-sw"><input type="checkbox" data-cs="attendees_only"' + (c.attendees_only ? ' checked' : '') + '><span>يرى المحضر من حضره فقط (من له «العرض» وحده لا يرى إلا ما كان من حاضريه)</span></label>' +
          '<div class="arc-cs-f"><button type="button" class="arc-btn pri small" data-arc-cssave="' + i + '">' + arcIcon('check', 16) + 'حفظ</button>' + (!c.id ? '<button type="button" class="arc-btn sec small" data-arc-csdrop="' + i + '">إلغاء</button>' : '') + '</div></section>';
      }).join('') + '<p class="arc-mute">«الإضافة» و«الاعتماد» تشملان العرض. الحذف إخفاء بسبب يبقى في السجل، والتصنيف المعطَّل لا يُضاف إليه ويبقى أرشيفه ظاهرًا.</p></div>';
  }
  function arcCsGrab(i) {
    var c = ARC.set.list[i], box = app.querySelector('[data-arc-ci="' + i + '"]'); if (!c || !box) return c;
    Array.prototype.forEach.call(box.querySelectorAll('[data-cs]'), function (el) { var k = el.getAttribute('data-cs'); c[k] = el.type === 'checkbox' ? el.checked : k === 'sort' ? Number(el.value) || 0 : el.value; });
    var p = { view: [], add: [], approve: [], 'delete': [] };
    Array.prototype.forEach.call(box.querySelectorAll('[data-arc-perm]'), function (el) { if (el.checked) { var x = el.getAttribute('data-arc-perm').split('|'); p[x[0]].push(x[1]); } });
    c.perms = p;
    return c;
  }
  function arcCsGrabAll() { (ARC.set.list || []).forEach(function (c, i) { arcCsGrab(i); }); }
  async function arcCsSave(i) {
    var c = arcCsGrab(i);
    if (!String(c.name || '').trim()) return toast('اكتب اسم التصنيف', true);
    var row = { name: c.name.trim(), icon: c.icon, color: c.color, sort: c.sort || 0, active: !!c.active, attendees_only: !!c.attendees_only, perms: c.perms };
    var r = c.id ? await sb.from('archive_categories').update(row).eq('id', c.id).select().single() : await sb.from('archive_categories').insert(row).select().single();
    if (r.error) return fail(r.error);
    ARC.set.list[i] = JSON.parse(JSON.stringify(r.data));
    var k = ARC.cats.map(function (x) { return x.id; }).indexOf(r.data.id);
    if (k > -1) ARC.cats[k] = r.data; else ARC.cats.push(r.data);
    ARC.cats.sort(function (a, b) { return (a.sort || 0) - (b.sort || 0); });
    toast('حُفظ التصنيف «' + r.data.name + '»');
    renderSide(); render();
  }

  /* ----- الأحداث ----- */
  // فتح اللوحة وإغلاقها بلا تغيير الصفحة (تغيير العنوان المعتاد يعيد الصفحة إلى أعلاها)
  function arcStay(h) { history.replaceState(null, '', h); render(); }
  function arcOn() { return /^#\/archive/.test(location.hash); }
  document.addEventListener('click', async function (e) {
    if (!e.target.closest) return;
    var el, u = arcUi();
    // في أي شاشة: النوافذ، وضع الأرشفة، زر «أرشفة» بجانب الطباعة
    if (e.target.closest('[data-arc-disarm]')) return arcArm(false);
    if ((el = e.target.closest('[data-arc-via]'))) {
      var btn = document.querySelector(el.getAttribute('data-arc-via'));
      if (!btn) return;
      arcArm(true); btn.click();
      return;
    }
    if (document.getElementById('arc-modal') && e.target.closest('#arc-modal')) {
      // الإغلاق: زر الإغلاق أو الضغط على الخلفية نفسها (لا على ما داخل النافذة)
      if ((el = e.target.closest('[data-arc-mclose]')) && !(el.classList.contains('arc-ov') && e.target !== el)) {
        if (ARC.sending) return;
        return arcModalClose();
      }
      if (e.target.closest('[data-arc-snapsave]')) return arcSnapSave();
      if (e.target.closest('[data-arc-upsave]')) return arcUploadSave();
      if (e.target.closest('[data-arc-delok]')) return arcDeleteDoc();
      if ((el = e.target.closest('[data-arc-goto]'))) { var gid = el.getAttribute('data-arc-goto'); arcModalClose(); return go('#/archive/' + gid); }
      if ((el = e.target.closest('[data-arc-prm]'))) { arcGrab(); ARC.modal.f.people.splice(+el.getAttribute('data-arc-prm'), 1); return arcModalRender(); }
      return;
    }
    if (!arcOn()) return;
    if (e.target.closest('[data-arc-reload]')) { ARC.loaded = false; return render(); }
    if ((el = e.target.closest('[data-arc-close]'))) {
      if (el.classList.contains('arc-layer') && e.target !== el) return;
      return arcStay('#/archive');
    }
    if (e.target.closest('[data-arc-back]')) { ARC.mf = null; ARC.set = null; return go('#/archive'); }
    if ((el = e.target.closest('[data-arc-cat]'))) { u.cat = el.getAttribute('data-arc-cat'); u.lim = 40; return render(); }
    if ((el = e.target.closest('[data-arc-f]'))) { u[el.getAttribute('data-arc-f')] = el.getAttribute('data-v'); u.lim = 40; return render(); }
    if ((el = e.target.closest('[data-arc-view]'))) { u.view = el.getAttribute('data-arc-view'); return render(); }
    if (e.target.closest('[data-arc-clear]')) { Object.assign(u, { cat: '', q: '', year: '', month: '', type: '', status: '' }); return render(); }
    if (e.target.closest('[data-arc-more]')) { u.lim += 40; return render(); }
    if (e.target.closest('[data-arc-settings]')) { ARC.set = null; return go('#/archive/settings'); }
    if (e.target.closest('[data-arc-arm]')) { arcArm(true); return toast('افتح التقرير المطلوب واضغط زر الطباعة فيه'); }
    if (e.target.closest('[data-arc-upload]')) {
      var ac = arcAddCats(); if (!ac.length) return;
      var cur = u.cat && ac.filter(function (c) { return c.id === u.cat; })[0];
      ARC.modal = { type: 'upload', f: { cat: (cur || ac[0]).id, title: '', date: todayISO(), period: todayISO().slice(0, 7), tags: '', note: '', dir: 'in', people: [] }, file: null };
      return arcModalRender();
    }
    if (e.target.closest('[data-arc-newmin]')) { ARC.mf = null; return go('#/archive/minutes/new'); }
    if ((el = e.target.closest('[data-arc-minopen]'))) { ARC.mf = null; return go('#/archive/minutes/' + el.getAttribute('data-arc-minopen')); }
    if ((el = e.target.closest('[data-arc-dl]'))) { e.stopPropagation(); var dd = arcDoc(el.getAttribute('data-arc-dl')); return dd && arcDownload(dd); }
    if ((el = e.target.closest('[data-arc-print]'))) {
      e.stopPropagation(); var pd = arcDoc(el.getAttribute('data-arc-print')); if (!pd) return;
      if (pd.kind === 'minutes' && ARC.mf && ARC.mf.id === pd.id && arcCanEdit(pd)) { arcMinGrab(); pd = Object.assign({}, pd, { title: ARC.mf.f.title, doc_date: ARC.mf.f.date, meta: Object.assign({}, pd.meta, ARC.mf.f) }); }
      return arcPrintDoc(pd);
    }
    if ((el = e.target.closest('[data-arc-link]'))) {
      var link = location.origin + location.pathname + '#/archive/' + el.getAttribute('data-arc-link');
      try { await navigator.clipboard.writeText(link); toast('نُسخ رابط الوثيقة'); } catch (x) { prompt('انسخ الرابط:', link); }
      return;
    }
    if ((el = e.target.closest('[data-arc-del]'))) { ARC.modal = { type: 'del', id: el.getAttribute('data-arc-del'), f: {} }; return arcModalRender(); }
    if ((el = e.target.closest('[data-arc-open]'))) { return arcStay('#/archive/' + el.getAttribute('data-arc-open')); }
    // المحضر
    if ((el = e.target.closest('[data-arc-msave]'))) return arcMinSave(el.getAttribute('data-arc-msave'));
    if ((el = e.target.closest('[data-arc-addrow]'))) { arcMinGrab(); var k = el.getAttribute('data-arc-addrow'); (ARC.mf.f[k] = ARC.mf.f[k] || []).push(k === 'items' ? { t: '', d: '' } : { t: '', who: '', due: '', st: 'todo' }); return render(); }
    if ((el = e.target.closest('[data-arc-rm]')) && ARC.mf) { arcMinGrab(); var rp = el.getAttribute('data-arc-rm').split('.'); ARC.mf.f[rp[0]].splice(+rp[1], 1); return render(); }
    if ((el = e.target.closest('[data-arc-mv]'))) { arcMinGrab(); var mp = el.getAttribute('data-arc-mv').split('.'), arr = ARC.mf.f[mp[0]], a = +mp[1], b = a + +mp[2]; if (arr[b]) { var tmp = arr[a]; arr[a] = arr[b]; arr[b] = tmp; } return render(); }
    if ((el = e.target.closest('[data-arc-prm]')) && ARC.mf) { arcMinGrab(); ARC.mf.f.people.splice(+el.getAttribute('data-arc-prm'), 1); return render(); }
    if ((el = e.target.closest('[data-arc-attach]'))) { ARC.modal = { type: 'upload', parent: el.getAttribute('data-arc-attach'), f: { note: '' }, file: null }; return arcModalRender(); }
    // التصنيفات
    if (e.target.closest('[data-arc-newcat]')) { arcCsGrabAll(); ARC.set.list.push({ id: null, name: '', icon: 'folder', color: ARC_COLORS[5], sort: 100, active: true, attendees_only: false, perms: { view: ['manager'], add: [], approve: [], 'delete': [] } }); render(); var ins = app.querySelectorAll('.arc-cs-name'); if (ins.length) ins[ins.length - 1].focus(); return; }
    if ((el = e.target.closest('[data-arc-csdrop]'))) { arcCsGrabAll(); ARC.set.list.splice(+el.getAttribute('data-arc-csdrop'), 1); return render(); }
    if ((el = e.target.closest('[data-arc-csicon]')) || (el = e.target.closest('[data-arc-cscolor]'))) {
      arcCsGrabAll(); var ci = +el.closest('[data-arc-ci]').getAttribute('data-arc-ci');
      if (el.hasAttribute('data-arc-csicon')) ARC.set.list[ci].icon = el.getAttribute('data-arc-csicon'); else ARC.set.list[ci].color = el.getAttribute('data-arc-cscolor');
      return render();
    }
    if ((el = e.target.closest('[data-arc-cssave]'))) { arcCsGrabAll(); return arcCsSave(+el.getAttribute('data-arc-cssave')); }
  });
  document.addEventListener('change', function (e) {
    var t = e.target;
    if (t.closest && t.closest('#arc-modal')) {
      if (t.hasAttribute('data-arc-file')) { if (t.files && t.files[0]) { arcGrab(); ARC.modal.file = t.files[0]; if (!ARC.modal.parent && !String(ARC.modal.f.title || '').trim()) ARC.modal.f.title = t.files[0].name.replace(/\.[^.]+$/, ''); arcModalRender(); } return; }
      if (t.hasAttribute('data-arc-recat')) { arcGrab(); return arcModalRender(); }
      return;
    }
    if (!arcOn()) return;
    var u = arcUi();
    if (t.id === 'arc-year') { u.year = t.value; u.lim = 40; return render(); }
    if (t.id === 'arc-month') { u.month = t.value; u.lim = 40; return render(); }
    if (t.hasAttribute('data-arc-pst') && ARC.mf) { arcMinGrab(); return render(); }
    if (t.hasAttribute('data-arc-padd') && ARC.mf && arcPickKnown(t.value)) { arcMinGrab(); if (arcAddPerson(ARC.mf.f.people, t.value, true)) render(); return; }
    if (t.hasAttribute('data-arc-refile')) {
      var d = arcDoc(t.getAttribute('data-arc-refile')), file = t.files && t.files[0]; if (!d || !file) return;
      toast('جارٍ رفع الملف…');
      arcPutFile(d, file).then(function (ok) { toast(ok ? 'اكتمل رفع الملف' : 'تعذّر رفع الملف', !ok); render(); });
    }
  });
  document.addEventListener('keydown', function (e) {
    var t = e.target;
    if (e.key === 'Enter' && t.hasAttribute && t.hasAttribute('data-arc-padd')) {
      e.preventDefault();
      if (t.closest('#arc-modal')) { arcGrab(); if (arcAddPerson(ARC.modal.f.people = ARC.modal.f.people || [], t.value, false)) arcModalRender(); var n = document.querySelector('#arc-modal [data-arc-padd]'); if (n) n.focus(); return; }
      if (ARC.mf) { arcMinGrab(); if (arcAddPerson(ARC.mf.f.people, t.value, true)) { render(); var m = app.querySelector('[data-arc-padd]'); if (m) m.focus(); } }
      return;
    }
    if (e.key === 'Escape') {
      if (ARC.modal && !ARC.sending) return arcModalClose();
      if (arcOn() && /^#\/archive\/[0-9a-f-]{36}$/.test(location.hash)) arcStay('#/archive');
    }
  });
  document.addEventListener('input', function (e) {
    var t = e.target;
    if (t.closest && t.closest('#arc-modal') && t.hasAttribute('data-arc-padd')) {
      // اختيار اسم من القائمة المنسدلة
      if (arcPickKnown(t.value)) { arcGrab(); if (arcAddPerson(ARC.modal.f.people = ARC.modal.f.people || [], t.value, false)) arcModalRender(); }
      return;
    }
    if (arcOn() && ARC.mf && t.hasAttribute && t.hasAttribute('data-arc-padd')) {
      if (arcPickKnown(t.value)) {
        arcMinGrab(); if (arcAddPerson(ARC.mf.f.people, t.value, true)) { render(); var pi = app.querySelector('[data-arc-padd]'); if (pi) pi.focus(); }
      }
      return;
    }
    if (!arcOn() || t.id !== 'arc-q') return;
    var u = arcUi(), pos = t.selectionStart;
    u.q = t.value; u.lim = 40; render();
    var q = document.getElementById('arc-q'); if (q) { q.focus(); try { q.setSelectionRange(pos, pos); } catch (x) {} }
  });
  // سحب ملف وإفلاته في نافذة الرفع
  document.addEventListener('dragover', function (e) { var z = e.target.closest && e.target.closest('[data-arc-drop]'); if (z) { e.preventDefault(); z.classList.add('over'); } });
  document.addEventListener('dragleave', function (e) { var z = e.target.closest && e.target.closest('[data-arc-drop]'); if (z) z.classList.remove('over'); });
  document.addEventListener('drop', function (e) {
    var z = e.target.closest && e.target.closest('[data-arc-drop]'); if (!z || !ARC.modal) return;
    e.preventDefault();
    var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0]; if (!f) return;
    arcGrab(); ARC.modal.file = f;
    if (!ARC.modal.parent && !String(ARC.modal.f.title || '').trim()) ARC.modal.f.title = f.name.replace(/\.[^.]+$/, '');
    arcModalRender();
  });
