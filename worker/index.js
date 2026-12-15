// Stores the birthday list and sends the notifications.
// GET /state, PUT /state: the list. PUT /sub: register a phone. POST /test: send a test notification.
// The hourly cron sends the notification at 9 AM in the phone's own time zone.
import { send } from './push.js';

const HOUR = 9;
const ORIGIN = 'https://yuzurper.github.io';
const cors = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Methods': 'GET, PUT, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, X-Key',
  'Access-Control-Max-Age': '86400'
};
const json = (data, status = 200) => new Response(JSON.stringify(data), {
  status, headers: { ...cors, 'Content-Type': 'application/json', 'Cache-Control': 'no-store' }
});

export function localNow(tz, now) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', hourCycle: 'h23'
  }).formatToParts(now).map(x => [x.type, +x.value]));
  return { y: p.year, m: p.month, d: p.day, hour: p.hour };
}

// A Feb 29 birthday counts as Feb 28 in a year without Feb 29.
export function isToday(b, t) {
  if (b.m === t.m && b.d === t.d) return true;
  const leap = new Date(Date.UTC(t.y, 1, 29)).getUTCMonth() === 1;
  return b.m === 2 && b.d === 29 && !leap && t.m === 2 && t.d === 28;
}

export const joinNames = n => n.length < 2 ? n.join('') : n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];

export function validState(s) {
  return s && Number.isInteger(s.rev) && Array.isArray(s.list) && s.list.length <= 2000 && s.list.every(b =>
    typeof b.id === 'string' && typeof b.name === 'string' && b.name.trim() && b.name.length <= 100 &&
    Number.isInteger(b.m) && b.m >= 1 && b.m <= 12 &&
    Number.isInteger(b.d) && b.d >= 1 && b.d <= new Date(Date.UTC(2024, b.m, 0)).getUTCDate());
}

async function subKey(endpoint) {
  const h = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(endpoint));
  return 'sub:' + [...new Uint8Array(h)].slice(0, 16).map(x => x.toString(16).padStart(2, '0')).join('');
}

const getState = async env => (await env.DATA.get('state', 'json')) || { rev: 0, list: [] };

export async function runCron(env, now, push = send) {
  const { list } = await getState(env);
  const { keys } = await env.DATA.list({ prefix: 'sub:' });
  console.log(`cron: ${list.length} birthdays, ${keys.length} phones`);
  for (const { name: key } of keys) {
    try {
      const rec = await env.DATA.get(key, 'json');
      if (!rec) continue;
      const t = localNow(rec.tz, now);
      if (t.hour < HOUR) continue;
      const day = `${t.y}-${t.m}-${t.d}`;
      const sent = rec.day === day ? rec.sent : [];
      const due = list.filter(b => isToday(b, t) && !sent.includes(b.id));
      if (!due.length) continue;
      const res = await push(rec.sub, { title: 'Birthday today: ' + joinNames(due.map(b => b.name)), tag: day + '-' + sent.length }, env);
      if (res.ok) await env.DATA.put(key, JSON.stringify({ ...rec, day, sent: [...sent, ...due.map(b => b.id)] }));
      else if (res.status === 404 || res.status === 410) await env.DATA.delete(key);
      else console.error('push failed, next try in an hour', res.status, await res.text()); // not marked as sent
    } catch (e) { console.error('push error', e.message); }
  }
}

async function handle(req, env) {
  if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
  if (!env.APP_KEY || req.headers.get('X-Key') !== env.APP_KEY) return json({ error: 'Wrong key' }, 403);
  const route = req.method + ' ' + new URL(req.url).pathname;

  if (route === 'GET /state') return json(await getState(env));

  let body;
  try { body = await req.json(); } catch (e) { return json({ error: 'Bad JSON' }, 400); }

  if (route === 'PUT /state') {
    if (!validState(body)) return json({ error: 'Bad list' }, 400);
    const cur = await getState(env);
    if (body.rev <= cur.rev) return json(cur, 409); // another device saved first
    const text = JSON.stringify({ rev: body.rev, list: body.list.map(({ id, name, m, d }) => ({ id, name: name.trim(), m, d })) });
    await env.DATA.put('snap:' + new Date().toISOString().slice(0, 10), JSON.stringify(cur), { expirationTtl: 60 * 86400 });
    await env.DATA.put('state', text);
    return json({ ok: true });
  }

  if (route === 'PUT /sub' || route === 'POST /test') {
    const { sub, tz } = body;
    if (!sub?.endpoint?.startsWith('https://') || !sub.keys?.p256dh || !sub.keys?.auth) return json({ error: 'Bad subscription' }, 400);
    if (route === 'POST /test') {
      const res = await send(sub, { title: 'Reminders work', body: 'You will get one like this at 9 AM on each birthday.', tag: 'test' }, env);
      return res.ok ? json({ ok: true }) : json({ error: 'Push service said ' + res.status + ' ' + await res.text() }, 502);
    }
    try { localNow(tz, new Date()); } catch (e) { return json({ error: 'Bad time zone' }, 400); }
    const key = await subKey(sub.endpoint);
    const old = (await env.DATA.get(key, 'json')) || {};
    if (old.tz !== tz || JSON.stringify(old.sub) !== JSON.stringify(sub)) await env.DATA.put(key, JSON.stringify({ ...old, sub, tz }));
    return json({ ok: true });
  }
  return json({ error: 'Not found' }, 404);
}

export default {
  fetch: (req, env) => handle(req, env).catch(e => { console.error(e.stack); return json({ error: 'Server error' }, 500); }),
  scheduled: (ev, env) => runCron(env, new Date(ev.scheduledTime))
};
