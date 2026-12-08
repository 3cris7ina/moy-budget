// Бот «Мой бюджет»: отвечает на /start приветствием и кнопкой «Запустить».
// Работает как Cloudflare Worker (бесплатно). Нужны две переменные:
//   BOT_TOKEN — токен от @BotFather (храните как Secret, не в коде)
//   APP_URL   — ссылка на мини-приложение, например https://<логин>.github.io/moy-budget/
export default {
  async fetch(request, env) {
    if (request.method !== 'POST') return new Response('ok');
    // Проверяем, что запрос пришёл от Telegram (секрет задаётся при setWebhook)
    if (env.WEBHOOK_SECRET && request.headers.get('X-Telegram-Bot-Api-Secret-Token') !== env.WEBHOOK_SECRET) {
      return new Response('forbidden', { status: 403 });
    }
    const update = await request.json().catch(() => ({}));
    const msg = update.message;
    if (msg && typeof msg.text === 'string' && msg.text.startsWith('/start')) {
      const name = (msg.from && msg.from.first_name) || 'друг';
      await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/sendMessage`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          chat_id: msg.chat.id,
          text: `Привет, ${name}!\n\nЯ помогу вести бюджет: записывать траты, следить за лимитами по категориям и подводить итоги месяца.\n\nНажми «Запустить», чтобы открыть приложение.`,
          reply_markup: { inline_keyboard: [[{ text: '▶ Запустить', web_app: { url: env.APP_URL } }]] }
        })
      });
    }
    return new Response('ok');
  }
};
