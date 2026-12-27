# Navigation Order and Forms Section Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Reorder the side menu, style the psychological-support tabs like the other work centers, and add a «النماذج» section that issues, prints and tracks five student forms.

**Architecture:** Navigation is a change to `HUBS` in `js/assess.js`. Forms follow the psych section's shape: one SQL file (`supabase/forms.sql`), pure data and print text in `js/forms-data.js`, the screen in `js/forms.js`, printing through `printNow()`. Effects on the student (temporary suspension, expulsion) go through one database function that uses the academy's existing rules.

**Tech Stack:** Plain HTML/JS in one global scope (loader list in `index.html`), Supabase Postgres with RLS, `node:test` + PGlite in `tools/psych-test/`.

**Spec:** `docs/superpowers/specs/2026-12-27-nav-and-forms-design.md`

## Global Constraints

- No other institution's name anywhere in the repo (UI, printouts, SQL, docs, tests, commit messages). The academy name on screen and paper comes from `schoolName()`.
- Menu order: الرئيسية، الطلاب، النماذج، المعلمون والإشراف، الدعم النفسي، الحضور والدوام، الاختبارات والدرجات، then the rest as today.
- «النماذج» is grantable from «صلاحيات الموظفين»: key `forms`, route `#/forms`, NOT in `PERM_SKIP`.
- Roles: `superadmin`, `registrar`, granted accounts → edit; `manager` who is neither `read_only` nor `general_supervisor` → view and print; everyone else → nothing. Enforced in the database through `my_role()`.
- Forms are never e-signed (`data-nosign`); archiving them is allowed.
- Every button and filter a view-only manager uses carries `data-ro-ok`.
- Every new global name is unique (`node tools/check.js` enforces it); bump `APP_BUILD` to `'27/12 — 1'`.
- SQL file is safe to re-run and changes no existing data. Never run any SQL against a real project; never run `00_reset.sql`; run only the test files named here, never other scripts under `tools/`.

## Review Focus

1. Expulsion issued for a student who is not `final`/`reserve`: the form is saved, the effect is refused with the Arabic reason, the row stays «الأثر لم يُنفَّذ».
2. The same effect executed twice (double click, or two accounts): the student gets one suspension row and one expulsion.
3. Student deleted after issuing: the row stays with the saved name and class, prints, and offers no «تنفيذ».
4. Reasons at maximum length with many line breaks: each printed copy still fits its A4 page.
5. A half-filled form survives re-render, sync, tab click and «إلغاء» the same way the psych form does.

---

### Task 1: Menu order and psych tabs

**Files:**
- Modify: `js/assess.js` (`HUBS`), `js/core.js` (`ICONS.forms`), `js/psych.js` (tab bar in `renderPsych`)
- Test: `tools/psych-test/nav.test.mjs`

**Interfaces:**
- Produces: hubs `['hub-forms', 'النماذج', 'forms', ['forms']]` after `hub-students`; `hub-people` moved before `hub-attend`; `['hub-psych', 'الدعم النفسي', 'psych', ['psych']]` right after `hub-people`. A one-screen hub shows as the screen itself (existing behaviour).

- [ ] **Step 1: Failing test.** Load `js/assess.js` with stubs (`MutationObserver`, `document.addEventListener`, `app`, `S`). Feed `hubCollapse` one group holding every key, `home` in a title-less group:

```js
assert.deepEqual(keys.slice(0, 7), ['home', 'hub-students', 'forms', 'hub-people', 'psych', 'hub-attend', 'assess']);
```
and `renderPsych()` output contains `<nav class="tabs"` with exactly one `class="on"` button, every tab button keeping `data-ro-ok`.

- [ ] **Step 2:** Run `node --test tools/psych-test/nav.test.mjs`. Expected: FAIL on order and on `nav class="tabs"`.
- [ ] **Step 3: Implement.** Psych tab bar: `<nav class="tabs no-print">` inside `<div class="tabbar">`, same buttons and `data-psy` attributes. `ICONS.forms`: a sheet with lines.
- [ ] **Step 4:** Run `node --test tools/psych-test/*.test.mjs`. Expected: all PASS.
- [ ] **Step 5:** Commit «Move forms and psychological support up the menu».

### Task 2: Database

**Files:**
- Create: `supabase/forms.sql`
- Modify: `supabase/audit_log.sql` (add `('form_records', 'id')` to the table list), `supabase/auto_backup.sql` (add `'form_records'` to the array)
- Test: `tools/psych-test/forms-sql.test.mjs` with its own `forms-stub.mjs` (real `my_role()` from `staff_perms.sql`, real `student_expulsion.sql`; minimal `students` incl. `details`, `finalized_at`; `student_leaves` with `kind`; `transport_members`; `attendance`)

**Interfaces:**
- Produces:
  - table `form_records(id uuid, kind text, student_id uuid null → students on delete set null, student_name text, class_name text, issued_on date, data jsonb, status text, status_date date, notes text, effect_at timestamptz, leave_id uuid, voided_at timestamptz, created_by_name text, created_at timestamptz, updated_at timestamptz)`; `kind` ∈ `no_transfer, return_pledge, suspend_week, dismissal, responsibility`; per-kind `status` check with the spec's values.
  - `forms_role() returns text`: `'edit' | 'view' | ''`.
  - `form_apply(p_id uuid) returns text`: `'leave' | 'expelled' | 'done' | 'void' | 'none'`; `security definer`, requires `forms_role() = 'edit'`.
  - `forms_restore(p_table text, p_rows jsonb) returns int`: admin only, inserts missing ids.

Rules: a `before insert or update` trigger stamps `student_name`, `class_name`, `created_by_name`, `updated_at` from the database (skipped under restore); column grants allow the client to write only `kind, student_id` (insert) and `issued_on, data, status, status_date, notes`; an `after update of status on students` trigger sets `voided_at` on unexecuted `dismissal` rows. `form_apply` locks the row; for `suspend_week` inserts into `student_leaves` with `kind = 'suspension'`; for `dismissal` refuses a `from_day` after today (Africa/Cairo), stamps only if already expelled, else sets `effect_at` first and calls `expel_student(student_id, from_day, reasons)`. Audit trigger attached from `forms.sql` too when `audit_row()` exists. Header comment: run once after `student_suspensions.sql` and `student_expulsion.sql`; raise a clear Arabic error if they are missing.

- [ ] **Step 1: Failing tests** (each name states the rule):
  - server stamps name/class/author; a client-sent `student_name` or `effect_at` is rejected with `permission denied`
  - admin, registrar write; director reads 1 row and cannot insert; gensup, observer, supervisor, teacher, counselor read 0; anon denied
  - account granted `forms` with header `x-act-area: forms` reads and writes
  - wrong status for a kind rejected
  - suspension: `form_apply` → `'leave'`, one `student_leaves` row kind `suspension`; second call → `'done'`, still one row
  - expulsion: status becomes `expelled`, `class_name` `''`, transport row gone; second call `'done'`
  - expulsion of a `pending` student rejects, `effect_at` stays null; future `from_day` rejects
  - director calling `form_apply` rejects
  - another status change voids an unexecuted dismissal; `form_apply` → `'void'`
  - deleting the student keeps the row with its name
  - `forms_restore` adds a deleted row, does not overwrite an existing one, rejects a non-admin
  - running `forms.sql` twice succeeds
- [ ] **Step 2:** Run `node --test tools/psych-test/forms-sql.test.mjs`. Expected: FAIL, `supabase/forms.sql` not found.
- [ ] **Step 3:** Write `supabase/forms.sql` and the two one-line edits.
- [ ] **Step 4:** Run the same command and `node tools/check.js`. Expected: PASS.
- [ ] **Step 5:** Commit «Add the forms table and its effects on the student record».

### Task 3: Form definitions and printed sheets

**Files:**
- Create: `js/forms-data.js`
- Modify: `js/print.js` (next to `pendingPsy`: `else if (pendingForm) buildFormSheet(pendingForm);` and reset), `index.html` (loader: `'forms-data', 'forms'` after `'psych'`; `.fm-*` print CSS)
- Test: `tools/psych-test/forms-data.test.mjs` (also asserts no tracked file matches `/\u0641\u0631\u0633\u0627\u0646|f[ou]rsan/i`, listing files with `git ls-files`)

**Interfaces:**
- Produces: `var FRM = { KINDS }`, one entry per kind `{ tab, title, log, copies, dateLabel, statuses, statusLabel, statusDateLabel?, fields: [{k,label,type?,full?,required?,max?,options?}], cols: [[head, key, isDate?]], body(rec, d) }`; `rec = { student_name, issued_on, data }`, empty values print dotted lines. `var pendingForm`; `formPrint(kind, rec)` (`rec = null` → blank); `buildFormSheet(job)` sets `data-nosign`.

Form content (fields, statuses, columns, text) is fixed in the appendix.

- [ ] **Step 1: Failing tests:**
  - the five keys, with the spec's statuses exactly
  - each blank body contains the academy name or «المدرسة» and dotted lines, no `undefined`/`null`
  - filled body escapes `<`; `no_transfer` and `suspend_week` bodies hold two copies with a cut line
  - `buildFormSheet` sets `data-nosign` and not `data-private`
- [ ] **Step 2:** Run it. Expected: FAIL, file missing.
- [ ] **Step 3:** Implement. Long reasons: `.fm-box` font size steps down by text length (100% ≤ 250 chars, 85% ≤ 600, 72% above) and line breaks collapse to «؛ » above 8 lines.
- [ ] **Step 4:** Run tests and `node tools/check.js`. Expected: PASS.
- [ ] **Step 5:** Commit «Add the five student forms and their printed sheets».

### Task 4: Screen, menu entry and permissions

**Files:**
- Create: `js/forms.js`
- Modify: `js/core.js` (`formsRole` use in `navModelRole` adding `['#/forms', 'forms', 'النماذج']` to the «الطلاب» group; `activeKey`; `loadAll` and `doSync` reset `S.frm` like `S.psy`), `js/router.js` (`if (h === '#/forms' && formsRole()) return renderForms();` before the registrar block)
- Test: `tools/psych-test/forms-ui.test.mjs`

**Interfaces:**
- Consumes: `FRM`, `formPrint` (Task 3); `form_records`, `form_apply` (Task 2); existing `S.students`, `fetchAll`, `schoolClasses`, `norm`, `dmy`, `todayISO`, `loadXlsx`, `spExpelLocal`, `SPX_WARN`.
- Produces: `formsRole()` → `'edit'|'view'|''` (from `S.profile`, so granted screens apply); `renderForms()`; `var FRM_ACTS`; state in `ui.frm = { uid, tab, f: {}, edit, shown }`; records in `S.frm = { uid, rows }`; clicks delegated on `[data-frm]`.

Behaviour: tabs as `nav.tabs`; filters من، إلى، الحالة، الصف، اسم الطالب; buttons «+ إصدار نموذج» (edit only), «نموذج فارغ», «طباعة السجل», Excel; row actions طباعة (both roles), تعديل، حذف، تنفيذ (edit only). Issuing: pick one active student (`final`/`reserve`; any non-expelled for `return_pledge`), prefill `guardian` ← `guardian_name`, `phone`, and `reasons` for suspend/dismissal from `discipline_records` since 1 September (never overwriting typed text). After saving a suspend/dismissal, ask the confirm (student, what happens; dismissal includes `SPX_WARN`) then call `form_apply`; refusal or error leaves the record saved. Update is conditional on `updated_at`; typed values live in `ui.frm.edit.values`; leaving a changed form asks first; a stale refusal reloads on cancel (same as `psyLeaveForm`). Delete confirm says the effect is not undone. Missing table → message naming `supabase/forms.sql`.

- [ ] **Step 1: Failing tests:** `formsRole` table (superadmin, registrar → edit; manager → view; gensup, observer, supervisor, teacher, counselor → ''; adminLike profile → edit) · view role renders no add/edit/delete/apply and every control has `data-ro-ok` · deleted student row shows saved name, no «تنفيذ» · already-executed row shows «نُفّذ», pending shows «الأثر لم يُنفَّذ» · refused `form_apply` keeps the row and toasts the database message · declined confirm makes no `rpc` call · prefill does not overwrite typed reasons · changed form asks before tab/cancel · `permScreens` includes `forms` for an admin.
- [ ] **Step 2:** Run it. Expected: FAIL, file missing.
- [ ] **Step 3:** Implement, following `js/psych.js`.
- [ ] **Step 4:** Run all tests and `node tools/check.js`. Expected: PASS.
- [ ] **Step 5:** Commit «Add the forms screen».

### Task 5: Backup, restore, notes, build number

**Files:**
- Modify: `js/admin.js` (`BACKUP_TABLES`: `{ name: 'form_records', label: 'النماذج', key: 'id', rpc: 'forms_restore' }` after students; audit page table label `form_records: 'النماذج'`), `index.html` (`APP_BUILD`)
- Create: `docs/FORMS.md` (run `supabase/forms.sql`, then re-run `audit_log.sql` and `auto_backup.sql`; who sees what; effects)
- Test: append to `tools/psych-test/forms-data.test.mjs`: `BACKUP_TABLES` and `auto_backup.sql` both contain `form_records`, with `rpc: 'forms_restore'`.

- [ ] **Step 1:** Failing test. **Step 2:** Run, expect FAIL. **Step 3:** Implement. **Step 4:** All tests and `node tools/check.js` PASS.
- [ ] **Step 5:** Browser run in Edge on a fake backend (PGlite, synthetic data, every request intercepted, nothing reaches the real project): menu order; each kind issued and printed to PDF with maximum-length reasons, checking page count 1 and reading the pages; blank forms; both effects; director view-only; 390px width without horizontal overflow; no console errors.
- [ ] **Step 6:** Commit «Include forms in backups and add setup notes».

---

## Appendix: form content

`{school}` = `schoolName()`, `{year}` = `academicYear()`, `{boss}` = `principalTitle()`. `fill(x)` = value in bold or dotted line. Every header carries `REPORT.logo`.

Field «اسم ولي الأمر» is `guardian`; its log column is «اسم ولي الأمر».

### no_transfer — tab «إقرار عدم النقل»
Title «إقرار وتعهد ولي أمر الطالب»; two copies; date «تاريخ الإصدار»; statuses بانتظار التوقيع / تم التوقيع / مرفوض (label «حالة الإقرار», date «تاريخ التوقيع»). Fields: guardian, `phone` «رقم التواصل». Log «سجل متابعة إقرارات وتعهدات أولياء الأمور».
Each copy: header `{school}`; title; «أقرّ أنا ولي أمر الطالب/ة: fill(student)»; «بأنني أتعهد بعدم نقل ابني/ابنتي من {school} إلى أي جهة تعليمية أخرى خلال العام الدراسي الحالي، وألتزم باستمرار تسجيله/ها ومتابعته/ها في الأكاديمية طوال العام الدراسي.»; «كما أقرّ بأنه في حال نقل الطالب/ة إلى جهة أخرى خلال العام الدراسي، فلن يحق له/لها إعادة التسجيل في {school}.»; «وقد وقّعت على هذا الإقرار بكامل إرادتي والتزامي بما ورد فيه.»; row «اسم ولي الأمر: fill(guardian)» · «التوقيع: fill()».

### return_pledge — tab «تعهد بعد الفصل»
Title «إقرار وتعهد»; one copy; statuses تحت الملاحظة / ملتزم / إنذار نهائي / مخالف / فصل نهائي (label «حالة الالتزام»). Fields: guardian, `dismissal_date` «تاريخ قرار الفصل», `return_date` «تاريخ التعهد والعودة», `reason` «سبب المخالفة / السلوكيات» (≤1500). Log «سجل متابعة إقرارات وتعهدات ما بعد الفصل».
Body: «العام الدراسي {year}»; «ولي أمر الطالب: fill» · «من الصف: fill»; «تود إدارة المدرسة إبلاغكم قرار قبول عودة الطالب إلى المقاعد الدراسية بعد الانقطاع عنها بقرار فصل من الإدارة نتيجة ما يقوم به الطالب من سلوكيات ومخالفات وعدم الالتزام والانضباط باللوائح المدرسية.»; «وعلى ذلك فإن ولي أمر الطالب يتحمل المسؤولية كاملة.»; «أتعهد بعدم عودة الطالب إلى السلوكيات والمخالفات السابقة ويلتزم بالانضباط باللوائح المدرسية. وفي حال تكرار هذه السلوكيات يحق للإدارة فصل الطالب بشكل نهائي ولا يحق له العودة مرة أخرى.»; signatures «توقيع ولي أمر الطالب» (name if known) · «توقيع الإدارة المدرسية»; «التاريخ: return_date or ____ / ____ / ____».

### suspend_week — tab «فصل لمدة أسبوع»
Title «قرار فصل طالب لمدة أسبوع»; two copies; date «تاريخ القرار»; statuses قيد الانتظار / نعم / لا (label «تم إبلاغ ولي الأمر؟»). Fields: `from_day` «اعتبارًا من تاريخ»*, `to_day` «إلى (آخر يوم)»* (default from+6), `reasons` «أسباب القرار (المخالفات السلوكية)»* (≤600). Log «سجل قرارات فصل الطلاب».
Each copy: header «{school} | العام الدراسي {year}»; title; «قرار إداري» · «التاريخ: fill»; «استنادًا إلى اللوائح الداخلية للأكاديمية، وبعد دراسة سجل المخالفات الخاص بالطالب؛ المرفق بالقرار، واتخاذ الإجراءات الموضحة، تقرر ما يلي:»; «1- فصل الطالب / fill» · «من الصف: fill» · «اعتبارًا من تاريخ: fill»; «2- جاءت أسباب القرار نتيجة ارتكاب الطالب مخالفات سلوكية متكررة منها:» + reasons box; «3- يبلغ ولي الأمر رسميًا بهذا القرار، ويسلم نسخة معتمدة عند الحضور.»; «{boss}» / «التوقيع: ....».

### dismissal — tab «فصل نهائي»
Title «قرار فصل طالب بسبب مخالفات سلوكية متكررة — العام الدراسي {year}»; one copy; statuses قيد الإبلاغ / تم الإبلاغ وتسليم النسخة / لم يحضر ولي الأمر (label «حالة إبلاغ ولي الأمر»). Fields: `from_day`*, `reasons` «أسباب القرار (المخالفات السلوكية المتكررة)»* (≤1500), four نعم/لا: `p_warnings` «تنبيهات خطية», `p_meeting` «استدعاء ولي الأمر», `p_plan` «خطة تعديل سلوك», `p_suspensions` «فصل مؤقت سابق». Log «سجل قرارات الفصل النهائي».
Body: «التاريخ: fill» · «نوع القرار: قرار إداري»; «استنادًا إلى اللوائح الداخلية للأكاديمية، وبعد دراسة سجل الطالب السلوكي ومراجعة التقارير الواردة من المعلمين والإدارة بشأن تكرار المخالفات السلوكية، وبناءً على محاضر الاجتماعات السابقة مع ولي الأمر، وعدم التزام الطالب بخطط المعالجة المقررة؛ تقرر ما يلي:»; «1- بيانات قرار الفصل»: «اسم الطالب: fill», «الصف: fill» · «اعتبارًا من تاريخ: fill»; «2- أسباب القرار (المخالفات السلوكية المتكررة)»: «جاءت أسباب القرار نتيجة ارتكاب الطالب مخالفات سلوكية متكررة منها:» + box; «3- الإجراءات الإصلاحية المتخذة قبل القرار»: table of «تنبيهات خطية متكررة.», «استدعاء ولي الأمر وعقد جلسات متابعة.», «وضع خطة تعديل سلوك لم يلتزم بها الطالب.», «فصل مؤقت لعدة مرات سابقة.», each with the chosen value or «نعم / لا»; «4- يبلغ ولي الأمر رسميًا بهذا القرار، ويسلم نسخة معتمدة عند الحضور.»; «توقيع ولي الأمر بالاستلام: ....» · «يعتمد، {boss}: ....».

### responsibility — tab «تحمل المسؤولية»
Title «تعهد وإقرار تحمل مسؤولية الطالب»; one copy; statuses بانتظار التوقيع / تم التوقيع والتسليم / مرفوض / يحتاج مراجعة (label «حالة التعهد», date «تاريخ التسليم»). Field: guardian. Log «سجل متابعة نماذج تعهد وإقرار تحمل المسؤولية».
Body: «العام الدراسي {year}»; «أنا ولي أمر الطالب: fill» · «المقيد في الصف: fill»; «أتعهد وأقر أنا ولي أمر الطالب بكامل إرادتي المعتبرة وتحت إشراف وتوجيهات الإدارة المدرسية بما يلي:»; table «البند» / «نص التعهد والإقرار»:
1. المسؤولية الكاملة عن السلوك والسلامة الشخصية — «أتحمل وحدي مسؤولية كافة تصرفات وسلوكيات ابني/ابنتي، المذكور أعلاه سواء داخل المدرسة أو خلال مشاركته في الأنشطة والفعاليات والرحلات المدرسية.»
2. الالتزام بالأنظمة واللوائح المدرسية — «أتعهد بمتابعة التزام ابني/ابنتي التام باللوائح الداخلية للمدرسة والتعليمات السلوكية وأتحمل عواقب أي مخالفة وإهمال.»
3. إخلاء مسؤولية الإدارة المدرسية — «بناءً على ما تقدم، فإنني أخلي إدارة المدرسة والمعلمين وكافة العاملين فيها من أي مسؤوليات عن أي أضرار عرضية ونتائج مترتبة على عدم التزام الطالب بالتعليمات.»

then «هذا إقرار مني بذلك، وتوقيعًا يفيد بالعلم والموافقة.»; signatures «توقيع ولي الأمر» · «توقيع الإدارة المدرسية», each with «التاريخ: / / 202».
