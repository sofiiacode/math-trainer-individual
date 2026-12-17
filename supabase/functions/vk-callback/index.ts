// Edge Function vk-callback — сервер Callback API сообщества ВКонтакте.
// ВК присылает сюда события. Мы обрабатываем два:
//   confirmation — подтверждение адреса сервера (возвращаем строку VK_CONFIRMATION);
//   message_new  — человек написал боту. Если в сообщении есть код подключения
//                  (из ссылки vk.me/...?ref=КОД или введённый вручную), привязываем
//                  его ВК к аккаунту тренажёра.
// Разворачивать с выключенной проверкой JWT: ВК не присылает токен Supabase,
// подлинность события проверяется по секретному ключу VK_SECRET.
// Настройки (VK_TOKEN, VK_SECRET, VK_CONFIRMATION): Secrets или таблица vk_config.
// На любое событие отвечаем "ok", иначе ВК будет повторять отправку.
import { createClient } from "npm:@supabase/supabase-js@2";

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
const OK = () => new Response("ok", { headers: { "Content-Type": "text/plain" } });
const CODE_RE = /\b[A-HJ-NP-Z2-9]{6}\b/;

async function reply(userId: number, message: string, seed: string) {
  const token = await config("VK_TOKEN");
  if (!token) return;
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(seed)));
  const randomId = new DataView(hash.buffer).getInt32(0) & 0x7fffffff;
  const body = new URLSearchParams({
    access_token: token, v: "5.199", user_id: String(userId), random_id: String(randomId), message,
  });
  try { await fetch("https://api.vk.com/method/messages.send", { method: "POST", body, signal: AbortSignal.timeout(10000) }); }
  catch { /* ответ бота не критичен: привязка уже сохранена */ }
}

Deno.serve(async (req) => {
  if (req.method !== "POST") return OK();
  let event: any;
  try { event = await req.json(); } catch { return OK(); }

  if (event?.type === "confirmation") {
    return new Response((await config("VK_CONFIRMATION")) ?? "", { headers: { "Content-Type": "text/plain" } });
  }
  const secret = await config("VK_SECRET");
  if (!secret || event?.secret !== secret) return OK(); // чужое или поддельное событие — игнорируем
  if (event.type !== "message_new") return OK();

  const message = event.object?.message ?? {};
  const fromId = Number(message.from_id);
  if (!Number.isInteger(fromId) || fromId <= 0) return OK();
  const code = String(message.ref ?? "").toUpperCase().match(CODE_RE)?.[0] ??
    String(message.text ?? "").toUpperCase().match(CODE_RE)?.[0];
  const seed = `${event.event_id ?? message.id}:reply`; // повторная доставка события не продублирует ответ

  if (!code) {
    await reply(fromId, "Привет! Чтобы получать напоминания, открой тренажёр → «Напоминания» → «Подключить ВКонтакте».", seed);
    return OK();
  }
  const now = new Date().toISOString();
  const { data } = await admin.from("vk_reminders")
    .update({ vk_user_id: fromId, linked_at: now, link_code: null, link_code_expires: null, enabled: true, updated_at: now })
    .eq("link_code", code).gt("link_code_expires", now).select("user_id");
  if (data?.length) {
    await admin.from("vk_reminder_log").insert({ user_id: data[0].user_id, kind: "link", status: "sent" });
    await reply(fromId, "Готово! Напоминания о тренировках подключены 🐶 Вернись в тренажёр и нажми «Проверить подключение».", seed);
  } else {
    await reply(fromId, "Код не найден или устарел. В тренажёре нажми «Подключить ВКонтакте» ещё раз.", seed);
  }
  return OK();
});
