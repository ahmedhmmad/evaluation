// الانتقال إلى العنوان الجديد: يعمل فقط على ahmedhmmad.github.io، ولا يفعل شيئاً على thirdpillaracademy.org.
// يوقف تحميل الصفحة القديمة، ويعرض إشعاراً بزر انتقال، وينقل تلقائياً بعد 10 ثوانٍ إلى نفس الصفحة
// (مع ?t= أو ?c= و #) على العنوان الجديد، حتى تبقى الروابط القديمة المرسلة للأهالي ورموز التحقق صالحة.
(function () {
  if (location.hostname !== 'ahmedhmmad.github.io') return;
  var NEW = 'https://thirdpillaracademy.org';
  var target = NEW + location.pathname.replace(/^\/evaluation(?=\/|$)/, '') + location.search + location.hash;
  if (target === NEW) target = NEW + '/';
  try { window.stop(); } catch (e) {}
  var secs = 10;
  function show() {
    document.documentElement.innerHTML =
      '<head><meta charset="UTF-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex">' +
      '<title>انتقل الموقع إلى عنوان جديد</title>' +
      '<style>body{margin:0;min-height:100vh;display:flex;align-items:center;justify-content:center;background:#FAF7F0;' +
      'font-family:"IBM Plex Sans Arabic",Tahoma,Arial,sans-serif;color:#13306B;direction:rtl;text-align:center}' +
      '.box{background:#fff;border:2px solid #C8A45D;border-radius:14px;padding:32px 28px;max-width:460px;margin:16px;box-shadow:0 6px 24px rgba(19,48,107,.12)}' +
      'h1{font-size:24px;margin:0 0 12px}p{font-size:17px;line-height:1.8;margin:0 0 18px}' +
      '.url{direction:ltr;display:inline-block;font-weight:700;color:#13306B;background:#FAF7F0;border-radius:8px;padding:4px 10px}' +
      'a.btn{display:inline-block;background:#13306B;color:#fff;text-decoration:none;font-size:18px;font-weight:700;padding:12px 28px;border-radius:10px}' +
      'a.btn:hover{background:#0d2350}.note{font-size:15px;color:#555;margin:16px 0 0}</style></head>' +
      '<body><div class="box"><img src="' + NEW + '/logo.png" alt="" style="width:90px;height:auto;margin-bottom:10px" onerror="this.remove()">' +
      '<h1>انتقل الموقع إلى عنوان جديد</h1>' +
      '<p>أصبح موقع أكاديمية الركيزة الثالثة على العنوان:<br><span class="url">thirdpillaracademy.org</span></p>' +
      '<a class="btn" id="go"></a>' +
      '<p class="note">سيتم تحويلك تلقائياً خلال <b id="secs">10</b> ثوانٍ.<br>يُرجى حفظ العنوان الجديد في المفضلة.</p></div></body>';
    var a = document.getElementById('go');
    a.href = target;
    a.textContent = 'الانتقال إلى الموقع الجديد';
    var t = setInterval(function () {
      secs--;
      var s = document.getElementById('secs');
      if (s) s.textContent = secs;
      if (secs <= 0) { clearInterval(t); location.replace(target); }
    }, 1000);
  }
  if (document.body) show(); else setTimeout(show, 0);
})();
