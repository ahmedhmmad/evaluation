'use strict';
  /* ---------- مراكز العمل: الشاشات المتقاربة تحت بند واحد بتبويبات ----------
     كل مركز يضم شاشات قائمة بمساراتها ومفاتيح صلاحياتها كما هي، فلا تتغير الصلاحيات الممنوحة؛ يتغير العرض فقط:
     بند واحد في القائمة الجانبية يفتح أول شاشة متاحة منه، وشريط تبويبات أعلى كل شاشة منه يظهر منه ما يحق للمستخدم.
     المركز الذي لا يتاح منه للمستخدم إلا شاشة واحدة يظهر باسم تلك الشاشة نفسها. يعمل في القالبين (الكلاسيكي والحديث). */
  // [المفتاح، الاسم، أيقونة القائمة، الشاشات بترتيب التبويبات]
  var HUBS = [
    ['hub-students', 'الطلاب', 'students', ['students', 'classes', 'affairs', 'discipline', 'exits', 'mystudents']],
    ['hub-forms', 'النماذج', 'forms', ['forms']],
    ['hub-people', 'المعلمون والإشراف', 'teachers', ['teachers', 'visits', 'results', 'staff', 'papers']],
    ['hub-psych', 'الدعم النفسي', 'psych', ['psych']],
    ['hub-attend', 'الحضور والدوام', 'attendance', ['attendance', 'staffatt']],
    ['assess', 'الاختبارات والدرجات', 'assess', ['grades', 'examgrades', 'exams', 'toppers', 'gradestatus', 'quranstatus', 'gradecfg']],
    ['hub-org', 'التنظيم المدرسي', 'timetable', ['timetable', 'rooms', 'committees']],
    ['hub-transport', 'المواصلات', 'transport', ['transport']],
    ['hub-finance', 'المالية', 'payrun', ['payrun', 'payroll', 'orders', 'claims', 'finreport', 'custody']],
    ['hub-comm', 'التواصل', 'messages', ['messages', 'parents']],
    ['hub-docs', 'الوثائق', 'archive', ['archive', 'reports', 'monthly', 'signatures']],
    ['hub-settings', 'الإعدادات', 'admin', ['admin', 'audit', 'integrations']],
    ['hub-account', 'حسابي', 'mine', ['mine', 'papers']]
  ];
  // عناوين التبويبات التي تختلف عن اسم البند في القائمة
  var HUB_TAB_LABEL = { grades: 'رصد الدرجات' };
  // أوراق العمل: في «حسابي» لمن له حساب موظف، وإلا في «المعلمون والإشراف»
  function hubOfKey(k) {
    for (var i = 0; i < HUBS.length; i++) {
      if (k === 'papers' && (HUBS[i][0] === 'hub-account') !== !!S.myStaff) continue;
      if (HUBS[i][3].indexOf(k) > -1) return HUBS[i];
    }
    return null;
  }
  // الشاشات المتاحة للمستخدم من مركز: [مسار، مفتاح، عنوان التبويب] بترتيب التبويبات
  function hubTabs(hub, groups) {
    var have = {};
    (groups || navModel()).forEach(function (g) { g.items.forEach(function (it) { if (!have[it[1]]) have[it[1]] = it; }); });
    return hub[3].filter(function (k) { return have[k] && hubOfKey(k) === hub; }).map(function (k) { return [have[k][0], k, HUB_TAB_LABEL[k] || have[k][2]]; });
  }
  // مفتاح بند القائمة الذي تتبعه الشاشة الحالية
  function hubNavKey(k, groups) {
    var hub = hubOfKey(k);
    return hub && hubTabs(hub, groups).length > 1 ? hub[0] : k;
  }
  // القائمة الجانبية: الرئيسية، ثم المراكز بترتيبها، ثم ما لا ينتمي إلى مركز
  function hubCollapse(groups) {
    var lead = [], rest = [], seen = {};
    groups.forEach(function (g) {
      g.items.forEach(function (it) {
        if (seen[it[1]]) return;
        seen[it[1]] = 1;
        if (!hubOfKey(it[1])) (g.title ? rest : lead).push(it);
      });
    });
    var hubs = [];
    HUBS.forEach(function (hub) {
      var tabs = hubTabs(hub, groups);
      if (tabs.length === 1) hubs.push(tabs[0]);
      else if (tabs.length > 1) hubs.push([tabs[0][0], hub[0], hub[1], hub[2], tabs.some(function (t) { return t[1] === 'papers'; })]);
    });
    return [{ items: lead }, { title: lead.length ? 'مراكز العمل' : '', items: hubs.concat(rest) }];
  }
  function hubBar() {
    if (!S.ready || !S.uid) return '';
    var k = activeKey(), hub = hubOfKey(k);
    if (!hub) return '';
    var tabs = hubTabs(hub);
    if (tabs.length < 2) return '';
    return '<nav class="tabs hub-bar no-print" data-hub-bar aria-label="' + hub[1] + '">' + tabs.map(function (t) {
      return '<button type="button" data-hub-go="' + t[0] + '" data-ro-ok' + (t[1] === k ? ' class="on" aria-current="page"' : '') + '>' + t[2] + '</button>';
    }).join('') + '</nav>';
  }
  // كل شاشة تعيد بناء محتواها كاملًا؛ يُضاف الشريط في أولها بعد كل بناء
  new MutationObserver(function () {
    var cur = app.firstElementChild;
    if (cur && cur.hasAttribute('data-hub-bar')) return;
    var bar = hubBar();
    if (bar) app.insertAdjacentHTML('afterbegin', bar);
  }).observe(app, { childList: true });
  document.addEventListener('click', function (e) {
    var b = e.target.closest && e.target.closest('[data-hub-go]');
    if (b) go(b.getAttribute('data-hub-go'));
  });
