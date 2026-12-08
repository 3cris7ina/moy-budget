// Кошелёчек — бот для Cloudflare Workers (бесплатно).
// • /start — альбом из 9 карточек и кнопка «Открыть Кошелёчек»
// • /myid  — показывает ваш Telegram ID
// • /stats — статистика только для владельца: им становится тот, кто первым отправит /stats
//   (или задайте ID вручную в переменной OWNER_ID)
// Настройки воркера:
//   BOT_TOKEN — Secret, токен от @BotFather
//   OWNER_ID  — необязательно, Text, ID владельца из /myid
//   STATS     — привязка (binding) к KV-хранилищу для статистики
// После первого деплоя один раз откройте https://<адрес воркера>/setup

const APP = 'https://3cris7ina.github.io/moy-budget/';
const CARDS = APP + 'promo/onb_';
const OPEN = { inline_keyboard: [[{ text: '▶ Открыть Кошелёчек', web_app: { url: APP } }]] };
const EVENTS = { open: 'o', salary: 'sal', op: 'op', cat: 'cat' };

const enc = new TextEncoder();
const hex = buf => [...new Uint8Array(buf)].map(b => b.toString(16).padStart(2, '0')).join('');
async function hmac(key, msg) {
  const k = await crypto.subtle.importKey('raw', typeof key === 'string' ? enc.encode(key) : key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', k, enc.encode(msg));
}
async function secretFrom(token) { return hex(await crypto.subtle.digest('SHA-256', enc.encode('webhook:' + token))).slice(0, 48); }

// Проверка подписи данных мини-приложения (initData), чтобы статистику нельзя было подделать
async function userFromInitData(initData, token) {
  const p = new URLSearchParams(initData || '');
  const hash = p.get('hash'); if (!hash) return null;
  p.delete('hash');
  const check = [...p.entries()].map(([k, v]) => k + '=' + v).sort().join('\n');
  const key = await hmac('WebAppData', token);
  if (hex(await hmac(key, check)) !== hash) return null;
  try { return JSON.parse(p.get('user')); } catch (e) { return null; }
}

function today() { return new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }); }
function daysAgo(n) { return new Date(Date.now() - n * 864e5).toLocaleDateString('en-CA', { timeZone: 'Europe/Moscow' }); }

// Одна запись на пользователя; пишем, только когда что-то меняется (не чаще раза в день на событие)
async function track(env, userId, flag) {
  if (!env.STATS || !userId) return;
  const key = 'u:' + userId, d = today();
  const got = await env.STATS.getWithMetadata(key, 'json');
  const rec = got.value || { f: d, l: '', a: 0 };
  let changed = !got.value;
  if (rec.l !== d) { rec.l = d; rec.a = (rec.a || 0) + 1; changed = true; }
  if (flag && !rec[flag]) { rec[flag] = d; changed = true; }
  if (changed) await env.STATS.put(key, JSON.stringify(rec), { metadata: rec });
}

async function stats(env) {
  if (!env.STATS) return 'Хранилище статистики не подключено (привязка STATS).';
  const recs = []; let cursor;
  do {
    const page = await env.STATS.list({ prefix: 'u:', cursor });
    page.keys.forEach(k => k.metadata && recs.push(k.metadata));
    cursor = page.list_complete ? null : page.cursor;
  } while (cursor);
  const t = today(), w = daysAgo(6), n = recs.length;
  const cnt = f => recs.filter(f).length;
  const pct = x => n ? ' (' + Math.round(x / n * 100) + '%)' : '';
  const opened = cnt(r => r.o), sal = cnt(r => r.sal), op = cnt(r => r.op), cat = cnt(r => r.cat);
  return [
    '📊 Кошелёчек — статистика',
    '',
    'Всего пользователей: ' + n,
    'Новых сегодня: ' + cnt(r => r.f === t) + ' · за 7 дней: ' + cnt(r => r.f >= w),
    'Активны сегодня: ' + cnt(r => r.l === t) + ' · за 7 дней: ' + cnt(r => r.l >= w),
    '',
    'Нажали /start: ' + cnt(r => r.s) + pct(cnt(r => r.s)),
    'Открыли приложение: ' + opened + pct(opened),
    'Ввели зарплату: ' + sal + pct(sal),
    'Добавили трату: ' + op + pct(op),
    'Создали свою категорию: ' + cat + pct(cat),
    'Возвращались 2+ дня: ' + cnt(r => (r.a || 0) >= 2),
    '',
    'Обновлено: ' + new Date().toLocaleString('ru-RU', { timeZone: 'Europe/Moscow' })
  ].join('\n');
}

async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  return r.json();
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (!env.BOT_TOKEN) return new Response('Добавьте секрет BOT_TOKEN в настройках воркера', { status: 500 });
    const secret = await secretFrom(env.BOT_TOKEN);

    if (request.method === 'GET' && url.pathname === '/setup') {
      const res = await tg(env, 'setWebhook', { url: url.origin + '/', secret_token: secret, allowed_updates: ['message'] });
      await tg(env, 'setMyCommands', { commands: [{ command: 'start', description: 'Как работает Кошелёчек' }] });
      return new Response(res.ok ? 'Готово! Бот подключён. Отправьте ему /start.' : 'Ошибка: ' + JSON.stringify(res),
        { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }

    // События из мини-приложения (открыл, ввёл зарплату, добавил трату, создал категорию)
    if (request.method === 'POST' && url.pathname === '/event') {
      const body = await request.text().then(t => { try { return JSON.parse(t); } catch (e) { return {}; } });
      const flag = EVENTS[body.ev];
      if (flag) {
        const user = await userFromInitData(body.initData, env.BOT_TOKEN);
        if (user && user.id) ctx.waitUntil(track(env, user.id, flag));
      }
      return new Response('ok', { headers: { 'access-control-allow-origin': '*' } });
    }

    if (request.method !== 'POST') return new Response('Кошелёчек работает');
    if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== secret) return new Response('forbidden', { status: 403 });

    const update = await request.json().catch(() => ({}));
    const msg = update.message;
    if (!msg || !msg.chat) return new Response('ok');
    const chat_id = msg.chat.id, from = msg.from || {};
    const text = (msg.text || '').trim();

    if (text === '/myid') {
      await tg(env, 'sendMessage', { chat_id, text: 'Твой Telegram ID: ' + from.id });
      return new Response('ok');
    }
    if (text === '/stats') {
      let owner = env.OWNER_ID ? String(env.OWNER_ID).trim() : (env.STATS ? await env.STATS.get('owner') : null);
      let claimed = false;
      if (!owner && env.STATS) { owner = String(from.id); await env.STATS.put('owner', owner); claimed = true; }
      if (owner && String(from.id) === owner) {
        if (claimed) await tg(env, 'sendMessage', { chat_id, text: 'Ты владелец Кошелёчка — /stats теперь отвечает только тебе.' });
        await tg(env, 'sendMessage', { chat_id, text: await stats(env) });
      }
      else await tg(env, 'sendMessage', { chat_id, text: 'Нажми кнопку, чтобы открыть Кошелёчек 🐷', reply_markup: OPEN });
      return new Response('ok');
    }
    if (!text.startsWith('/start')) {
      await tg(env, 'sendMessage', { chat_id, text: 'Нажми кнопку, чтобы открыть Кошелёчек 🐷', reply_markup: OPEN });
      return new Response('ok');
    }

    ctx.waitUntil(track(env, from.id, 's'));
    const name = from.first_name || 'друг';
    const media = [];
    for (let i = 1; i <= 9; i++) media.push({ type: 'photo', media: CARDS + i + '.jpg?v=1' });
    media[0].caption = 'Привет, ' + name + '! Я Кошелёчек — помогу вести бюджет прямо в Telegram.\n\nЛистай карточки: тут коротко, как всё устроено.';
    await tg(env, 'sendMediaGroup', { chat_id, media });
    await tg(env, 'sendMessage', { chat_id, text: 'Готово? Жми кнопку — и начнём 🐷', reply_markup: OPEN });
    return new Response('ok');
  }
};
