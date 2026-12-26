'use strict';
  /* ---------- النماذج: الأنواع الخمسة ونصوصها وطباعتها ----------
     الشاشة والسجل في js/forms.js، والجدول وحالاته في supabase/forms.sql. القيم الفارغة تُطبع خطوطًا منقّطة للتعبئة باليد. */

  // قيمة مُدخلة، أو خط منقّط
  function frmFill(v, size) { return v ? '<b class="fm-v">' + esc(v) + '</b>' : '<span class="fm-dots">' + '.'.repeat(size || 30) + '</span>'; }
  function frmDate(v) { return v ? dmy(v) : ''; }
  function frmP(t, cls) { return '<p' + (cls ? ' class="' + cls + '"' : '') + '>' + t + '</p>'; }
  function frmRow(list, cls) { return '<div class="fm-row' + (cls ? ' ' + cls : '') + '">' + list.map(function (x) { return '<div>' + x + '</div>'; }).join('') + '</div>'; }
  // الأسباب الكثيرة الأسطر تُدمج في فقرة، فلا تدفع التوقيع إلى صفحة ثانية
  function frmBox(v, lines) {
    var t = String(v || '').trim();
    if (t.split('\n').length > 8) t = t.replace(/\s*\n\s*/g, '؛ ');
    return '<div class="fm-box" style="min-height:' + lines * 1.9 + 'em">' + esc(t) + '</div>';
  }
  // نسخة من ورقة ذات نسختين: ترويسة صغيرة بالشعار
  function frmCopy(head, inner) { return '<div class="fm-copy"><div class="fm-head"><img src="' + REPORT.logo + '" alt=""><b>' + head + '</b></div>' + inner + '</div>'; }
  function frmTwice(one, cut) { return one + '<div class="fm-cut">' + cut + '</div>' + one; }
  // اسم ولي الأمر إن عُرف، ويبقى تحته سطر التوقيع
  function frmSigner(d) { return (d.guardian ? '<br>' + frmFill(d.guardian) : '') + '<br>' + frmFill('', 27); }

  var FRM_GUARDIAN = { k: 'guardian', label: 'اسم ولي الأمر', full: true };
  var FRM_GUARDIAN_COL = ['اسم ولي الأمر', 'guardian'];
  var FRM_PROCS = [['p_warnings', 'تنبيهات خطية متكررة.', 'تنبيهات خطية'], ['p_meeting', 'استدعاء ولي الأمر وعقد جلسات متابعة.', 'استدعاء ولي الأمر'],
    ['p_plan', 'وضع خطة تعديل سلوك لم يلتزم بها الطالب.', 'خطة تعديل سلوك'], ['p_suspensions', 'فصل مؤقت لعدة مرات سابقة.', 'فصل مؤقت سابق']];

  var FRM = { KINDS: {
    no_transfer: {
      tab: 'إقرار عدم النقل', title: 'إقرار وتعهد ولي أمر الطالب', log: 'سجل متابعة إقرارات وتعهدات أولياء الأمور', copies: 2, dateLabel: 'تاريخ الإصدار',
      statuses: ['بانتظار التوقيع', 'تم التوقيع', 'مرفوض'], statusLabel: 'حالة الإقرار', statusDateLabel: 'تاريخ التوقيع',
      fields: [FRM_GUARDIAN, { k: 'phone', label: 'رقم التواصل' }], cols: [FRM_GUARDIAN_COL, ['رقم التواصل', 'phone']],
      body: function (r, d) {
        var school = esc(schoolName());
        return frmTwice(frmCopy(school,
          '<h3>إقرار وتعهد ولي أمر الطالب</h3>' +
          frmP('أقرّ أنا ولي أمر الطالب/ة: ' + frmFill(r.student_name, 50)) +
          frmP('بأنني أتعهد بعدم نقل ابني/ابنتي من ' + school + ' إلى أي جهة تعليمية أخرى خلال العام الدراسي الحالي، وألتزم باستمرار تسجيله/ها ومتابعته/ها في الأكاديمية طوال العام الدراسي.') +
          frmP('كما أقرّ بأنه في حال نقل الطالب/ة إلى جهة أخرى خلال العام الدراسي، فلن يحق له/لها إعادة التسجيل في ' + school + '.') +
          frmP('وقد وقّعت على هذا الإقرار بكامل إرادتي والتزامي بما ورد فيه.') +
          frmRow(['اسم ولي الأمر: ' + frmFill(d.guardian, 40), 'التوقيع: ' + frmFill('', 27)])), '✂ ' + '- '.repeat(55));
      }
    },
    return_pledge: {
      tab: 'تعهد بعد الفصل', title: 'إقرار وتعهد', log: 'سجل متابعة إقرارات وتعهدات ما بعد الفصل', copies: 1, dateLabel: 'تاريخ الإصدار',
      statuses: ['تحت الملاحظة', 'ملتزم', 'إنذار نهائي', 'مخالف / فصل نهائي'], statusLabel: 'حالة الالتزام',
      fields: [FRM_GUARDIAN, { k: 'dismissal_date', label: 'تاريخ قرار الفصل', type: 'date' }, { k: 'return_date', label: 'تاريخ التعهد والعودة', type: 'date' },
        { k: 'reason', label: 'سبب المخالفة / السلوكيات', type: 'area', full: true, max: 1500 }],
      cols: [FRM_GUARDIAN_COL, ['تاريخ قرار الفصل', 'dismissal_date', true], ['تاريخ التعهد والعودة', 'return_date', true], ['سبب المخالفة / السلوكيات', 'reason']],
      body: function (r, d) {
        return frmP('العام الدراسي ' + esc(academicYear()), 'fm-meta') +
          frmRow(['ولي أمر الطالب: ' + frmFill(r.student_name, 40), 'من الصف: ' + frmFill(d.section_name, 20)]) +
          frmP('تود إدارة المدرسة إبلاغكم قرار قبول عودة الطالب إلى المقاعد الدراسية بعد الانقطاع عنها بقرار فصل من الإدارة نتيجة ما يقوم به الطالب من سلوكيات ومخالفات وعدم الالتزام والانضباط باللوائح المدرسية.') +
          frmP('وعلى ذلك فإن ولي أمر الطالب يتحمل المسؤولية كاملة.') +
          frmP('أتعهد بعدم عودة الطالب إلى السلوكيات والمخالفات السابقة ويلتزم بالانضباط باللوائح المدرسية. وفي حال تكرار هذه السلوكيات يحق للإدارة فصل الطالب بشكل نهائي ولا يحق له العودة مرة أخرى.') +
          frmRow(['توقيع ولي أمر الطالب' + frmSigner(d), 'توقيع الإدارة المدرسية<br>' + frmFill('', 27)], 'fm-signs') +
          frmP('التاريخ: ' + (d.return_date ? frmFill(frmDate(d.return_date)) : '____ / ____ / ____'));
      }
    },
    suspend_week: {
      tab: 'فصل لمدة أسبوع', title: 'قرار فصل طالب لمدة أسبوع', log: 'سجل قرارات فصل الطلاب', copies: 2, dateLabel: 'تاريخ القرار',
      statuses: ['قيد الانتظار', 'نعم', 'لا'], statusLabel: 'تم إبلاغ ولي الأمر؟',
      fields: [{ k: 'from_day', label: 'اعتبارًا من تاريخ', type: 'date', required: true }, { k: 'to_day', label: 'إلى (آخر يوم)', type: 'date', required: true },
        { k: 'reasons', label: 'أسباب القرار (المخالفات السلوكية)', type: 'area', full: true, max: 600, required: true }],
      cols: [['اعتبارًا من تاريخ', 'from_day', true], ['إلى', 'to_day', true], ['أسباب القرار', 'reasons']],
      body: function (r, d) {
        return frmTwice(frmCopy(esc(schoolName()) + '  |  العام الدراسي ' + esc(academicYear()),
          '<h3>قرار فصل طالب لمدة أسبوع</h3>' +
          frmRow(['قرار إداري', 'التاريخ: ' + frmFill(frmDate(r.issued_on), 20)]) +
          frmP('استنادًا إلى اللوائح الداخلية للأكاديمية، وبعد دراسة سجل المخالفات الخاص بالطالب؛ المرفق بالقرار، واتخاذ الإجراءات الموضحة، تقرر ما يلي:') +
          frmRow(['1- فصل الطالب / ' + frmFill(r.student_name, 40), 'من الصف: ' + frmFill(d.section_name, 16), 'اعتبارًا من تاريخ: ' + frmFill(frmDate(d.from_day), 16)]) +
          frmP('2- جاءت أسباب القرار نتيجة ارتكاب الطالب مخالفات سلوكية متكررة منها:') + frmBox(d.reasons, 3) +
          frmP('3- يبلغ ولي الأمر رسميًا بهذا القرار، ويسلم نسخة معتمدة عند الحضور.') +
          '<div class="fm-end"><p>' + esc(principalTitle()) + '</p><p>التوقيع: ...........................</p></div>'),
          '--------------------------------------------------  قص هنا  --------------------------------------------------');
      }
    },
    dismissal: {
      tab: 'فصل نهائي', title: 'قرار فصل طالب بسبب مخالفات سلوكية متكررة', log: 'سجل قرارات الفصل النهائي', copies: 1, dateLabel: 'تاريخ القرار', yearInTitle: true,
      statuses: ['قيد الإبلاغ', 'تم الإبلاغ وتسليم النسخة', 'لم يحضر ولي الأمر'], statusLabel: 'حالة إبلاغ ولي الأمر',
      fields: [{ k: 'from_day', label: 'اعتبارًا من تاريخ', type: 'date', required: true },
        { k: 'reasons', label: 'أسباب القرار (المخالفات السلوكية المتكررة)', type: 'area', full: true, max: 1500, required: true }]
        .concat(FRM_PROCS.map(function (x) { return { k: x[0], label: x[2], options: { '': '— اختر —', 'نعم': 'نعم', 'لا': 'لا' } }; })),
      cols: [['تاريخ بدء الفصل', 'from_day', true], ['أسباب القرار / المخالفات', 'reasons']].concat(FRM_PROCS.map(function (x) { return [x[2], x[0]]; })),
      body: function (r, d) {
        return frmRow(['التاريخ: ' + frmFill(frmDate(r.issued_on), 20), 'نوع القرار: قرار إداري']) +
          frmP('استنادًا إلى اللوائح الداخلية للأكاديمية، وبعد دراسة سجل الطالب السلوكي ومراجعة التقارير الواردة من المعلمين والإدارة بشأن تكرار المخالفات السلوكية، وبناءً على محاضر الاجتماعات السابقة مع ولي الأمر، وعدم التزام الطالب بخطط المعالجة المقررة؛ تقرر ما يلي:') +
          '<h4>1- بيانات قرار الفصل</h4>' + frmP('اسم الطالب: ' + frmFill(r.student_name, 50)) +
          frmRow(['الصف: ' + frmFill(d.section_name, 24), 'اعتبارًا من تاريخ: ' + frmFill(frmDate(d.from_day), 24)]) +
          '<h4>2- أسباب القرار (المخالفات السلوكية المتكررة)</h4>' + frmP('جاءت أسباب القرار نتيجة ارتكاب الطالب مخالفات سلوكية متكررة منها:') + frmBox(d.reasons, 5) +
          '<h4>3- الإجراءات الإصلاحية المتخذة قبل القرار</h4><table class="fm-t">' + FRM_PROCS.map(function (x) { return '<tr><td>•  ' + x[1] + '</td><td>' + esc(d[x[0]] || 'نعم / لا') + '</td></tr>'; }).join('') + '</table>' +
          frmP('4- يبلغ ولي الأمر رسميًا بهذا القرار، ويسلم نسخة معتمدة عند الحضور.') +
          frmRow(['توقيع ولي الأمر بالاستلام: ...........................', 'يعتمد، ' + esc(principalTitle()) + ': ...........................'], 'fm-signs');
      }
    },
    responsibility: {
      tab: 'تحمل المسؤولية', title: 'تعهد وإقرار تحمل مسؤولية الطالب', log: 'سجل متابعة نماذج تعهد وإقرار تحمل المسؤولية', copies: 1, dateLabel: 'تاريخ الإصدار',
      statuses: ['بانتظار التوقيع', 'تم التوقيع والتسليم', 'مرفوض / يحتاج مراجعة'], statusLabel: 'حالة التعهد', statusDateLabel: 'تاريخ التسليم',
      fields: [FRM_GUARDIAN], cols: [FRM_GUARDIAN_COL],
      body: function (r, d) {
        var date = '<br>التاريخ: <span class="fm-blank">    /      /  202</span>';
        return frmP('العام الدراسي ' + esc(academicYear()), 'fm-meta') +
          frmRow(['أنا ولي أمر الطالب: ' + frmFill(r.student_name, 40), 'المقيد في الصف: ' + frmFill(d.section_name, 20)]) +
          frmP('أتعهد وأقر أنا ولي أمر الطالب بكامل إرادتي المعتبرة وتحت إشراف وتوجيهات الإدارة المدرسية بما يلي:') +
          '<table class="fm-t fm-items"><tr><th>البند</th><th>نص التعهد والإقرار</th></tr>' + [
            ['1. المسؤولية الكاملة عن السلوك والسلامة الشخصية', 'أتحمل وحدي مسؤولية كافة تصرفات وسلوكيات ابني/ابنتي، المذكور أعلاه سواء داخل المدرسة أو خلال مشاركته في الأنشطة والفعاليات والرحلات المدرسية.'],
            ['2. الالتزام بالأنظمة واللوائح المدرسية', 'أتعهد بمتابعة التزام ابني/ابنتي التام باللوائح الداخلية للمدرسة والتعليمات السلوكية وأتحمل عواقب أي مخالفة وإهمال.'],
            ['3. إخلاء مسؤولية الإدارة المدرسية', 'بناءً على ما تقدم، فإنني أخلي إدارة المدرسة والمعلمين وكافة العاملين فيها من أي مسؤوليات عن أي أضرار عرضية ونتائج مترتبة على عدم التزام الطالب بالتعليمات.']
          ].map(function (x) { return '<tr><td>' + x[0] + '</td><td>' + x[1] + '</td></tr>'; }).join('') + '</table>' +
          frmP('هذا إقرار مني بذلك، وتوقيعًا يفيد بالعلم والموافقة.') +
          frmRow(['توقيع ولي الأمر' + frmSigner(d) + date, 'توقيع الإدارة المدرسية<br>' + frmFill('', 27) + date], 'fm-signs');
      }
    }
  } };

  // rec = { student_name, issued_on, data }، أو null للنموذج الفارغ
  function frmSheetHtml(kind, rec) {
    var k = FRM.KINDS[kind], r = rec || { student_name: '', issued_on: '', data: {} };
    var title = k.title + (k.yearInTitle ? ' — العام الدراسي ' + academicYear() : '');
    var head = k.copies === 2 ? '' : letterhead() + '<div class="rt"><h1>' + esc(title) + '</h1></div>';
    return head + k.body(r, r.data || {});
  }

  var pendingForm = null;
  // تُوقَّع على الورق: التوقيع الإلكتروني يجعل نصها مقروءًا برمزها دون دخول
  function buildFormSheet(job) {
    sheet.setAttribute('data-nosign', '1');
    if (job.log) return buildFormLog(job.log);
    sheet.className = 'fm-sheet fm-' + job.kind;
    sheet.innerHTML = frmSheetHtml(job.kind, job.rec);
    fitSheet();
  }
  function formPrint(kind, rec) { pendingForm = { kind: kind, rec: rec }; printNow(); }
  // log: { title, head, rows }
  function buildFormLog(log) {
    var n = log.head.length;
    printLandscape = true;
    sheet.style.width = '267mm';
    sheet.className = 'ls';
    sheet.innerHTML = '<table class="rz"><thead><tr><td class="pg-space" colspan="' + n + '"></td></tr><tr><td class="ls-head" colspan="' + n + '">' +
      reportHead(log.title, [['العدد', log.rows.length]]) + '</td></tr><tr>' + log.head.map(function (h) { return '<th>' + h + '</th>'; }).join('') + '</tr></thead><tbody>' +
      log.rows.map(function (row) { return '<tr>' + row.map(function (c) { return '<td>' + esc(c) + '</td>'; }).join('') + '</tr>'; }).join('') +
      '</tbody><tfoot><tr><td class="pg-space" colspan="' + n + '"></td></tr></tfoot></table>';
  }
  function frmPrintLog(log) { pendingForm = { log: log }; printNow(); }
