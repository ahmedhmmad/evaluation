# واجهة تصدير الركيزة — العقد (schema_version 2)

واجهة قراءة فقط تسحب منها أكاديمية سفراء القرآن بيانات طلاب «مدرسة الركيزة» وحضورهم دوريًا (يوميًا أو أسبوعيًا أو شهريًا) أو يدويًا.
التنفيذ: `supabase/migrations/20261130000000_export_api.sql` ثم `20261130000001_export_hifz.sql`، والاختبارات: `supabase/tests/export_api_test.sql`.

## 1. الاتصال

كل دالة تُستدعى بطلب `POST` إلى `https://<project>.supabase.co/rest/v1/rpc/<name>`، وجسم الطلب JSON بالمعاملات.

| الترويسة | القيمة |
|---|---|
| `apikey` | مفتاح anon العام للمشروع |
| `Authorization` | `Bearer <مفتاح anon نفسه>` |
| `x-integration-key` | مفتاح التكامل (`rkz_…`) الذي يولّده المدير العام |
| `Content-Type` | `application/json` |

مفتاح التكامل يولّده المدير العام من الموقع: **الإعدادات ← التكامل مع سفراء**. يُعرض المفتاح مرة واحدة عند توليده، والقاعدة لا تحفظ إلا بصمته (sha256)، ويُلغى من الشاشة نفسها.

### النطاقات

| النطاق | الدالة |
|---|---|
| (أي مفتاح فعّال) | `export_ping` |
| `teachers` | `export_teachers` |
| `programs` | `export_programs` |
| `students` | `export_students` |
| `attendance` | `export_attendance_daily` |
| `changes` | `export_student_changes` |

### الأخطاء

| HTTP | `code` | متى |
|---|---|---|
| 401 | `PT401` | المفتاح مفقود أو خاطئ |
| 403 | `PT403` | المفتاح ملغى، أو لا يملك نطاق الدالة |
| 429 | `PT429` | تجاوز 120 طلبًا في الدقيقة للمفتاح الواحد. أعد المحاولة بعد دقيقة |
| 400 | `PT400` | مؤشر تالف، أو نطاق تاريخ ناقص أو أكبر من 366 يومًا |

```json
{ "code": "PT401", "message": "invalid integration key", "details": null, "hint": null }
```

## 2. قواعد عامة

- **المعرّفات** uuid ثابتة لا تتغير أبدًا. إعادة تسمية الشعبة تحفظ معرّفها.
- **الجوالات** بصيغة `00966…`. الرقم غير السعودي يُصدَّر أرقامًا كما هو، والجوال الفارغ يُصدَّر `null`.
- **التواريخ** بصيغة ISO 8601: التاريخ وحده `YYYY-MM-DD`، والتاريخ مع الوقت بتوقيت مع إزاحة.
- **المحذوف يُصدَّر** بـ`deleted: true`، فلا تُحذف أي بيانات عند سفراء دون أن تعلم بالحذف.
- **الترقيم بالمؤشر:** كل رد قائمة يحمل `items` و`has_more` و`next_cursor` و`server_time` و`schema_version`. أعد الطلب بـ`p_cursor = next_cursor` حتى تصبح `has_more` مساوية `false`. الترتيب ثابت حسب `updated_at` ثم `id`.
- **`p_limit`:** القيمة الافتراضية 500، وللطلاب 200، وللحضور والأحداث 1000. الحد الأقصى 1000.
- **السحب التزايدي:** احفظ أكبر `updated_at` وصلك، ومرّره في المرة التالية في `p_updated_since` **مطروحًا منه 5 دقائق**. سبب ذلك أن السجل يأخذ وقت بداية معاملته، فقد يظهر متأخرًا بوقت أقدم قليلًا. التداخل آمن لأن المعرّفات ثابتة، فطبّق كل سجل upsert.
- **التوسّع:** التغييرات إضافية فقط، أي حقول جديدة أو قيم enum جديدة أو أحداث جديدة. لا يُحذف حقل ولا يُعاد تسميته، و`schema_version` يزيد مع كل إضافة. تجاهل أي حقل لا تعرفه. الحقول الإضافية تأتي في `extra`.

## 3. الدوال

### `export_ping()`

```bash
curl -s -X POST "$URL/rest/v1/rpc/export_ping" \
  -H "apikey: $ANON" -H "Authorization: Bearer $ANON" \
  -H "x-integration-key: $KEY" -H "Content-Type: application/json" -d '{}'
```
```json
{ "ok": true, "server_time": "2026-11-30T09:15:02.118+00:00", "schema_version": 1 }
```

### `export_teachers(p_updated_since, p_limit, p_cursor)` — المحفّظون فقط

تصدّر هذه الدالة **محفّظي القرآن فقط**: من فئته «محفظون» في بيانات العاملين، ومن كل حصصه في جدول الحصص قرآن. لا يُصدَّر أي معلم مادة ولا إداري.

```bash
curl -s -X POST "$URL/rest/v1/rpc/export_teachers" -H "apikey: $ANON" -H "Authorization: Bearer $ANON" \
  -H "x-integration-key: $KEY" -H "Content-Type: application/json" -d '{"p_updated_since":"2026-11-01T00:00:00Z"}'
```
```json
{
  "items": [
    { "id": "6c1f…", "full_name": "الشيخ أحمد سالم", "phone": "00966501234567", "gender": null,
      "active": true, "updated_at": "2026-11-29T07:40:11+00:00", "deleted": false },
    { "id": "9e02…", "full_name": "محفّظ سابق", "phone": null, "gender": null,
      "active": false, "updated_at": "2026-11-20T10:00:00+00:00", "deleted": true }
  ],
  "next_cursor": null, "has_more": false, "server_time": "…", "schema_version": 1
}
```
- **`active`:** حساب المحفّظ ظاهر في الموقع، وهو ما زال محفّظًا، وله حلقة واحدة على الأقل، أي حصة قرآن في الجدول.
- **من خرج من فئة المحفّظين:** يبقى في التصدير بـ`active: false`، ولا يختفي.
- **`phone`:** واتساب الموظف من بيانات العاملين، فإن لم يوجد يُصدَّر `null`، وعندها تطابق سفراء بالاسم وتعرض الحالة للمراجعة.
- **`gender`:** لا يُحفظ حاليًا للموظفين، فيُصدَّر `null`.

### `export_programs(p_updated_since, p_limit, p_cursor)`

```json
{
  "items": [{
    "id": "5a6b0c1e-0000-4000-8000-000000000001", "kind": "course", "name": "قراءة عربية",
    "sections": [
      { "id": "b71e…", "name": "الأول أ", "teacher_id": null, "days": null, "start_time": null, "end_time": null,
        "active": true, "deleted": false },
      { "id": "c03a…", "name": "الثاني ج", "teacher_id": null, "days": null, "start_time": null, "end_time": null,
        "active": false, "deleted": true }
    ],
    "updated_at": "2026-11-28T12:00:00+00:00", "deleted": false
  }, {
    "id": "5a6b0c1e-0000-4000-8000-000000000002", "kind": "hifz_circle", "name": "تحفيظ القرآن الكريم",
    "sections": [
      { "id": "4d9a…", "name": "الأول أ", "teacher_id": "6c1f…", "days": ["sun", "tue"], "start_time": null, "end_time": null,
        "active": true, "deleted": false }
    ],
    "updated_at": "2026-11-29T07:00:00+00:00", "deleted": false
  }],
  "next_cursor": null, "has_more": false, "server_time": "…", "schema_version": 1
}
```
- **البرنامجان:** «قراءة عربية» (`course`) شعبه هي شعب المدرسة، و«تحفيظ القرآن الكريم» (`hifz_circle`) له حلقة لكل شعبة. معرّف الحلقة ثابت ومشتق من معرّف الشعبة، فلا يتغيّر بإعادة تسميتها.
- **محفّظ الحلقة `teacher_id`:** صاحب أكثر حصص القرآن في الشعبة في جدول الحصص، ويُطابَق مع `export_teachers`. الحلقة بلا حصص قرآن تكون `active: false`.
- **`days`:** أيام حصص القرآن، من `sun` إلى `sat`.
- **`teacher_id` في شعب «قراءة عربية»:** دائمًا `null`، لأن معلمي المواد ومربّي الفصول لا يُصدَّرون.
- **`start_time` و`end_time`:** غير محفوظة لكل حصة في الموقع حاليًا، فتُصدَّر `null`.
- **`updated_at` للبرنامج:** يتغيّر مع أي تغيير في شعبه.

#### مصدر البرامج والحلقات

- **قائمة البرامج:** لا تُكتب ثابتة في الدوال، بل تُقرأ من جدول `export.programs` (المعرّف، و`kind`، والاسم)، وشعبها وحلقاتها من `export.sections`. أي برنامج جديد يُضاف صفًّا في الجدول فيظهر في التصدير دون تغيير العقد.
- **«قراءة عربية»:** شعبه تُبنى من «إعداد الفصول» (`settings.classes`). لكل شعبة معرّف ثابت، وأسماؤها التي عرفتها محفوظة في `export.section_names`، فإعادة تسمية الشعبة لا تنشئ شعبة جديدة.
- **حلقات التحفيظ الحالية:** تُعرَّف من جدول الحصص في الموقع (الحصص التي مادتها «قرآن»). الحلقة تتبع الشعبة، ومحفّظها صاحب أكثر حصص القرآن فيها، وأيامها أيام تلك الحصص. تتحدّث تلقائيًا عند أي تعديل في جدول الحصص أو في الفصول.
- **عند إطلاق حلقات تحفيظ مستقلة عن الشعب:** يُضاف لها برنامج جديد بـ`kind = 'hifz_circle'` في `export.programs`، وحلقاتها صفوف في `export.sections` بمعرّفات ثابتة. ويُبنى لتعريفها مصدر في الموقع (شاشة الحلقات) يملأ هذين الجدولين بالطريقة نفسها. لن يتغيّر شكل الرد، وسيرتفع `schema_version` فقط إن أُضيفت حقول جديدة.

### `export_students(p_updated_since, p_limit, p_cursor)`

يُصدَّر كل طالب سُجِّل في شعبة يومًا، ومعهم المحذوفون. التسجيل المبدئي الذي لم يُعتمد في شعبة لا يُصدَّر.

```bash
curl -s -X POST "$URL/rest/v1/rpc/export_students" -H "apikey: $ANON" -H "Authorization: Bearer $ANON" \
  -H "x-integration-key: $KEY" -H "Content-Type: application/json" \
  -d '{"p_updated_since":"2026-11-29T00:00:00Z","p_limit":200}'
```

طالب نُقل بين شعبتين:
```json
{
  "id": "1a2b…", "full_name": "محمد علي", "national_id": "1122334455", "birth_date": "2015-03-02", "gender": "male",
  "phone": "00966551111111", "guardian_name": "علي محمد", "guardian_phone": "00966501111111",
  "enrollments": [
    { "id": "e1…", "program_id": "5a6b…0001", "section_id": "b71e…", "status": "transferred",
      "enrolled_at": "2026-09-01T06:00:00+00:00", "ended_at": "2026-11-10T08:12:00+00:00", "reason": "نقل إلى الأول ب" },
    { "id": "e2…", "program_id": "5a6b…0001", "section_id": "d44f…", "status": "active",
      "enrolled_at": "2026-11-10T08:12:00+00:00", "ended_at": null, "reason": null },
    { "id": "h1…", "program_id": "5a6b…0002", "section_id": "4d9a…", "status": "transferred", "…": "…" },
    { "id": "h2…", "program_id": "5a6b…0002", "section_id": "9b07…", "status": "active", "…": "…" }
  ],
  "extra": { "registration_status": "final", "guardian_relation": "أب", "memorizes_quran": true, "quran_parts": 3 },
  "updated_at": "2026-11-10T08:12:00+00:00", "deleted": false, "deleted_at": null, "delete_reason": null, "merged_into": null
}
```

طالب مفصول، يبقى السجل والتسجيل ولا يُحذف شيء:
```json
{ "id": "…", "enrollments": [ { "id": "…", "status": "expelled", "ended_at": "2026-11-20T00:00:00+03:00", "reason": "تكرار الغياب" } ],
  "extra": { "registration_status": "expelled" }, "deleted": false }
```

طالب منسحب، أي «منقطع» في الموقع أو أُلغي تسجيله في الشعبة:
```json
{ "enrollments": [ { "status": "withdrawn", "reason": "منقطع" } ], "deleted": false }
```

طالب محذوف:
```json
{ "id": "…", "full_name": "اسم وقت الحذف", "national_id": "…", "phone": "00966…", "guardian_phone": "00966…",
  "birth_date": null, "guardian_name": null, "enrollments": [ { "status": "withdrawn", "reason": "حُذف سجل الطالب" } ],
  "extra": {}, "deleted": true, "deleted_at": "2026-11-25T09:00:00+00:00", "delete_reason": "deleted", "merged_into": null }
```

سجل مكرر دُمج في غيره:
```json
{ "id": "dup…", "deleted": true, "delete_reason": "merged", "merged_into": "keep…" }
```

- **`enrollments[].status`:** `active` أو `withdrawn` أو `expelled` أو `completed` أو `transferred`. القيمة `completed` محجوزة، فلا يوجد في الموقع إكمال برنامج حاليًا.
- **التسجيلان:** الطالب المسجَّل في شعبة له تسجيلان، واحد في الشعبة («قراءة عربية») وآخر في حلقتها (التحفيظ)، ويتغيّران معًا عند النقل أو الفصل أو الانسحاب.
- **`extra.memorizes_quran` و`extra.quran_parts`:** ما ذكره ولي الأمر في استمارة التسجيل عن حفظ الطفل.
- **النقل:** لا يُكتب فوق التسجيل، بل يُغلق التسجيل القديم بـ`transferred` ويُفتح تسجيل جديد.
- **إلغاء الفصل:** يعيد الطالب تسجيلًا مبدئيًا، ويظهر له تسجيل جديد حين يُعتمد في شعبة.
- **الاسترجاع:** غير متاح في الركيزة. إن أُعيد إدخال طالب محذوف فهو سجل جديد بمعرّف جديد، وعلى سفراء أن تطابقه بالهوية أو الجوال وتعرضه للمراجعة. الحدث `restored` محجوز في العقد.
- **الدمج:** يسجّله المدير العام بالدالة `export_admin_mark_merged(dup, keep)` من SQL، ثم يُحذف المكرر من الموقع كالمعتاد. السجل الباقي يحتفظ بمعرّفه.

### `export_attendance_daily(p_from, p_to, p_updated_since, p_limit, p_cursor)`

`p_from` و`p_to` إلزاميان، والمدى 366 يومًا على الأكثر.

```bash
curl -s -X POST "$URL/rest/v1/rpc/export_attendance_daily" -H "apikey: $ANON" -H "Authorization: Bearer $ANON" \
  -H "x-integration-key: $KEY" -H "Content-Type: application/json" \
  -d '{"p_from":"2026-11-01","p_to":"2026-11-30","p_updated_since":"2026-11-29T00:00:00Z"}'
```
```json
{
  "items": [
    { "id": "8f3c…", "student_id": "1a2b…", "enrollment_id": "e2…", "section_id": "d44f…", "date": "2026-11-29",
      "status": "late", "note": "عشر دقائق", "recorded_by": "منسق الحضور", "updated_at": "2026-11-29T05:12:00+00:00", "deleted": false },
    { "id": "77aa…", "student_id": "3c4d…", "enrollment_id": "e9…", "section_id": "b71e…", "date": "2026-11-18",
      "status": "present", "note": null, "recorded_by": null, "updated_at": "2026-11-29T09:30:00+00:00", "deleted": true }
  ],
  "next_cursor": "MjAyNi0xMS0yOVQwOToz…", "has_more": true, "server_time": "…", "schema_version": 1
}
```
- **`status`:** `present` أو `absent` أو `excused` أو `late`.
- **`id`:** ثابت لكل طالب في كل يوم. حذف حضور يوم سابق يظهر بـ`deleted: true` وبوقت الحذف في `updated_at`، ومن ذلك ما يُحذف تلقائيًا عند الفصل. إن أُعيد تسجيل اليوم نفسه يعود السجل بالمعرّف نفسه و`deleted: false`.
- **`enrollment_id`:** يكون `null` للحضور الأقدم من تشغيل الواجهة إن لم يُطابَق تسجيل.

### `export_student_changes(p_since_seq, p_limit)`

سجل أحداث مرتّب بـ`seq` تصاعديًا، وأحداث التسجيل تحمل `program_id`، فالنقل والفصل يكتبان حدثًا لكل برنامج. لا يتكرر فيه حدث ولا يُفوَّت. احفظ `last_seq` ومرّره في الطلب التالي.

```bash
curl -s -X POST "$URL/rest/v1/rpc/export_student_changes" -H "apikey: $ANON" -H "Authorization: Bearer $ANON" \
  -H "x-integration-key: $KEY" -H "Content-Type: application/json" -d '{"p_since_seq":1520}'
```
```json
{
  "items": [
    { "seq": 1521, "student_id": "1a2b…", "event": "contact_changed", "field": "guardian_phone",
      "old": "00966501111111", "new": "00966509999999", "at": "2026-11-29T08:00:00+00:00", "by": "المسجِّل" },
    { "seq": 1522, "student_id": "1a2b…", "event": "national_id_changed", "field": "national_id",
      "old": "1122334455", "new": "1122334456", "at": "…", "by": "المسجِّل" },
    { "seq": 1523, "student_id": "1a2b…", "event": "transferred", "field": "section_id",
      "old": { "enrollment_id": "e1…", "section_id": "b71e…" }, "new": { "enrollment_id": "e2…", "section_id": "d44f…" }, "at": "…", "by": "…" },
    { "seq": 1524, "student_id": "3c4d…", "event": "expelled", "field": "status",
      "old": { "enrollment_id": "e9…", "status": "active" }, "new": { "enrollment_id": "e9…", "status": "expelled", "reason": "…" }, "at": "…", "by": "…" }
  ],
  "last_seq": 1524, "has_more": false, "server_time": "…", "schema_version": 1
}
```

| الحدث | متى | `field` |
|---|---|---|
| `created` | أول تسجيل للطالب في شعبة، أي أول ظهوره في التصدير | — |
| `updated` | تغيّر الاسم أو تاريخ الميلاد أو الجنس، أو تسجيل جديد بعد إلغاء الفصل (`field = enrollment`) | اسم الحقل |
| `contact_changed` | تغيّر `phone` أو `guardian_phone` أو `guardian_name` أو `guardian_relation` | اسم الحقل في العقد |
| `national_id_changed` | تغيّر الهوية | `national_id` |
| `transferred` | نقل بين الشعب | `section_id` |
| `withdrawn` و`expelled` | انتهاء التسجيل | `status` |
| `deleted` | حذف السجل | — |
| `merged` | تسجيل السجل مكررًا لسجل آخر | `merged_into` |
| `completed` و`restored` | محجوزان، ولا يطلقهما الموقع حاليًا | — |

أي تغيير في هذا الجدول يحدّث أيضًا `updated_at` للطالب في `export_students`.

## 4. خطة سحب مقترحة لسفراء

1. **يوميًا:** `export_student_changes` من آخر `last_seq`، ثم `export_students` بـ`p_updated_since` (آخر قيمة مطروحًا منها 5 دقائق)، ثم `export_attendance_daily` لآخر 31 يومًا بـ`p_updated_since`.
2. **أسبوعيًا:** `export_programs` و`export_teachers`.
3. **شهريًا للمطابقة الكاملة:** `export_students` دون `p_updated_since`، و`export_attendance_daily` للشهر الماضي كاملًا.
4. أعد المحاولة بعد دقيقة عند خطأ 429، وأوقف السحب ونبّه عند 401 أو 403.

## 5. سجل الإصدارات

| schema_version | التغيير |
|---|---|
| 1 | الإصدار الأول |
| 2 | برنامج «تحفيظ القرآن الكريم» بحلقاته، و`export_teachers` للمحفّظين فقط، وإخفاء `teacher_id` في شعب «قراءة عربية»، وإضافة `extra.memorizes_quran` و`extra.quran_parts`، وإضافة `program_id` في أحداث التسجيل |
