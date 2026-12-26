'use strict';
  /* ---------- الدعم النفسي: القوائم كما في نماذج الوحدة، والبحث والإحصاءات ----------
     الجداول في supabase/psych.sql والمفاتيح مطابقة لقيودها. الشاشة في js/psych.js. */

  var PSY = {
    UNIT: 'وحدة الإرشاد النفسي والتوجيه الطلابي',
    MAX: 4000,
    KINDS: { individual: 'فردية', group: 'جماعية', family: 'أسرية (ولي أمر)', urgent: 'طارئة', followup: 'متابعة' },
    SOURCES: { self: 'ذاتي (الطالب)', teacher: 'معلم / رائد فصل', admin: 'إدارة المدرسة', parent: 'ولي أمر', observed: 'رصد سلوكي' },
    DOMAINS: { psych: 'نفسي', social: 'اجتماعي', educational: 'تربوي', behavior: 'سلوكي', health: 'صحي' },
    PROBLEMS: { psych: 'نفسية', social: 'اجتماعية', educational: 'تربوية', behavior: 'سلوكية', health: 'صحية', other: 'أخرى' },
    STATUS: { draft: 'مسودة', review: 'بانتظار الاعتماد', approved: 'معتمد' }
  };

  function psyBetween(r, f) { return (!f.from || r.day >= f.from) && (!f.to || r.day <= f.to); }

  // f: { from, to, kind, cls, name }. سجل الطالب يُفلتر بصفه المحفوظ، وحصة التوجيه بصفوفها ويُبحث في موضوعها
  function psyFilter(rows, f) {
    var words = norm(f.name || '').split(' ').filter(Boolean);
    return rows.filter(function (r) {
      var text = norm(r.class_names ? r.topic : r.student_name);
      return psyBetween(r, f) && (!f.kind || (r.kind || r.domain || r.problem || r.status) === f.kind) &&
        (!f.cls || (r.class_names ? r.class_names.indexOf(f.cls) > -1 : r.class_name === f.cls)) &&
        words.every(function (w) { return text.indexOf(w) > -1; });
    });
  }

  function psyStats(data, f) {
    function inRange(list) { return list.filter(function (r) { return psyBetween(r, f); }); }
    function tally(list, map, key) {
      var out = {};
      Object.keys(map).forEach(function (k) { out[k] = list.filter(function (r) { return r[key] === k; }).length; });
      return out;
    }
    function approved(list) { return list.filter(function (r) { return r.status === 'approved'; }).length; }
    var c = inRange(data.consultations), s = inRange(data.sessions), g = inRange(data.groups);
    return { consultations: c.length, byKind: tally(c, PSY.KINDS, 'kind'), bySource: tally(c, PSY.SOURCES, 'source'),
      followups: inRange(data.followups).length, sessions: s.length, sessionsApproved: approved(s), groups: g.length, groupsApproved: approved(g) };
  }

  // أزرار الجلسة أو الحصة. role: دور الحساب في القسم كما تحسبه القاعدة (psych_role)
  function psyActions(row, role) {
    var write = (role === 'counselor' || role === 'admin') && row.status === 'draft', boss = role === 'director' || role === 'admin';
    var out = [write ? 'edit' : 'view'];
    if (write) out.push('send', 'delete');
    if (boss && row.status === 'review') out.push('approve');
    if (boss && row.status !== 'draft') out.push('return');
    return out.concat('print');
  }

  function psyDate(stamp) {
    var d = new Date(stamp), two = function (n) { return ('0' + n).slice(-2); };
    return two(d.getDate()) + '/' + two(d.getMonth() + 1) + '/' + d.getFullYear();
  }

  // متن المطبوعة بأقسام نموذج الوحدة (بلا ترويسة وتوقيعات). kind: session | group
  function psyDocHtml(kind, r, dayName, dateText) {
    function kv(list) { return '<table class="psy-kv">' + list.map(function (x) { return '<tr><th>' + x[0] + '</th><td>' + esc(x[1]) + '</td></tr>'; }).join('') + '</table>'; }
    var day = [['اليوم', dayName], ['التاريخ', dateText]];
    var basics = kind === 'session' ? [['الاسم', r.student_name], ['الصف', r.class_name]].concat(day, [['مجال الجلسة', PSY.DOMAINS[r.domain]]])
      : day.concat([['الصف', (r.class_names || []).join('، ')], ['الموضوع', r.topic]]);
    var parts = kind === 'session' ? [['ثانياً: الهدف من الجلسة', r.goal], ['ثالثاً: الفنيات المستخدمة', r.techniques], ['رابعاً: سير الجلسة', r.process], ['خامساً: التوصيات', r.recommendations]]
      : [['ثانياً: الأهداف', r.goals], ['ثالثاً: الأدوات المستخدمة', r.tools], ['رابعاً: النقاط التي تم مناقشتها', r.points], ['خامساً: التوصيات', r.recommendations]];
    return '<h3>أولاً: البيانات الأساسية</h3>' + kv(basics) +
      parts.map(function (x) { return '<h3>' + x[0] + '</h3><div class="psy-part">' + esc(x[1]) + '</div>'; }).join('') +
      (r.status === 'approved' && r.approved_at ? '<p class="psy-ok">تاريخ الاعتماد: ' + psyDate(r.approved_at) + '</p>' : '');
  }

  // لا تُرسل للاعتماد جلسة أو حصة خالية من أي نص
  function psyCanSend(row) {
    var keys = row.class_names ? ['goals', 'tools', 'points', 'recommendations'] : ['goal', 'techniques', 'process', 'recommendations'];
    return keys.some(function (k) { return String(row[k] || '').trim() !== ''; });
  }
