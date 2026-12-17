// Supabase Edge Function - ДЗ №3, Google Docs. Не размещать секреты в браузере.
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import bank from './task-bank.json' with { type: 'json' };

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), {
  status, headers: { ...cors, 'Content-Type': 'application/json; charset=utf-8' },
});
const text = (value: unknown) => String(value ?? '');

Deno.serve(async (request: Request) => {
  if (request.method === 'OPTIONS') return new Response('ok', { headers: cors });
  if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
  try {
    const url = Deno.env.get('SUPABASE_URL')!;
    const anon = Deno.env.get('SUPABASE_ANON_KEY')!;
    const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!;
    const scriptUrl = Deno.env.get('GOOGLE_APPS_SCRIPT_URL')!;
    const scriptSecret = Deno.env.get('GOOGLE_APPS_SCRIPT_SECRET')!;
    if (!url || !anon || !serviceKey || !scriptUrl || !scriptSecret) return json({ error: 'server_not_configured' }, 503);
    if (!/^https:\/\/script\.google\.com\/macros\/s\/[\w-]+\/exec$/.test(scriptUrl))
      return json({ error: 'invalid_server_url' }, 503);
    const bearer = request.headers.get('Authorization') || '';
    if (!bearer.startsWith('Bearer ')) return json({ error: 'not_authenticated' }, 401);
    const token = bearer.slice(7);
    const sessionClient = createClient(url, anon, {
      global: { headers: { Authorization: `Bearer ${token}` } },
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: who, error: authError } = await sessionClient.auth.getUser(token);
    const user = who?.user;
    if (authError || !user?.id || !user.email) return json({ error: 'not_authenticated' }, 401);
    const body = await request.json();
    const requestId = text(body?.request_id);
    // Если указан набор событий, отчет относится только к завершенной тренировке.
    const selectedIds: string[] | null = Array.isArray(body?.answer_event_ids) ? body.answer_event_ids : null;
    if (selectedIds && (selectedIds.length < 1 || selectedIds.length > 20 ||
      new Set(selectedIds).size !== selectedIds.length ||
      !selectedIds.every((id: unknown) => typeof id === 'string' && id.length > 0 && id.length <= 160)))
      return json({error:'invalid_answer_ids'},400);
    if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(requestId))
      return json({ error: 'invalid_request_id' }, 400);
    const admin = createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const rows = admin.from('trainer_google_reports');
    let { data: existing, error: lookupError } = await rows.select('*')
      .eq('user_id', user.id).eq('request_id', requestId).maybeSingle();
    if (lookupError) return json({ error: 'report_table_unavailable' }, 503);
    if (existing?.status === 'succeeded' && existing.document_url)
      return json({ status: 'succeeded', url: existing.document_url, reused: true });
    if (existing?.status === 'processing') {
      const age = Date.now() - new Date(existing.updated_at).getTime();
      if (age < 120000) return json({ status: 'processing', request_id: requestId });
      // Защитное снятие зависшего состояния. Повторный запуск в Apps Script
      // проверяет document ID по тому же request_id.
      const result = await rows.update({ status: 'failed', error_code: 'processing_timeout', updated_at: new Date().toISOString() })
        .eq('user_id',user.id).eq('request_id',requestId).eq('status','processing');
      if (result.error) return json({ error: 'report_reset_failed' }, 503);
    }
    if (!existing) {
      const created = await rows.insert({user_id:user.id, request_id:requestId, status:'processing'});
      if (created.error) return json({status:'processing', request_id:requestId},202);
    } else {
      const updated = await rows.update({status:'processing',error_code:null,updated_at:new Date().toISOString()})
        .eq('user_id',user.id).eq('request_id',requestId).eq('status','failed').select('request_id');
      if (updated.error || !updated.data?.length) return json({status:'processing',request_id:requestId},202);
    }
    const fail = async (reason: string, code = 502) => {
      await rows.update({status:'failed',error_code:reason,updated_at:new Date().toISOString()})
        .eq('user_id',user.id).eq('request_id',requestId);
      return json({error:reason,request_id:requestId},code);
    };
    // Только сохраненные пользовательские ответы. Никогда не берем учебные TEST-*.
    let answersQuery = admin.from('trainer_events')
      .select('task_id,topic,level,raw_answer,correct,created_at,id')
      .eq('user_id',user.id).eq('event_type','answer');
    if (selectedIds) answersQuery = answersQuery.in('id',selectedIds);
    const {data:events,error:eventsError} = await answersQuery
      .order('created_at',{ascending:false}).limit(selectedIds ? 20 : 150);
    if (eventsError) return await fail('attempts_unavailable',503);
    const answers = (events || []).filter(r => !/^TEST-/i.test(text(r.id))).slice(0,20);
    if (!answers.length) return await fail('no_saved_answers',400);
    if (selectedIds && answers.length !== selectedIds.length)
      return await fail('incomplete_training_answers',409);
    const dictionary = bank as Record<string,{topic:string,level:string,text:string,answer:number,explanation:string}>;
    const counts = new Map<string,{total:number,correct:number}>();
    for (const a of answers) {
      const topic = text(a.topic) || 'Другая тема';
      const current = counts.get(topic) || {total:0,correct:0};
      current.total++; if (a.correct === true) current.correct++; counts.set(topic,current);
    }
    const topics = [...counts].map(([topic,v])=>({topic, ...v, accuracy:Math.round(100*v.correct/v.total)}))
      .sort((a,b)=>a.accuracy-b.accuracy || b.total-a.total);
    const errors = answers.filter(a => a.correct === false).map(a => ({
      task_id:text(a.task_id),topic:text(a.topic),level:text(a.level),
      answer:text(a.raw_answer),created_at:text(a.created_at),
      question:dictionary[text(a.task_id)]?.text || 'Условие задачи недоступно в учебном справочнике',
      correct_answer:dictionary[text(a.task_id)]?.answer ?? null,
      explanation:dictionary[text(a.task_id)]?.explanation || 'Вернитесь к разбору этой задачи в тренажере.',
    }));
    const suggestions = topics.filter(t=>t.accuracy<80).slice(0,3).map(t=>t.topic);
    const payload = {
      secret:scriptSecret,request_id:requestId,recipient_email:user.email,
      generated_at:new Date().toISOString(),sample_size:answers.length,
      correct_count:answers.filter(a=>a.correct===true).length,
      topics, errors, suggestions,
    };
    const abort = new AbortController();
    const timer = setTimeout(()=>abort.abort(),25000);
    try {
      const resp = await fetch(scriptUrl,{
        method:'POST',headers:{'Content-Type':'text/plain;charset=utf-8'},
        body:JSON.stringify(payload),signal:abort.signal,redirect:'follow',
      });
      if (!resp.ok) return await fail('google_service_unavailable');
      const doc = await resp.json();
      if (!doc.ok || !/^https:\/\/docs\.google\.com\/document\/d\/[A-Za-z0-9_-]+\//.test(text(doc.url)))
        return await fail(doc.error || 'google_document_failed');
      await rows.update({status:'succeeded',document_url:doc.url,error_code:null,updated_at:new Date().toISOString()})
        .eq('user_id',user.id).eq('request_id',requestId);
      return json({status:'succeeded',url:doc.url,reused:Boolean(doc.reused)});
    } catch { return await fail('google_service_timeout'); }
    finally {clearTimeout(timer);}
  } catch { return json({error:'unexpected_server_error'},500); }
});
