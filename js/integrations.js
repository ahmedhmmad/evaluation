'use strict';
  /* ---------- التكامل: مفاتيح واجهة التصدير (أكاديمية سفراء القرآن) — للمدير العام فقط ----------
     القاعدة: supabase/migrations/20261130000000_export_api.sql، والعقد: docs/export-api.md.
     المفتاح يُعرض مرة واحدة عند توليده؛ القاعدة لا تحفظ إلا بصمته. */
  var INT_SCOPES = [['students', 'الطلاب'], ['attendance', 'الحضور'], ['changes', 'سجل التغييرات'], ['programs', 'البرامج والشعب'], ['teachers', 'المحفّظون']];
  var INT_FN = { ping: 'فحص الاتصال', teachers: 'المحفّظون', programs: 'البرامج والشعب', students: 'الطلاب', attendance_daily: 'الحضور', student_changes: 'سجل التغييرات' };
  var intState = { data: null, loading: false, missing: false, fresh: null };

  async function loadIntegrations() {
    intState.loading = true;
    var r = await sb.rpc('export_admin_overview', { p_log_limit: 100 });
    intState.loading = false;
    if (r.error) {
      if (/export_admin_overview|function/i.test(r.error.message) && /not find|does not exist|schema cache/i.test(r.error.message)) intState.missing = true;
      else toast(r.error.message, true);
    } else intState.data = r.data;
    render();
  }

  function renderIntegrations() {
    var head = '<div class="page-head"><div><h1>التكامل مع سفراء القرآن</h1><p>مفاتيح تسحب بها الأكاديمية بيانات طلاب المدرسة وحضورهم للقراءة فقط. لكل مفتاح نطاقات محددة، ويمكن إلغاؤه في أي وقت.</p></div></div>';
    if (intState.missing) {
      app.innerHTML = head + '<div class="card empty">واجهة التصدير تحتاج إلى تشغيل الملف <code dir="ltr">supabase/migrations/20261130000000_export_api.sql</code> في محرر SQL.</div>';
      return;
    }
    if (!intState.data) {
      app.innerHTML = head + '<div class="card empty">جارٍ التحميل…</div>';
      if (!intState.loading) loadIntegrations();
      return;
    }
    var d = intState.data;
    var fresh = intState.fresh
      ? '<div class="card" style="border:2px solid var(--gold,#C8A45D)"><h3 style="margin-top:0">المفتاح الجديد «' + esc(intState.fresh.name) + '»</h3>' +
        '<p class="hint">انسخه الآن وسلّمه للأكاديمية؛ لن يظهر مرة أخرى.</p>' +
        '<div class="toolbar" style="align-items:center;margin:0"><input type="text" readonly dir="ltr" id="int-fresh" value="' + esc(intState.fresh.key) + '" style="max-width:520px;font-family:monospace">' +
        '<button type="button" class="btn" data-intcopy>نسخ</button><button type="button" class="btn" data-inthide>تم</button></div></div>'
      : '';
    var form = '<div class="card"><h3 style="margin-top:0">مفتاح جديد</h3><div class="toolbar" style="align-items:center;margin:0;flex-wrap:wrap">' +
      '<input type="text" id="int-name" placeholder="اسم المفتاح، مثل: سفراء — السحب اليومي" aria-label="اسم المفتاح" style="max-width:280px">' +
      INT_SCOPES.map(function (s) { return '<label class="check"><input type="checkbox" data-intscope="' + s[0] + '" checked> ' + s[1] + '</label>'; }).join('') +
      '<button type="button" class="btn primary" data-intnew>توليد المفتاح</button></div></div>';
    var keys = d.keys.length
      ? '<div class="table-wrap"><table class="grid"><thead><tr><th>الاسم</th><th>النطاقات</th><th>الحالة</th><th>أُنشئ</th><th>آخر استخدام</th><th></th></tr></thead><tbody>' +
        d.keys.map(function (k) {
          var on = k.active && !k.revoked_at;
          return '<tr><td>' + esc(k.name) + '<div class="hint" style="margin:2px 0 0">' + esc(k.created_by || '') + '</div></td>' +
            '<td>' + k.scopes.map(function (s) { var x = INT_SCOPES.filter(function (y) { return y[0] === s; })[0]; return esc(x ? x[1] : s); }).join('، ') + '</td>' +
            '<td><span class="badge ' + (on ? 'paid' : 'unpaid') + '">' + (on ? 'فعّال' : 'ملغى') + '</span></td>' +
            '<td style="white-space:nowrap">' + auditWhen(k.created_at) + '</td>' +
            '<td style="white-space:nowrap">' + (k.last_used_at ? auditWhen(k.last_used_at) : '—') + '</td>' +
            '<td>' + (on ? '<button type="button" class="btn danger" data-intrevoke="' + esc(k.id) + '">إلغاء</button>' : '') + '</td></tr>';
        }).join('') + '</tbody></table></div>'
      : '<div class="empty">لا مفاتيح بعد.</div>';
    var log = d.log.length
      ? '<div class="table-wrap"><table class="grid"><thead><tr><th>الوقت</th><th>المفتاح</th><th>الطلب</th><th>السجلات</th></tr></thead><tbody>' +
        d.log.map(function (l) {
          return '<tr><td style="white-space:nowrap">' + auditWhen(l.at) + '</td><td>' + esc(l.key) + '</td><td>' + esc(INT_FN[l.fn] || l.fn) + '</td><td>' + l.rows + '</td></tr>';
        }).join('') + '</tbody></table></div>'
      : '<div class="empty">لم يُطلب شيء بعد.</div>';
    var errs = d.trigger_errors && d.trigger_errors.length
      ? '<div class="card"><h3 style="margin-top:0">أخطاء التتبّع</h3><p class="hint">لم تمنع حفظ أي بيانات في الموقع، لكن قد ينقص بسببها شيء من التصدير.</p><ul>' +
        d.trigger_errors.map(function (e) { return '<li>' + auditWhen(e.at) + ' — ' + esc(e.src) + ': <span dir="ltr">' + esc(e.err) + '</span></li>'; }).join('') + '</ul></div>'
      : '';
    app.innerHTML = head + fresh + form +
      '<div class="card"><h3 style="margin-top:0">المفاتيح</h3>' + keys + '</div>' +
      '<div class="card"><div class="toolbar" style="align-items:center;margin:0 0 8px"><h3 style="margin:0">آخر الطلبات</h3><button type="button" class="btn" data-intreload' + (intState.loading ? ' disabled' : '') + '>تحديث</button></div>' + log + '</div>' + errs;
  }

  document.addEventListener('click', async function (e) {
    if (location.hash !== '#/integrations' || !isAdmin()) return;
    var t = e.target;
    if (t.closest('[data-intreload]')) { intState.data = null; render(); }
    else if (t.closest('[data-inthide]')) { intState.fresh = null; render(); }
    else if (t.closest('[data-intcopy]')) {
      var box = document.getElementById('int-fresh');
      try { await navigator.clipboard.writeText(box.value); toast('نُسخ المفتاح'); } catch (err) { box.select(); }
    } else if (t.closest('[data-intnew]')) {
      var name = document.getElementById('int-name').value.trim();
      var scopes = Array.prototype.map.call(document.querySelectorAll('[data-intscope]:checked'), function (x) { return x.getAttribute('data-intscope'); });
      if (!name) return toast('اكتب اسم المفتاح', true);
      if (!scopes.length) return toast('اختر نطاقًا واحدًا على الأقل', true);
      var b = t.closest('[data-intnew]'); b.disabled = true;
      var r = await sb.rpc('export_admin_create_key', { p_name: name, p_scopes: scopes });
      b.disabled = false;
      if (r.error) return toast(r.error.message, true);
      intState.fresh = { name: name, key: r.data.key };
      intState.data = null; render();
    } else if (t.closest('[data-intrevoke]')) {
      var id = t.closest('[data-intrevoke]').getAttribute('data-intrevoke');
      if (!confirm('إلغاء هذا المفتاح نهائيًا؟ ستتوقف الأكاديمية عن السحب به فورًا.')) return;
      var x = await sb.rpc('export_admin_revoke_key', { p_id: id });
      if (x.error) return toast(x.error.message, true);
      toast('أُلغي المفتاح');
      intState.data = null; render();
    }
  });
