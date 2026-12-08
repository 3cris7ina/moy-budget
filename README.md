# Кошелёчек — Telegram Mini App

Бот: [@buudgetik_bot](https://t.me/buudgetik_bot) · Приложение: https://3cris7ina.github.io/moy-budget/

Приложение для учёта бюджета внутри Telegram: зарплата и другие доходы, расходы по категориям с лимитами, итоги месяца и архив прошлых месяцев.

- `index.html`, `app.js`, `icons/` — само приложение (обычная веб-страница, работает на GitHub Pages).
- Данные каждого пользователя хранятся в облаке Telegram (CloudStorage) — свой сервер и база не нужны. Если открыть страницу в обычном браузере, данные сохраняются в этом браузере.
- Имя для экрана «Привет, …!» берётся из профиля Telegram.
- `bot/worker.js` — необязательный бот, который отвечает на /start приветствием и кнопкой «Запустить».

## Запуск

1. **Сайт.** Settings → Pages → Source: «Deploy from a branch», ветка `main`, папка `/ (root)`. Через минуту появится адрес `https://<логин>.github.io/moy-budget/`.
2. **Бот.** В Telegram откройте @BotFather:
   - `/newbot` → название «Мой бюджет» → имя пользователя, оканчивающееся на `bot`. Сохраните токен и никому его не показывайте.
   - `/mybots` → ваш бот → **Bot Settings → Menu Button** → вставьте адрес сайта, название кнопки «Открыть».
   - `/mybots` → ваш бот → **Bot Settings → Configure Mini App → Enable Mini App** → тот же адрес. Тогда в профиле бота появится кнопка запуска.
   - `/setdescription` → текст, который человек видит до нажатия «Старт», например: «Привет! Я помогу вести бюджет: траты, лимиты по категориям и итоги месяца. Нажми «Старт», а потом «Открыть».»
3. **Приветствие после /start (9 карточек + кнопка).** Код — `bot/worker.js`, работает на бесплатном Cloudflare Workers:
   - cloudflare.com → зарегистрироваться → Workers & Pages → Create → Worker → назвать `koshelechek` → Deploy;
   - Edit code → заменить весь код на `bot/worker.js` → Deploy;
   - Settings → Variables and Secrets → Add → тип Secret, имя `BOT_TOKEN`, значение — токен бота → Deploy;
   - один раз открыть в браузере `https://<адрес воркера>/setup` — появится «Готово! Бот подключён».
   (Когда откроется Telegram Serverless, можно вместо этого вставить `bot/serverless-message.js` в BotFather → Serverless → Handlers → message.)

## Статистика: команда /stats
Бот отвечает на `/stats` только владельцу. Нужно в настройках воркера:
- **KV**: Storage & databases → KV → Create → `koshelechek-stats`; затем воркер → Settings → Bindings → Add binding → KV namespace → имя `STATS`, выбрать `koshelechek-stats`.
- **OWNER_ID**: напишите боту `/myid`, затем воркер → Settings → Variables and Secrets → Add → Key `OWNER_ID`, Value — этот номер (без Secret).

Приложение отправляет только отметки «открыл», «ввёл зарплату», «добавил трату», «создал категорию» (подпись Telegram проверяется). Суммы и описания не отправляются.

## Что дальше
- Выгрузка в Excel (сейчас кнопка показывает «появится в следующей версии»).
- Аналитика событий (имена событий — на карте переходов в макете).
