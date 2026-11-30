// Sends absence notices to parents on WhatsApp through SendWhats. Called from «الحضور والغياب» by the
// people who record attendance, after they have reviewed the list: nothing here runs on its own.
//
// The wording comes from the templates «absence» and «repeat» (wa_templates, edited from the «رسائل واتساب» screen),
// and every notice is kept in the archive (wa_messages). Without whatsapp_messages.sql the built-in wording is used.
//
// The batch id is the day (or the period) and the message id is the student, so pressing the button again never repeats
// a notice: SendWhats only queues the students it has not seen. Excused students are not notified.
// Daily notices go one per guardian phone: brothers absent the same day share one message naming them all.
// Secrets: SENDWHATS_API_URL, SENDWHATS_API_KEY.
// ---- shared with the other WhatsApp function (kept in each file so it can be pasted into the dashboard editor) ----
import { createClient, type SupabaseClient } from "npm:@supabase/supabase-js@2";

export const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

const MAX_PER_REQUEST = 500;   // the most SendWhats accepts in one request

export const cairoToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
export const dmy = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;

/** {الاسم} and friends; an unknown name is left as written so a typo shows in the archive instead of vanishing. */
export const fill = (text: string, vars: Record<string, string | number>) =>
  text.replace(/\{([^{}\s]+)\}/g, (all, k) => (k in vars ? String(vars[k]) : all));

export type Ctx = { user: SupabaseClient; admin: SupabaseClient | null; who: string; url: string; key: string };

/** Checks the caller (superadmin or registrar, not read-only) and SendWhats settings. Returns a Response on refusal. */
export async function open(req: Request): Promise<Ctx | Response> {
  const url = Deno.env.get("SENDWHATS_API_URL");
  const key = Deno.env.get("SENDWHATS_API_KEY");
  if (!url || !key) return json({ error: "SENDWHATS_API_URL and SENDWHATS_API_KEY are not set for this function" }, 500);
  const user = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: req.headers.get("Authorization") ?? "" } },
  });
  const { data: role, error } = await user.rpc("my_role");
  if (error || (role !== "superadmin" && role !== "registrar")) return json({ error: "forbidden" }, 403);
  const { data: readOnly } = await user.rpc("my_read_only");
  if (readOnly === true) return json({ error: "forbidden" }, 403);
  const { data: u } = await user.auth.getUser();
  const sr = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");
  const admin = sr ? createClient(Deno.env.get("SUPABASE_URL")!, sr) : null;
  return { user, admin, who: u?.user?.email ?? "", url: url.replace(/\/+$/, ""), key };
}

/** The saved wording of a template, or the fallback when the table or the row is missing. */
export async function template(ctx: Ctx, key: string, fallback: string) {
  const { data } = await ctx.user.from("wa_templates").select("body").eq("key", key).maybeSingle();
  return (data?.body as string | undefined)?.trim() || fallback;
}

export type Out = { externalId: string; phone: string; text: string; studentIds: string[]; names: string };

/**
 * Queues the messages in one SendWhats batch and archives them (also the ones without a phone).
 * Safe to repeat: SendWhats only queues what it has not seen in this batch, and the archive keeps one row per message.
 */
export async function sendBatch(ctx: Ctx, batchId: string, kind: string, title: string, msgs: Out[], noPhone: Out[]) {
  let queued = 0, alreadySent = 0;
  const rejected = new Map<string, string>();
  for (let i = 0; i < msgs.length; i += MAX_PER_REQUEST) {
    const res = await fetch(`${ctx.url}/api/v1/external/messages`, {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-Api-Key": ctx.key },
      body: JSON.stringify({ batchId, messages: msgs.slice(i, i + MAX_PER_REQUEST).map(({ externalId, phone, text }) => ({ externalId, phone, text })) }),
    });
    const out = await res.json().catch(() => null);
    if (!res.ok) {
      // every number in this part invalid: SendWhats refuses the request; archive them as rejected and go on
      if (res.status === 400 && /valid phone/i.test(out?.error?.message ?? "")) {
        msgs.slice(i, i + MAX_PER_REQUEST).forEach((m) => rejected.set(m.externalId, "رقم غير صالح"));
        continue;
      }
      await archive(ctx, batchId, kind, title, msgs.slice(0, i), noPhone, rejected);
      return { error: out?.error?.message ?? `SendWhats answered ${res.status}`, queued };
    }
    queued += out.queued;
    alreadySent += out.alreadyKnown;
    for (const r of out.rejected ?? []) rejected.set(r.externalId, r.reason);
  }
  await archive(ctx, batchId, kind, title, msgs, noPhone, rejected);
  return { batchId, queued, alreadySent, rejected: rejected.size, noPhone: noPhone.map((m) => m.names) };
}

async function archive(ctx: Ctx, batchId: string, kind: string, title: string, msgs: Out[], noPhone: Out[], rejected: Map<string, string>) {
  if (!ctx.admin) return;
  const row = (m: Out, status: string, error: string | null) => ({
    batch_id: batchId, external_id: m.externalId, kind, title, student_ids: m.studentIds, names: m.names,
    phone: m.phone, body: m.text, status, error, created_by: ctx.who,
  });
  const rows = msgs.map((m) => rejected.has(m.externalId) ? row(m, "rejected", rejected.get(m.externalId)!) : row(m, "queued", null))
    .concat(noPhone.map((m) => row(m, "nophone", "لا رقم واتساب ولا جوال")));
  // ignoreDuplicates: a repeated press keeps the first row and its status
  for (let i = 0; i < rows.length; i += 500) {
    await ctx.admin.from("wa_messages").upsert(rows.slice(i, i + 500), { onConflict: "batch_id,external_id", ignoreDuplicates: true });
  }
}

/** Asks SendWhats where each message of the batches stands and writes it to the archive. */
export async function refresh(ctx: Ctx, batchIds: string[]) {
  if (!ctx.admin) return { error: "SUPABASE_SERVICE_ROLE_KEY is missing" };
  let updated = 0;
  const failed: string[] = [];
  for (const b of batchIds.slice(0, 60)) {
    const res = await fetch(`${ctx.url}/api/v1/external/batches/${encodeURIComponent(b)}`, { headers: { "X-Api-Key": ctx.key } });
    if (!res.ok) { failed.push(`${b}: ${res.status}`); continue; }
    const out = await res.json().catch(() => null);
    for (const m of out?.messages ?? []) {
      const { error } = await ctx.admin.from("wa_messages")
        .update({ status: m.status, sent_at: m.sentAt, delivered_at: m.deliveredAt, error: m.error ?? null })
        .eq("batch_id", b).eq("external_id", m.externalId).not("status", "in", "(rejected,nophone)");
      if (!error) updated++;
      else failed.push(`${b}/${m.externalId}: ${error.message}`);
    }
  }
  return { updated, failed };
}
// ---- end of shared part ----

const ABSENCE = "السلام عليكم ورحمة الله وبركاته،\nنحيطكم علمًا بغياب الطالب/ـة {الاسم} عن المدرسة اليوم {التاريخ}.\nإدارة المدرسة";
const REPEAT = "السلام عليكم ورحمة الله وبركاته،\nنحيطكم علمًا بتكرر غياب الطالب/ـة {الاسم}، إذ غاب {العدد} أيام خلال الفترة من {من} إلى {إلى}.\nنأمل متابعة انتظامه/ـا في الدوام والتواصل مع إدارة المدرسة عند وجود ظرف.\nإدارة المدرسة";

type St = { full_name: string; whatsapp: string; phone: string; class_name: string | null; guardian_name: string | null };
// same as send-whatsapp: one guardian number however it was typed (Arabic digits, 0…, 00…)
const digits = (p: string) => {
  const t = p.replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x660)).replace(/\D/g, "");
  return /^0\d{10}$/.test(t) ? "2" + t : /^00/.test(t) ? t.slice(2) : t;
};
const join = (a: string[]) => [...new Set(a.filter(Boolean))].join(" و");
const SEL = "student_id, students(full_name, whatsapp, phone, class_name, guardian_name)";

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "method not allowed" }, 405);
  const ctx = await open(req);
  if (ctx instanceof Response) return ctx;
  const body = await req.json().catch(() => ({}));
  const only = typeof body?.student_id === "string" && body.student_id ? body.student_id : null;
  const vars = (s: St) => ({ "الاسم": s.full_name, "الاسم_الأول": s.full_name.split(/\s+/)[0], "الشعبة": s.class_name ?? "", "ولي_الأمر": s.guardian_name || "ولي الأمر", "الأكاديمية": String(body?.school ?? "").slice(0, 120) });
  const split = (rows: { student_id: string; s: St | null; text: string }[]) => {
    const msgs: Out[] = [], noPhone: Out[] = [];
    for (const r of rows) {
      const ph = (r.s?.phone || "").trim(); // جوال ولي الأمر فقط (الواتساب للطالب)
      const m = { externalId: r.student_id, phone: ph, text: r.text, studentIds: [r.student_id], names: r.s?.full_name ?? r.student_id };
      (ph ? msgs : noPhone).push(m);
    }
    return { msgs, noPhone };
  };

  // Repeated-absence notices: { repeat: { from, to, min }, student_id? }. The counts are taken here from the attendance table,
  // never from the page, and each student gets one notice per period (batch id = the period).
  const rep = body?.repeat;
  if (rep) {
    const from = String(rep.from ?? ""), to = String(rep.to ?? ""), min = Number(rep.min);
    const okDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s);
    if (!okDay(from) || !okDay(to) || from > to || !(min >= 2) || (Date.parse(to) - Date.parse(from)) / 864e5 > 40) return json({ error: "bad period" }, 400);
    let rq = ctx.user.from("attendance").select(SEL).eq("status", "absent").gte("day", from).lte("day", to);
    if (only) rq = rq.eq("student_id", only);
    const { data: ar, error: re } = await rq;
    if (re) return json({ error: re.message }, 502);
    const cnt = new Map<string, { n: number; s: St | null }>();
    for (const r of ar ?? []) {
      const e = cnt.get(r.student_id) ?? { n: 0, s: r.students as unknown as St | null };
      e.n++; cnt.set(r.student_id, e);
    }
    const tpl = await template(ctx, "repeat", REPEAT);
    const rows = [...cnt].filter(([, e]) => e.n >= min && e.s).map(([id, e]) => ({
      student_id: id, s: e.s, text: fill(tpl, { ...vars(e.s!), "العدد": e.n, "من": dmy(from), "إلى": dmy(to), "التاريخ": dmy(cairoToday()) }),
    }));
    const { msgs, noPhone } = split(rows);
    const r = await sendBatch(ctx, `repeat-${from}-${to}`, "repeat", `تكرار الغياب ${dmy(from)} – ${dmy(to)}`, msgs, noPhone);
    return json({ from, to, ...r }, "error" in r ? 502 : 200);
  }

  // Always today: a late notice about an old day would read as a new absence.
  // One message per guardian phone: brothers absent the same day are named together in {الاسم} («أحمد ومحمد»).
  // The whole day is read even for one student, so pressing a child's button also tells about his absent brothers.
  const day = cairoToday(), batchId = `absence-${day}`;
  const { data: rows, error } = await ctx.user.from("attendance").select(SEL).eq("day", day).eq("status", "absent");
  if (error) return json({ error: error.message }, 502);
  // Children already told about today (also when they were sent alone, before a brother was marked absent) are left out,
  // so a later press never repeats them. Without the archive table SendWhats' own check is all there is.
  const told = new Set<string>();
  const { data: sent } = await ctx.user.from("wa_messages").select("student_ids").eq("batch_id", batchId).not("status", "in", "(rejected,nophone)");
  for (const m of sent ?? []) for (const id of (m.student_ids as string[] | null) ?? []) told.add(id);
  if (only && told.has(only)) return json({ day, queued: 0, alreadySent: 1, rejected: 0, noPhone: [] });

  const tpl = await template(ctx, "absence", ABSENCE);
  const groups = new Map<string, { id: string; s: St }[]>();
  const noPhone: Out[] = [];
  const kids = (rows ?? []).map((r) => ({ id: r.student_id as string, s: r.students as unknown as St | null }))
    .filter((k): k is { id: string; s: St } => !!k.s && !told.has(k.id))
    .sort((a, b) => a.s.full_name.localeCompare(b.s.full_name, "ar"));
  for (const k of kids) {
    const ph = (k.s.phone || "").trim(); // جوال ولي الأمر فقط (الواتساب للطالب)
    if (!ph) { noPhone.push({ externalId: k.id, phone: "", text: fill(tpl, { ...vars(k.s), "التاريخ": dmy(day) }), studentIds: [k.id], names: k.s.full_name }); continue; }
    const key = "tel" + digits(ph);
    groups.set(key, [...(groups.get(key) ?? []), k]);
  }
  let fam = [...groups.values()];
  if (only) fam = fam.filter((g) => g.some((k) => k.id === only));
  const msgs: Out[] = fam.map((g) => {
    const s = g[0].s;
    const text = fill(tpl, {
      ...vars(s),
      "الاسم": join(g.map((k) => k.s.full_name)),
      "الاسم_الأول": join(g.map((k) => k.s.full_name.split(/\s+/)[0])),
      "الشعبة": join(g.map((k) => k.s.class_name ?? "")),
      "ولي_الأمر": g.map((k) => k.s.guardian_name).find(Boolean) || "ولي الأمر",
      "التاريخ": dmy(day),
    });
    // one child keeps the student id (as before); brothers get their ids together, so a new grouping is a new message
    const ids = g.map((k) => k.id);
    return { externalId: ids.length === 1 ? ids[0] : "f" + ids.map((id) => id.slice(0, 8)).sort().join(""), phone: s.phone.trim(), text, studentIds: ids, names: g.map((k) => k.s.full_name).join("، ") };
  });
  const noPh = only ? noPhone.filter((m) => m.externalId === only) : noPhone;
  if (!msgs.length) return json({ day, queued: 0, alreadySent: 0, rejected: 0, noPhone: noPh.map((m) => m.names) });
  const r = await sendBatch(ctx, batchId, "absence", `غياب ${dmy(day)}`, msgs, noPh);
  return json({ day, students: msgs.reduce((n, m) => n + m.studentIds.length, 0), names: msgs.map((m) => m.names).join("، "), ...r }, "error" in r ? 502 : 200);
});
