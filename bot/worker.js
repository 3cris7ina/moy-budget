// Кошелёчек — бот для Cloudflare Workers (бесплатно).
// Отвечает на /start альбомом из 9 карточек и кнопкой «Открыть Кошелёчек».
// Нужна одна секретная переменная: BOT_TOKEN — токен от @BotFather.
// После деплоя один раз откройте в браузере  https://<адрес воркера>/setup  — бот подключится сам.

const APP = 'https://3cris7ina.github.io/moy-budget/';
const CARDS = APP + 'promo/onb_';
const OPEN = { inline_keyboard: [[{ text: '▶ Открыть Кошелёчек', web_app: { url: APP } }]] };

async function secretFrom(token) {
  const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode('webhook:' + token));
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('').slice(0, 48);
}

async function tg(env, method, body) {
  const r = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  return r.json();
}

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (!env.BOT_TOKEN) return new Response('Добавьте секрет BOT_TOKEN в настройках воркера', { status: 500 });
    const secret = await secretFrom(env.BOT_TOKEN);

    // Разовая настройка: подключает бота к этому воркеру
    if (request.method === 'GET' && url.pathname === '/setup') {
      const res = await tg(env, 'setWebhook', { url: url.origin + '/', secret_token: secret, allowed_updates: ['message'] });
      return new Response(res.ok ? 'Готово! Бот подключён. Отправьте ему /start.' : 'Ошибка: ' + JSON.stringify(res),
        { headers: { 'content-type': 'text/plain; charset=utf-8' } });
    }
    if (request.method !== 'POST') return new Response('Кошелёчек работает');
    if (request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== secret) return new Response('forbidden', { status: 403 });

    const update = await request.json().catch(() => ({}));
    const msg = update.message;
    if (!msg || !msg.chat) return new Response('ok');
    const chat_id = msg.chat.id;
    const text = msg.text || '';

    if (!text.startsWith('/start')) {
      await tg(env, 'sendMessage', { chat_id, text: 'Нажми кнопку, чтобы открыть Кошелёчек 🐷', reply_markup: OPEN });
      return new Response('ok');
    }
    const name = (msg.from && msg.from.first_name) || 'друг';
    const media = [];
    for (let i = 1; i <= 9; i++) media.push({ type: 'photo', media: CARDS + i + '.jpg?v=1' });
    media[0].caption = 'Привет, ' + name + '! Я Кошелёчек — помогу вести бюджет прямо в Telegram.\n\nЛистай карточки: тут коротко, как всё устроено.';
    await tg(env, 'sendMediaGroup', { chat_id, media });
    await tg(env, 'sendMessage', { chat_id, text: 'Готово? Жми кнопку — и начнём 🐷', reply_markup: OPEN });
    return new Response('ok');
  }
};
