// Кошелёчек — ответ на /start для Telegram Serverless.
// Вставить в @BotFather → бот → Serverless → Handlers → message.
import { api } from 'sdk';

const APP = 'https://3cris7ina.github.io/moy-budget/';
const CARDS = APP + 'promo/onb_';
const OPEN = { inline_keyboard: [[{ text: '▶ Открыть Кошелёчек', web_app: { url: APP } }]] };

export default async function (message) {
  const chat_id = message.chat.id;
  const text = message.text || '';

  if (!text.startsWith('/start')) {
    await api.sendMessage({ chat_id, text: 'Нажми кнопку, чтобы открыть Кошелёчек 🐷', reply_markup: OPEN });
    return;
  }

  const name = (message.from && message.from.first_name) || 'друг';
  const media = [];
  for (let i = 1; i <= 9; i++) media.push({ type: 'photo', media: CARDS + i + '.jpg?v=1' });
  media[0].caption = 'Привет, ' + name + '! Я Кошелёчек — помогу вести бюджет прямо в Telegram.\n\nЛистай карточки: тут коротко, как всё устроено.';

  await api.sendMediaGroup({ chat_id, media });
  await api.sendMessage({ chat_id, text: 'Готово? Жми кнопку — и начнём 🐷', reply_markup: OPEN });
}
