# Psychological Support Section Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add a confidential «الدعم النفسي» section run by a new `counselor` account, with director approval of sessions and group lessons.

**Architecture:** One SQL file (`supabase/psych.sql`) owns the tables, access rules and server functions, keyed on the account's stored role. The UI is two files in the site's single global scope: pure data/logic (`js/psych-data.js`) and screen plus print (`js/psych.js`), with small hooks in `core.js`, `router.js`, `print.js`, `admin.js`.

**Tech Stack:** Plain HTML/JS (no framework), Arabic RTL, Supabase (Postgres + RLS), `node:test` + `@electric-sql/pglite`.

**Spec:** `docs/superpowers/specs/2026-12-26-psych-support-design.md`

**Reference implementation (read, do not copy blindly):** `d:/forsan` on `main`: `supabase/23_psych_support.sql`, `set_psych_status` in `supabase/17_permissions.sql`, `js/psych-data.js`, `js/psych.js`, `js/psych-docs.js`. Its helpers (`FG`, `F.AFF`, `F.openEditor`) do not exist here.

## Global Constraints

- Work only in this worktree, branch `psych-support`. No push, no merge, no SQL against the real Supabase: each needs the owner's word.
- Never delete or reset data. SQL files are additive and safe to re-run.
- All JS files share one scope: every new top-level name starts with `psy`/`PSY`. `node tools/check.js` must pass (it also forbids one SQL function defined in two files).
- Change `var APP_BUILD` in `index.html` with any UI change.
- Stored role value: `counselor`; label «مرشد نفسي». Unit name: «وحدة الإرشاد النفسي والتوجيه الطلابي».
- RLS for psych tables never calls `my_role()`.
- Free text: at most 4000 characters per field. Statuses: `draft`, `review`, `approved`.
- Tests use invented names only. No real student data in the repo.
- User-facing text is Arabic. Every value from the database goes through `esc()`.
- Tests: `cd tools/psych-test && npm install` once, then from the repo root `node --test tools/psych-test/*.test.mjs`. Never run other files in `tools/` as tests, and never `npm --prefix`.

## Review Focus

1. A manager with a granted screen (request header `x-act-area`) reads psych records → must get zero rows. (Task 1)
2. An old SQL file is re-run after a counselor account exists → must not fail on the role constraint. (Task 1)
3. A student is deleted or renamed → the delete succeeds and the record keeps the saved name and class. (Task 1)
4. The page re-renders (sync button, data reload) while a form is half-typed → the text stays, or the user is warned first. (Task 3)
5. A stale tab saves or approves after the record changed → refused, and the typed text stays on screen. (Tasks 1, 4)

---

### Task 1: Database

**Files:**
- Create: `supabase/psych.sql`, `tools/psych-test/package.json`, `tools/psych-test/stub.mjs`, `tools/psych-test/sql.test.mjs`
- Modify: `supabase/attendance_clerk.sql`, `supabase/manager.sql`, `supabase/registrar.sql`, `supabase/teacher_accounts.sql` (add `'counselor'` to the `profiles_role_check` list; nothing else), `.gitignore` (`tools/psych-test/node_modules/`)

**Interfaces:**
- Produces:
  - `psych_role() returns text` — `'admin'` (superadmin), `'counselor'`, `'director'` (manager, `read_only` not true, `role_title` <> `general_supervisor`), else `''`. Reads `profiles` by `auth.uid()`; missing optional columns read through `to_jsonb(p)`.
  - Tables `psych_consultations`, `psych_followups`, `psych_sessions`, `psych_groups`: columns and checks as in the Forsan file, except `student_id uuid references students(id) on delete set null`, `student_name text` and `class_name text` stamped by trigger, and `psych_groups.class_names text[]` (1–30, client-written).
  - `psych_students() returns table(id uuid, full_name text, class_name text)` — empty for `''`.
  - `set_psych_status(p_kind text, p_id uuid, p_to text, p_note text, p_seen timestamptz) returns void`, `p_kind` in `session|group`.
  - `psych_restore(p_table text, p_rows jsonb) returns int` — `admin` only, the four tables only, inserts missing ids verbatim (`on conflict (id) do nothing`), returns the number added.
- Trigger `psych_stamp()` sets `created_by`, `created_by_name` (from `profiles.full_name`), `student_name`, `class_name`, `updated_at`; it returns the row unchanged when `current_setting('psych.restore', true) = 'on'` (set only inside `psych_restore`). A `student_id` set to null by the delete cascade keeps the saved name and class.
- Grants: `select, delete` on the tables; column-level `insert/update` that exclude every server-set column; nothing to `anon`.
- Policies: select when `psych_role() <> ''`; insert, update, delete when `psych_role() in ('counselor','admin')`; for sessions and groups, update and delete also require `status = 'draft'`.

- [ ] **Step 1: Write the stub and failing tests**

`stub.mjs` exports `makeDb()`: PGlite with roles `anon`, `authenticated`, schema `auth` with `auth.uid()` from setting `test.uid`, tables `profiles(id uuid pk, email, full_name, role, read_only bool, role_title text, perms text[])` with the current role check, `students(id uuid pk, full_name, class_name, status)`, `my_role()` copied from `supabase/staff_perms.sql` (with `perm_blocked`), then `supabase/psych.sql`; and `as(uid, headers?)` to run a query as `authenticated`. Seed accounts: counselor, director, admin, general supervisor, observer (`read_only`), supervisor, teacher.

Tests in `sql.test.mjs` (one `test()` each):
- counselor inserts a consultation; server fills `student_name`, `class_name`, `created_by_name`.
- director and admin read it; general supervisor, observer, supervisor, teacher and anon get zero rows or permission denied.
- manager holding `perms = {students}` with header `x-act-area: students` reads zero rows and cannot insert, while `my_role()` in that same request returns `superadmin`.
- director cannot insert, update or delete.
- client cannot write `status`, `approved_by`, `created_by_name`, `student_name`.
- draft → review by counselor; counselor cannot then edit or delete; director approves; director returns to draft only with a non-empty note.
- counselor cannot approve; director cannot send a draft.
- `set_psych_status` with an old `p_seen` raises.
- deleting the student succeeds; the record keeps name and class with `student_id` null.
- `psych_students()` returns three columns; empty for teacher.
- `psych_restore` adds a deleted approved session with its status intact, skips existing ids, and raises for counselor.
- running `psych.sql` twice succeeds and keeps rows.
- every file in `supabase/*.sql` that defines `profiles_role_check` lists `'counselor'`.

- [ ] **Step 2: Run to verify they fail** — Expected: FAIL, `supabase/psych.sql` not found.
- [ ] **Step 3: Write `supabase/psych.sql` and edit the four role lists.** Head comment: what it adds, that it is safe to re-run, run it after `students.sql` and `manager.sql`; stop with an Arabic error if `students` or `my_role()` is missing. The file drops and re-adds `profiles_role_check` with `counselor` included.
- [ ] **Step 4: Run tests and `node tools/check.js`** — Expected: all pass; check reports success.
- [ ] **Step 5: Commit** — `Add psychological support tables and access rules`

---

### Task 2: Shared logic

**Files:**
- Create: `js/psych-data.js`, `tools/psych-test/data.test.mjs`
- Modify: `index.html` (loader list: `'psych-data', 'psych'` before `'print'`, added in Task 3; `'psych-data'` now)

**Interfaces:**
- Consumes: global `norm(text)` (tests supply it).
- Produces: `var PSY` with `KINDS, SOURCES, DOMAINS, PROBLEMS, STATUS, UNIT, MAX = 4000`; `psyFilter(rows, f)` with `f = {from,to,kind,cls,name}`; `psyStats(data, f)` with `data = {consultations,followups,sessions,groups}`; `psyActions(row, role)` → array of `edit|view|send|delete|approve|return|print` (`role` = `psych_role()` values); `psyDocHtml(kind, row, dayName, dateText)` → printable body without signatures.

- [ ] **Step 1: Failing tests** (load the file with `node:vm`):
  - `psyFilter` matches the saved `class_name` for student records, `class_names` for groups; name search uses `student_name` or `topic`.
  - `psyStats` counts inside the period only; approved counts.
  - `psyActions`: counselor draft → `edit,send,delete,print`; counselor review → `view,print`; director draft → `view,print`; director review → `view,approve,return,print`; director approved → `view,return,print`; admin draft → `edit,send,delete,print`.
  - `psyDocHtml` escapes `<b>` in names and text, and shows the approval date only when approved.
- [ ] **Step 2: Run** — Expected: FAIL, file not found.
- [ ] **Step 3: Implement.** Labels copied verbatim from the Forsan `psych-data.js`.
- [ ] **Step 4: Run tests and `node tools/check.js`** — Expected: pass.
- [ ] **Step 5: Commit** — `Add psychological support constants and logic`

---

### Task 3: Screen, counselor account, consultations and follow-ups

**Files:**
- Create: `js/psych.js`
- Modify: `js/core.js`, `js/router.js`, `js/admin.js`, `index.html` (loader, CSS `.psy-*`, `APP_BUILD`)
- Test: `tools/psych-test/ui.test.mjs`

**Interfaces:**
- Consumes: Task 1 tables and `psych_students()`; Task 2 `PSY`, `psyFilter`.
- Produces: `psyRole()` (from `S.baseProfile || S.profile`, mirrors `psych_role()`), `renderPsych()`, `psyLoad()`, `ui.psy = {tab, f, edit: {table, id, updated_at, values} | null}`, route `#/psych`.

Wiring:
- `core.js`: `ROLES.counselor`; `isCounselor()`; `PERM_SKIP` gains `'psych'`; `navModel0` returns only «الدعم النفسي» for the counselor; `navModelRole` adds it for `psyRole()` `director|admin` (group «الطلاب»); an icon; `activeKey`/`pageLabel` `psych`; `loadAll` for the counselor loads `settings` only; `doSync` refuses, with a toast, while `ui.psy.edit` is set.
- `router.js`: the `psych` route when `psyRole()`; a counselor on any other route except `#/mine`, `#/papers`, `#/signatures` is sent to `#/psych`.
- `admin.js`: counselor option in the new-account form and role select, shown only when `psych_sessions` is readable. Creation calls `create_user_account` with `viewer`, then updates the profile to `counselor`; on the second failure say the account exists as «مشاهد».
- Form values live in `ui.psy.edit.values` (updated on input) so a re-render never loses text. Save with `update … eq(id) eq(updated_at)`; zero rows → message, form stays.
- Student choice: search box over `psych_students()` by name, one selection.
- Excel through `loadXlsx()`. «طباعة السجل» arrives with Task 4.

- [ ] **Step 1: Failing test** `ui.test.mjs`: load `psych-data.js` + `psych.js` in `node:vm` with stubs; assert `psyRole()` for the seven account shapes of Task 1, and that the form HTML built from `ui.psy.edit.values` contains the typed text, escaped.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement** consultations (with «فتح جلسة» and «إضافة للمتابعة»), follow-ups, statistics.
- [ ] **Step 4: Run tests and check** — Expected: pass.
- [ ] **Step 5: Try in a real browser** with a fake `supabase` client backed by PGlite (real RLS): counselor sees one menu item and no other screen by URL; adds a consultation; sync with a form open warns; 390px width has no horizontal scroll; director sees rows and no edit buttons; no console errors.
- [ ] **Step 6: Commit** — `Add the psychological support screen and counselor account`

---

### Task 4: Sessions, group lessons, approval, printing

**Files:**
- Modify: `js/psych.js`, `js/print.js` (`else if (pendingPsy) buildPsySheet(pendingPsy);` in `buildCurrentSheet`, and reset it with the others), `index.html`
- Test: `tools/psych-test/ui.test.mjs`

**Interfaces:**
- Consumes: `psyActions`, `psyDocHtml`, `set_psych_status`, `reportHead`, `reportSigns`, `principalTitle`, `principalName`, `schoolClasses()`, `printNow`.
- Produces: `var pendingPsy`, `buildPsySheet(job)` with `job = {title, info, body, signs}` or `{title, head, rows}`.

- Classes for group lessons: checkboxes from `schoolClasses()` plus any class already saved on the record. No inner scrolling and no `max-height` on their container.
- Signatures: «المرشد النفسي» (sent_by, else created_by_name) and `principalTitle()` (approved_by when approved, else `principalName()`).
- «عرض» shows the full text in readable blocks, not disabled inputs.
- Sending a session or lesson whose text fields are all empty is refused in the UI.

- [ ] **Step 1: Failing tests:** `buildPsySheet` output contains both signature titles and the escaped body; an empty draft is refused by `psyCanSend(row)`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run tests and check** — Expected: pass.
- [ ] **Step 5: Browser:** send → director returns with note → edit → stale second tab refused with text kept → approve; print a session and a log to PDF and look at both.
- [ ] **Step 6: Commit** — `Add individual sessions and group lessons with director approval`

---

### Task 5: Backup and docs

**Files:**
- Modify: `js/admin.js` (`BACKUP_TABLES`, restore), `supabase/auto_backup.sql` (table array only), `docs/` setup notes, `index.html` (`APP_BUILD`)
- Test: `tools/psych-test/data.test.mjs`

**Interfaces:**
- Consumes: `psych_restore(p_table, p_rows)`.

- Add the four tables to both backup lists with Arabic labels. In `restoreBackup`, tables flagged `rpc: 'psych_restore'` go through that function instead of `upsert`.
- Setup note, in order: download a backup; run `psych.sql`; re-run `auto_backup.sql`; publish the site; create the counselor account from «الإعدادات والمستخدمون».

- [ ] **Step 1: Failing test:** the four names appear in both `BACKUP_TABLES` and `backup_dump`, each flagged for `psych_restore`.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run all tests and `node tools/check.js`** — Expected: pass, `git status` clean after commit.
- [ ] **Step 5: Commit** — `Include psychological support records in backups`
