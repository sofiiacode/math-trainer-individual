// Edge Function vk-reminders — напоминания во ВКонтакте.
// Вызовы из тренажёра (с токеном вошедшего пользователя):
//   status | link | save | test | unlink
// Вызов по расписанию (pg_cron, заголовок x-cron-secret):
//   tick — разослать напоминания тем, у кого наступило время.
// Настройки (VK_TOKEN, VK_GROUP, CRON_SECRET, TRAINER_URL): Secrets или таблица vk_config.
// Разворачивать с выключенной проверкой JWT (Verify JWT = off):
// пользователь проверяется вручную, cron — по секрету.
import { createClient } from "npm:@supabase/supabase-js@2";

const VK_API = "https://api.vk.com/method/messages.send";
const VK_VERSION = "5.199";
const CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"; // без 0/O и 1/I
const CODE_TTL_MIN = 15;

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-cron-secret",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const admin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
  { auth: { persistSession: false } },
);

// Настройки: сначала Secrets Edge Functions, иначе таблица public.vk_config
// (закрыта RLS, читается только service_role). Кэш на 60 секунд.
let configCache: { at: number; values: Record<string, string> } | null = null;
async function config(name: string): Promise<string | undefined> {
  const fromEnv = Deno.env.get(name);
  if (fromEnv) return fromEnv;
  if (!configCache || Date.now() - configCache.at > 60_000) {
    const { data } = await admin.from("vk_config").select("key, value");
    configCache = { at: Date.now(), values: Object.fromEntries((data ?? []).map((r: { key: string; value: string }) => [r.key, r.value])) };
  }
  return configCache.values[name] || undefined;
}

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });
}
function fail(error: string, status = 400) {
  return json({ ok: false, error }, status);
}

// ---------- время в часовом поясе пользователя ----------
const WEEKDAYS: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };
function localParts(timeZone: string, at = new Date()) {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone, year: "numeric", month: "2-digit", day: "2-digit",
      hour: "2-digit", minute: "2-digit", hourCycle: "h23", weekday: "short",
    }).formatToParts(at).map((p) => [p.type, p.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    hm: `${parts.hour}:${parts.minute}`,
    weekday: WEEKDAYS[parts.weekday] ?? 0,
  };
}
function validTimeZone(tz: unknown): tz is string {
  if (typeof tz !== "string" || tz.length > 64) return false;
  try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return true; } catch { return false; }
}

// ---------- ВКонтакте ----------
async function randomId(seed: string) {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed)));
  return new DataView(hash.buffer).getInt32(0) & 0x7fffffff;
}
// random_id: ВК не доставит второе сообщение с тем же random_id пользователю,
// поэтому повторная отправка того же напоминания не создаёт дубль.
async function vkSend(userId: number, message: string, seed: string) {
  const token = await config("VK_TOKEN");
  if (!token) return { ok: false, error: "VK_TOKEN не задан" };
  const body = new URLSearchParams({
    access_token: token, v: VK_VERSION, user_id: String(userId),
    random_id: String(await randomId(seed)), message,
  });
  try {
    const res = await fetch(VK_API, { method: "POST", body, signal: AbortSignal.timeout(10000) });
    const data = await res.json();
    if (data.error) return { ok: false, error: `${data.error.error_code}: ${data.error.error_msg}`, code: data.error.error_code };
    return { ok: true };
  } catch (e) {
    return { ok: false, error: `Сеть: ${String(e)}` };
  }
}
function vkUserMessage(code?: number) {
  if (code === 901) return "Бот не может написать: открой чат с сообществом и нажми «Разрешить сообщения».";
  if (code === 5) return "Ключ сообщества недействителен — проверь VK_TOKEN.";
  return "ВКонтакте не принял сообщение. Попробуй ещё раз позже.";
}

// ---------- текст напоминания ----------
async function weakTopic(userId: string) {
  const { data } = await admin.from("trainer_events").select("topic, correct")
    .eq("user_id", userId).eq("event_type", "answer")
    .order("created_at", { ascending: false }).limit(50);
  const stats = new Map<string, { n: number; ok: number }>();
  for (const row of data ?? []) {
    if (!row.topic) continue;
    const s = stats.get(row.topic) ?? { n: 0, ok: 0 };
    s.n++; if (row.correct) s.ok++;
    stats.set(row.topic, s);
  }
  let worst: { topic: string; rate: number } | null = null;
  for (const [topic, s] of stats) {
    if (s.n < 2) continue;
    const rate = s.ok / s.n;
    if (!worst || rate < worst.rate) worst = { topic, rate };
  }
  return worst;
}
async function buildMessage(userId: string, kind: "reminder" | "test") {
  const lines = [kind === "test"
    ? "Это тестовое напоминание от тренажёра по математике 🐶 Всё подключено!"
    : "Привет! Это тренажёр по математике 🐶 Сегодня ещё не было ни одной задачи — 5 минут хватит, чтобы не потерять темп."];
  const worst = await weakTopic(userId);
  if (worst) lines.push(`Стоит повторить: ${worst.topic} (точность ${Math.round(worst.rate * 100)}%).`);
  const url = await config("TRAINER_URL");
  if (url) lines.push(`Открыть тренажёр: ${url}`);
  return lines.join("\n");
}
async function log(userId: string, kind: string, status: string, localDate: string | null, vkError?: string) {
  await admin.from("vk_reminder_log").insert({ user_id: userId, kind, status, local_date: localDate, vk_error: vkError ?? null });
}

async function trainedToday(userId: string, timeZone: string, today: string) {
  const since = new Date(Date.now() - 48 * 3600 * 1000).toISOString();
  const { data } = await admin.from("trainer_events").select("created_at")
    .eq("user_id", userId).eq("event_type", "answer").gte("created_at", since)
    .order("created_at", { ascending: false }).limit(1);
  return Boolean(data?.[0] && localParts(timeZone, new Date(data[0].created_at)).date === today);
}

// ---------- рассылка по расписанию ----------
async function tick() {
  const { data: rows, error } = await admin.from("vk_reminders")
    .select("user_id, vk_user_id, days, remind_time, timezone, only_if_idle, last_sent_on")
    .eq("enabled", true).not("vk_user_id", "is", null);
  if (error) return { sent: 0, failed: 0, skipped: 0, error: error.message };
  let sent = 0, failed = 0, skipped = 0;
  for (const row of rows ?? []) {
    const tz = validTimeZone(row.timezone) ? row.timezone : "Europe/Moscow";
    const now = localParts(tz);
    if (!row.days.includes(now.weekday)) continue;
    if (now.hm < String(row.remind_time).slice(0, 5)) continue;
    if (row.last_sent_on === now.date) continue;
    if (row.only_if_idle && await trainedToday(row.user_id, tz, now.date)) {
      // Уже занимался: на сегодня напоминание не нужно.
      await admin.from("vk_reminders").update({ last_sent_on: now.date }).eq("user_id", row.user_id);
      await log(row.user_id, "reminder", "skipped", now.date, "уже занимался сегодня");
      skipped++; continue;
    }
    // Захватываем запись атомарно: параллельный запуск не отправит второе сообщение.
    let claim = admin.from("vk_reminders").update({ last_sent_on: now.date }).eq("user_id", row.user_id);
    claim = row.last_sent_on ? claim.eq("last_sent_on", row.last_sent_on) : claim.is("last_sent_on", null);
    const { data: claimed } = await claim.select("user_id");
    if (!claimed?.length) continue;
    const result = await vkSend(row.vk_user_id, await buildMessage(row.user_id, "reminder"), `${row.user_id}:${now.date}:reminder`);
    if (result.ok) { await log(row.user_id, "reminder", "sent", now.date); sent++; }
    else {
      // Возвращаем отметку, чтобы следующий запуск повторил отправку.
      await admin.from("vk_reminders").update({ last_sent_on: row.last_sent_on }).eq("user_id", row.user_id);
      await log(row.user_id, "reminder", "failed", now.date, result.error);
      failed++;
    }
  }
  return { sent, failed, skipped };
}

// ---------- обработчик ----------
Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return fail("Метод не поддерживается", 405);
  let body: Record<string, unknown>;
  try { body = await req.json(); } catch { return fail("Некорректный запрос"); }
  const action = body.action;

  if (action === "tick") {
    const secret = await config("CRON_SECRET");
    if (!secret || req.headers.get("x-cron-secret") !== secret) return fail("Нет доступа", 401);
    return json({ ok: true, ...(await tick()) });
  }

  const token = (req.headers.get("Authorization") ?? "").replace(/^Bearer\s+/i, "");
  const { data: auth } = token ? await admin.auth.getUser(token) : { data: { user: null } };
  const user = auth?.user;
  if (!user) return fail("Войди в тренажёр, чтобы настроить напоминания", 401);

  const { data: row } = await admin.from("vk_reminders").select("*").eq("user_id", user.id).maybeSingle();

  if (action === "status") {
    return json({
      ok: true,
      linked: Boolean(row?.vk_user_id),
      settings: row ? {
        enabled: row.enabled, days: row.days, time: String(row.remind_time).slice(0, 5),
        timezone: row.timezone, onlyIfIdle: row.only_if_idle,
      } : null,
    });
  }

  if (action === "link") {
    const group = await config("VK_GROUP");
    if (!group) return fail("Сообщество ВК не настроено (VK_GROUP)", 500);
    const bytes = crypto.getRandomValues(new Uint8Array(6));
    const code = [...bytes].map((b) => CODE_ALPHABET[b % CODE_ALPHABET.length]).join("");
    const expires = new Date(Date.now() + CODE_TTL_MIN * 60 * 1000).toISOString();
    const { error } = await admin.from("vk_reminders").upsert(
      { user_id: user.id, link_code: code, link_code_expires: expires, updated_at: new Date().toISOString() },
      { onConflict: "user_id" },
    );
    if (error) return fail("Не удалось создать код подключения", 500);
    return json({ ok: true, code, url: `https://vk.me/${encodeURIComponent(group)}?ref=${code}`, expiresInMin: CODE_TTL_MIN });
  }

  if (action === "save") {
    const days = Array.isArray(body.days) ? [...new Set(body.days.map(Number))].filter((d) => Number.isInteger(d) && d >= 1 && d <= 7).sort() : [];
    const time = typeof body.time === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(body.time) ? body.time : null;
    if (!days.length) return fail("Выбери хотя бы один день");
    if (!time) return fail("Укажи время в формате ЧЧ:ММ");
    const timezone = validTimeZone(body.timezone) ? body.timezone : "Europe/Moscow";
    const changes = {
      user_id: user.id, days, remind_time: time, timezone,
      enabled: body.enabled !== false, only_if_idle: body.onlyIfIdle !== false,
      updated_at: new Date().toISOString(),
    };
    const { error } = await admin.from("vk_reminders").upsert(changes, { onConflict: "user_id" });
    if (error) return fail("Не удалось сохранить настройки", 500);
    return json({ ok: true });
  }

  if (action === "test") {
    if (!row?.vk_user_id) return fail("Сначала подключи ВКонтакте");
    const tz = validTimeZone(row.timezone) ? row.timezone : "Europe/Moscow";
    const today = localParts(tz).date;
    const result = await vkSend(row.vk_user_id, await buildMessage(user.id, "test"), `${user.id}:test:${crypto.randomUUID()}`);
    await log(user.id, "test", result.ok ? "sent" : "failed", today, result.ok ? undefined : result.error);
    return result.ok ? json({ ok: true }) : fail(vkUserMessage(result.code), 502);
  }

  if (action === "unlink") {
    await admin.from("vk_reminders").update({
      vk_user_id: null, linked_at: null, enabled: false, link_code: null, link_code_expires: null,
      updated_at: new Date().toISOString(),
    }).eq("user_id", user.id);
    return json({ ok: true });
  }

  return fail("Неизвестное действие");
});
