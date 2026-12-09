/* Кошелёчек — Telegram Mini App.
   Шаблон экранов лежит в <template id="tpl">, этот файл: движок шаблона, хранилище и логика. */
(function () {
'use strict';

/* ---------- Telegram ---------- */
var tg = window.Telegram && window.Telegram.WebApp;
var inTelegram = !!(tg && tg.initData);
if (tg) {
  try { tg.ready(); tg.expand(); } catch (e) {}
  try { tg.setHeaderColor('#3B72E8'); tg.setBackgroundColor('#0B1430'); } catch (e) {}
  try { if (tg.disableVerticalSwipes) tg.disableVerticalSwipes(); } catch (e) {}
}
function setHeight() {
  var h = (tg && inTelegram && tg.viewportStableHeight) ? tg.viewportStableHeight + 'px' : window.innerHeight + 'px';
  document.documentElement.style.setProperty('--app-h', h);
}
setHeight();
window.addEventListener('resize', setHeight);
if (tg && tg.onEvent) tg.onEvent('viewportChanged', setHeight);
function haptic(kind) { try { tg && tg.HapticFeedback && tg.HapticFeedback.notificationOccurred(kind); } catch (e) {} }
/* Анонимная статистика: только отметки «открыл», «ввёл зарплату», «добавил трату», «создал категорию».
   Суммы, категории и описания не отправляются. Подпись Telegram проверяется на стороне бота. */
var STATS_URL = 'https://koshelechek.onigami4ka.workers.dev/event';
var sentEv = {};
function trackEv(ev) {
  if (!inTelegram || sentEv[ev]) return; sentEv[ev] = 1;
  try { fetch(STATS_URL, { method: 'POST', mode: 'no-cors', keepalive: true, headers: { 'content-type': 'text/plain' }, body: JSON.stringify({ ev: ev, initData: tg.initData }) }).catch(function () {}); } catch (e) {}
}
var USER_NAME = (tg && tg.initDataUnsafe && tg.initDataUnsafe.user && tg.initDataUnsafe.user.first_name) || 'друг';

/* ---------- Хранилище ----------
   v2: облако Telegram + копия на телефоне (localStorage).
   • Текст переводится в ASCII (\uXXXX), поэтому каждый кусок гарантированно ≤ 3500 символов и байт.
   • Куски пишутся в «другой» набор ключей (a… / b…), и только после успешной записи всех кусков
     обновляется указатель «m». Если запись прервалась — остаётся прежняя целая версия.
   • Старые ключи (n, d0…) никогда не удаляются и не перезаписываются: из них данные читаются,
     если новой версии ещё нет. */
var CHUNK = 3500;
function toAscii(str) { return str.replace(/[\u0080-￿]/g, function (c) { return '\\u' + ('000' + c.charCodeAt(0).toString(16)).slice(-4); }); }
var store = {
  cloud: !!(inTelegram && tg.CloudStorage && tg.isVersionAtLeast && tg.isVersionAtLeast('6.9')),
  gen: null, writing: false, pending: null, timer: null, retry: null, onError: null, onOk: null,
  readLocal: function () { var raw = null; try { raw = localStorage.getItem('budget_v2') || localStorage.getItem('budget_v1'); } catch (e) {} return raw ? safeParse(raw) : null; },
  load: function (cb) {
    var self = this, local = this.readLocal();
    if (!this.cloud) { cb(local); return; }
    var cs = tg.CloudStorage, done = false;
    var finish = function (cloud) {
      if (done) return; done = true;
      var a = cloud && cloud.v ? cloud : null, b = local && local.v ? local : null;
      var best = !a ? b : !b ? a : ((b.ts || 0) > (a.ts || 0) ? b : a);
      if (best && best === b && a !== b) self.save(best);   // на телефоне новее — дозаписываем в облако
      cb(best);
    };
    setTimeout(function () { finish(null); }, 8000);       // облако не ответило — работаем с копией на телефоне
    cs.getItem('m', function (err, m) {
      var meta = !err && m ? safeParse(m) : null;
      if (meta && meta.g && meta.n) {
        var keys = []; for (var i = 0; i < meta.n; i++) keys.push(meta.g + i);
        cs.getItems(keys, function (e2, vals) {
          var d = (!e2 && vals) ? safeParse(keys.map(function (k) { return vals[k] || ''; }).join('')) : null;
          if (d) { self.gen = meta.g; finish(d); } else self.loadLegacy(finish);
        });
      } else self.loadLegacy(finish);
    });
  },
  loadLegacy: function (finish) {
    var cs = tg.CloudStorage;
    cs.getItem('n', function (err, n) {
      n = parseInt(n, 10) || 0;
      var keys = []; for (var i = 0; i < n + 6; i++) keys.push('d' + i);
      cs.getItems(keys, function (e2, vals) {
        if (e2 || !vals) { finish(null); return; }
        // Пробуем собрать из n кусков; если указатель не успел обновиться — из большего числа кусков
        for (var k = 1; k <= n + 6; k++) {
          var d = safeParse(keys.slice(0, k).map(function (x) { return vals[x] || ''; }).join(''));
          if (d && d.v) { finish(d); return; }
        }
        finish(null);
      });
    });
  },
  save: function (data) {
    data.ts = Date.now();
    var json = JSON.stringify(data);
    try { localStorage.setItem('budget_v2', json); } catch (e) {}
    if (!this.cloud) return;
    this.pending = json;
    var self = this; clearTimeout(this.timer);
    this.timer = setTimeout(function () { self.flush(); }, 300);
  },
  flush: function () {
    clearTimeout(this.timer);
    if (!this.cloud || this.writing || !this.pending) return;
    var self = this, cs = tg.CloudStorage, json = toAscii(this.pending);
    this.pending = null; this.writing = true;
    var g = this.gen === 'a' ? 'b' : 'a', n = Math.max(1, Math.ceil(json.length / CHUNK)), left = n, failed = false;
    var end = function (ok) {
      self.writing = false;
      if (ok) { self.gen = g; self.onOk && self.onOk(); }
      else {
        if (!self.pending) self.pending = JSON.stringify(Object.assign({}, safeParse(localStorage.getItem('budget_v2')) || {}));
        self.onError && self.onError();
        clearTimeout(self.retry); self.retry = setTimeout(function () { self.flush(); }, 5000);
        return;
      }
      if (self.pending) self.flush();
    };
    for (var i = 0; i < n; i++) {
      cs.setItem(g + i, json.slice(i * CHUNK, (i + 1) * CHUNK), function (err, ok) {
        if (err || ok === false) failed = true;
        if (--left === 0) {
          if (failed) { end(false); return; }
          cs.setItem('m', JSON.stringify({ g: g, n: n, ts: Date.now() }), function (e3, ok3) { end(!e3 && ok3 !== false); });
        }
      });
    }
  }
};
document.addEventListener('visibilitychange', function () { if (document.visibilityState === 'hidden') store.flush(); });
function safeParse(s) { try { return JSON.parse(s); } catch (e) { return null; } }

/* ---------- Справочники ---------- */
var ICON_LABEL = { basket: 'Корзина', burger: 'Бургер', cafe: 'Вилка и нож', bus: 'Автобус', car: 'Машина', plane: 'Путешествие', health: 'Сердце', sparkle: 'Блеск', bottle: 'Флакон', shirt: 'Одежда', ticket: 'Билет', repeat: 'Подписка', cap: 'Учёба', gift: 'Подарок', wine: 'Бокал', cig: 'Сигарета', piggy: 'Копилка', person: 'Человек' };
function ICON(k) { return 'icons2/' + (k || 'tag') + '.svg?v=1'; }
var TINT = { blue: '#DCEEF8', mint: '#DDF1EC', peach: '#FCE8DE', lilac: '#EAE6F8', butter: '#FBF1D3', rose: '#F9E3EA' };
var TINT_OF = { piggy: 'butter', basket: 'mint', cafe: 'peach', bus: 'blue', health: 'rose', sparkle: 'lilac', shirt: 'lilac', ticket: 'butter', repeat: 'blue', cap: 'blue', car: 'butter', plane: 'mint', cig: 'peach', burger: 'peach', person: 'rose', bottle: 'lilac', wine: 'rose', gift: 'mint', tag: 'blue' };
function tint(k) { return 'transparent'; }  // плитка с цветом теперь внутри самой иконки
var DEFAULT_CATS = [['Продукты', 'basket'], ['Готовая еда', 'burger'], ['Кафе и рестораны', 'cafe'], ['Транспорт', 'bus'], ['Такси', 'car'], ['Здоровье', 'health'], ['Красота', 'sparkle'], ['Косметика', 'bottle'], ['Одежда и покупки', 'shirt'], ['Развлечения', 'ticket'], ['Подписки', 'repeat'], ['Образование', 'cap'], ['Путешествия', 'plane'], ['Подарки', 'gift'], ['Алкоголь', 'wine'], ['Сигареты', 'cig'], ['Заначка', 'piggy']];
var GROUP_OF = { 'Продукты': 'must', 'Транспорт': 'must', 'Здоровье': 'must', 'Подписки': 'must', 'Образование': 'must', 'Заначка': 'must', 'Коммуналка': 'must', 'Связь': 'must', 'Аренда': 'must' };
var MONTH_NOM = ['Январь', 'Февраль', 'Март', 'Апрель', 'Май', 'Июнь', 'Июль', 'Август', 'Сентябрь', 'Октябрь', 'Ноябрь', 'Декабрь'];

/* ---------- Даты ---------- */
function pad(n) { return n < 10 ? '0' + n : '' + n; }
function isoDate(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate()); }
function monthKey(d) { return d.getFullYear() + '-' + pad(d.getMonth() + 1); }
function shiftMonth(key, delta) { var y = +key.slice(0, 4), m = +key.slice(5, 7) - 1 + delta; var d = new Date(y, m, 1); return monthKey(d); }
function monthLabel(key) { return MONTH_NOM[+key.slice(5, 7) - 1] + ' ' + key.slice(0, 4); }
function monthShort(key) { return MONTH_NOM[+key.slice(5, 7) - 1]; }
function daysIn(key) { return new Date(+key.slice(0, 4), +key.slice(5, 7), 0).getDate(); }
function today() { return new Date(); }

function plural(n, a, b, c) { var m10 = n % 10, m100 = n % 100; return n + ' ' + (m10 === 1 && m100 !== 11 ? a : m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14) ? b : c); }
var SYM = { RUB: '₽', USD: '$', EUR: '€' }, CUR_SYM = '₽';
function num(n) { return Math.round(n).toLocaleString('ru-RU'); }
function rub(n) { return num(n) + ' ' + CUR_SYM; }
function parse(s) { var v = parseFloat(String(s == null ? '' : s).replace(/\s/g, '').replace(',', '.')); return isNaN(v) ? NaN : v; }

/* ---------- Мини-движок шаблона: {{путь}}, <sc-if>, <sc-for>, onClick/onChange ---------- */
var app = null, rootEl = null, tplRoot = null, silent = false, scheduled = false, lastScreen = null;
function lookup(path, scope) {
  path = path.trim();
  if (path === 'true') return true; if (path === 'false') return false;
  if (/^-?\d+(\.\d+)?$/.test(path)) return parseFloat(path);
  var parts = path.split('.'), v = scope[parts[0]];
  for (var i = 1; i < parts.length && v != null; i++) v = v[parts[i]];
  return v;
}
var HOLE = /\{\{([^}]+)\}\}/g, WHOLE = /^\s*\{\{([^}]+)\}\}\s*$/;
function interp(str, scope) { return str.replace(HOLE, function (_, p) { var v = lookup(p, scope); return v == null ? '' : String(v); }); }
function renderNodes(nodes, scope, out) {
  for (var i = 0; i < nodes.length; i++) renderNode(nodes[i], scope, out);
  return out;
}
function renderNode(node, scope, out) {
  if (node.nodeType === 3) { out.push(document.createTextNode(node.nodeValue.indexOf('{{') >= 0 ? interp(node.nodeValue, scope) : node.nodeValue)); return; }
  if (node.nodeType !== 1) return;
  var tag = node.tagName.toLowerCase();
  if (tag === 'sc-if') { if (lookup(WHOLE.exec(node.getAttribute('value'))[1], scope)) renderNodes(node.childNodes, scope, out); return; }
  if (tag === 'sc-for') {
    var list = lookup(WHOLE.exec(node.getAttribute('list'))[1], scope) || [], as = node.getAttribute('as');
    for (var j = 0; j < list.length; j++) { var sc = Object.create(scope); sc[as] = list[j]; sc.$index = j; renderNodes(node.childNodes, sc, out); }
    return;
  }
  var isSvg = node.namespaceURI === 'http://www.w3.org/2000/svg';
  var el = isSvg ? document.createElementNS(node.namespaceURI, node.tagName) : document.createElement(tag);
  for (var a = 0; a < node.attributes.length; a++) {
    var at = node.attributes[a], name = at.name, val = at.value;
    if (name === 'data-h') continue;
    if (name.slice(0, 2) === 'on' && WHOLE.test(val)) {
      var fn = lookup(WHOLE.exec(val)[1], scope);
      if (typeof fn === 'function') {
        var ev = name === 'onchange' ? 'input' : name.slice(2);
        (function (fn, ev) { el.addEventListener(ev, function (e) { if (ev === 'input') { silent = true; try { fn(e); } finally { silent = false; } } else fn(e); }); })(fn, ev);
      }
      continue;
    }
    if (name === 'value' && tag === 'input') { el.value = interp(val, scope); continue; }
    if (name === 'disabled') { el.disabled = true; continue; }
    el.setAttribute(name, val.indexOf('{{') >= 0 ? interp(val, scope) : val);
  }
  renderNodes(node.childNodes, scope, el.childNodes.length ? [] : []).forEach(function (c) { el.appendChild(c); });
  out.push(el);
}
function render() {
  scheduled = false;
  var vals = app.renderVals();
  var scroller = rootEl.querySelector('.scroll'), keep = scroller && lastScreen === app.state.screen ? scroller.scrollTop : 0;
  var nodes = renderNodes(tplRoot.childNodes, vals, []);
  rootEl.replaceChildren.apply(rootEl, nodes);
  var s2 = rootEl.querySelector('.scroll'); if (s2) s2.scrollTop = keep;
  lastScreen = app.state.screen;
  syncBackButton();
}
function schedule() { if (silent) return; if (!scheduled) { scheduled = true; requestAnimationFrame(render); } }

/* ---------- Приложение ---------- */
function App() {
  var t = today();
  this.state = {
    screen: 'hello', back: 'home', filter: 'all', error: '', salarySaved: false, month: 0, toast: '', undoId: null,
    salaries: {}, ops: [], cats: DEFAULT_CATS.map(function (c) { return { name: c[0], limit: 0, icon: c[1], group: GROUP_OF[c[0]] || 'opt' }; }), nextId: 1,
    salaryDraft: '', ready: false, openGroups: {}, cur: 'RUB', showCur: false,
    draft: { type: 'exp', amount: '', cat: 'Продукты', desc: '', date: isoDate(t) },
    catDraft: { name: '', limit: '', editing: null, icon: 'tag', group: 'opt' }
  };
}
App.prototype.setState = function (p) { Object.assign(this.state, p); schedule(); };
App.prototype.persist = function () {
  var s = this.state;
  store.save({ v: 1, salaries: s.salaries, ops: s.ops, cats: s.cats, nextId: s.nextId, cur: s.cur || 'RUB' });
};
App.prototype.commit = function (p) { this.setState(p); this.persist(); };
App.prototype.loaded = function (d) {
  if (!d || !d.v) { this.setState({ ready: true }); return; }
  var ops = d.ops || [], maxId = ops.reduce(function (m, o) { return Math.max(m, o.id || 0); }, 0);
  var cats = (d.cats && d.cats.length ? d.cats : this.state.cats).map(function (c) { return Object.assign({ group: GROUP_OF[c.name] || 'opt' }, c); });
  this.setState({ ready: true, salaries: d.salaries || {}, ops: ops, cats: cats, nextId: Math.max(d.nextId || 1, maxId + 1), cur: SYM[d.cur] ? d.cur : 'RUB' });
};
App.prototype.salaryFor = function (key) {
  var s = this.state.salaries; if (s[key] != null) return s[key];
  var keys = Object.keys(s).filter(function (k) { return k < key; }).sort();
  return keys.length ? s[keys[keys.length - 1]] : 0;
};
App.prototype.go = function (screen, extra) { this.setState(Object.assign({ screen: screen, error: '', salarySaved: false, toast: '' }, extra || {})); };
App.prototype.openAdd = function (type) {
  var s = this.state;
  this.go('add', { back: s.screen === 'add' ? s.back : (s.screen === 'hello' ? 'home' : s.screen), draft: { type: type, amount: '', cat: s.draft.cat, desc: '', date: isoDate(today()) } });
};
App.prototype.setDraft = function (k, v) { var d = Object.assign({}, this.state.draft); d[k] = v; this.setState({ draft: d, error: '' }); };
App.prototype.setCatDraft = function (k, v) { var d = Object.assign({}, this.state.catDraft); d[k] = v; this.setState({ catDraft: d, error: '' }); };
App.prototype.saveOp = function () {
  var s = this.state, d = s.draft, amt = parse(d.amount);
  if (!(amt > 0)) { haptic('error'); this.setState({ error: 'Введите сумму больше нуля' }); return; }
  var op = { id: s.nextId, date: d.date || isoDate(today()), type: d.type, cat: d.type === 'exp' ? d.cat : 'Доход', desc: (d.desc || '').trim(), amt: amt };
  haptic('success'); trackEv('op');
  var self = this, cats = s.cats, autoLim = false;
  if (op.type === 'exp') cats = s.cats.map(function (c) { if (c.name === op.cat && !(c.limit > 0)) { autoLim = true; return Object.assign({}, c, { limit: amt }); } return c; });
  this.go(s.back === 'add' ? 'home' : s.back, { cats: cats, ops: s.ops.concat([op]), nextId: s.nextId + 1, toast: (op.type === 'exp' ? 'Расход ' : 'Доход ') + rub(amt) + ' сохранён' + (autoLim ? ' · лимит «' + op.cat + '» = ' + rub(amt) : ''), undoId: op.id });
  this.persist();
  clearTimeout(this.toastT); this.toastT = setTimeout(function () { self.setState({ toast: '' }); }, 3500);
};
App.prototype.saveSalary = function () {
  var v = parse(this.state.salaryDraft); if (!(v >= 0)) { haptic('error'); return; }
  var sal = Object.assign({}, this.state.salaries); sal[monthKey(today())] = v;
  haptic('success'); trackEv('salary');
  this.commit({ salaries: sal, salaryDraft: num(v), salarySaved: true });
};
App.prototype.saveCat = function () {
  var s = this.state, d = s.catDraft, name = (d.name || '').trim(), limit = parse(d.limit);
  if (!name) { haptic('error'); this.setState({ error: 'Введите название' }); return; }
  if (isNaN(limit)) limit = 0;
  var dup = s.cats.some(function (c) { return c.name.toLowerCase() === name.toLowerCase() && c.name !== d.editing; });
  if (dup) { haptic('error'); this.setState({ error: 'Такая категория уже есть' }); return; }
  var cats, ops = s.ops;
  if (d.editing) {
    cats = s.cats.map(function (c) { return c.name === d.editing ? { name: name, limit: limit, icon: d.icon || 'tag', group: d.group || 'opt' } : c; });
    ops = s.ops.map(function (o) { return o.cat === d.editing ? Object.assign({}, o, { cat: name }) : o; });
  } else { cats = s.cats.concat([{ name: name, limit: limit, icon: d.icon || 'tag', group: d.group || 'opt' }]); trackEv('cat'); }
  haptic('success');
  if (s.back === 'add') this.go('add', { cats: cats, ops: ops, back: 'home', draft: Object.assign({}, s.draft, { cat: name }) });
  else this.go('cats', { cats: cats, ops: ops });
  this.persist();
};
App.prototype.deleteCat = function () {
  var n = this.state.catDraft.editing;
  this.go('cats', { cats: this.state.cats.filter(function (c) { return c.name !== n; }) });
  this.persist();
};

App.prototype.stats = function (key) {
  var s = this.state, self = this;
  var ops = s.ops.filter(function (o) { return o.date.slice(0, 7) === key; });
  var exp = ops.filter(function (o) { return o.type === 'exp'; }), inc = ops.filter(function (o) { return o.type === 'inc'; });
  var spent = exp.reduce(function (a, o) { return a + o.amt; }, 0), extra = inc.reduce(function (a, o) { return a + o.amt; }, 0);
  var salary = self.salaryFor(key), income = salary + extra, left = income - spent;
  var byCat = {}; exp.forEach(function (o) { byCat[o.cat] = (byCat[o.cat] || 0) + o.amt; });
  var cats = s.cats.map(function (c) {
    var sp = byCat[c.name] || 0, lim = c.limit, ratio = lim > 0 ? sp / lim : 0, over = lim > 0 && sp > lim;
    var bar = lim <= 0 ? '#3A4A78' : over ? '#FF7A6E' : ratio >= 0.8 ? '#F2C879' : '#5B95FF';
    var status, color;
    if (lim <= 0) { status = 'без лимита'; color = '#9DACCF'; }
    else if (over) { status = 'превышен на ' + rub(sp - lim); color = '#FF8A80'; }
    else { status = 'осталось ' + rub(lim - sp); color = ratio >= 0.8 ? '#F2C879' : '#9DACCF'; }
    return {
      name: c.name, icon: ICON(c.icon), tint: tint(c.icon), spentVal: sp, limitVal: lim, ratio: ratio, over: over,
      spentText: rub(sp), limitText: lim > 0 ? rub(lim) : '—', pct: lim > 0 ? Math.min(100, Math.round(ratio * 100)) : (sp > 0 ? 100 : 0),
      bar: bar, status: status, statusColor: color, leftShow: lim <= 0 ? '—' : over ? '−' + rub(sp - lim) : rub(lim - sp), topColor: lim <= 0 ? '#9DACCF' : over ? '#FF8A80' : ratio >= 0.8 ? '#F2C879' : '#FFFFFF',
      group: c.group || 'opt', left: lim > 0 ? lim - sp : 0,
      open: function () { self.go('catForm', { back: 'cats', catDraft: { name: c.name, limit: lim > 0 ? String(lim) : '', editing: c.name, icon: c.icon, group: c.group || 'opt' } }); }
    };
  });
  return { ops: ops, exp: exp, inc: inc, spent: spent, extra: extra, income: income, left: left, salary: salary, cats: cats, hasData: ops.length > 0 || s.salaries[key] != null };
};

App.prototype.renderVals = function () {
  var self = this, s = this.state, now = today(), cur = monthKey(now);
  CUR_SYM = SYM[s.cur] || '₽';
  var sel = shiftMonth(cur, -(s.month || 0));
  var sc = s.screen, viewKey = sc === 'report' ? sel : cur;
  var st = this.stats(viewKey), cs = sc === 'report' ? this.stats(cur) : st;
  var dim = daysIn(viewKey), isCur = viewKey === cur, dom = isCur ? now.getDate() : dim;
  var daysLeft = daysIn(cur) - now.getDate() + 1;

  var catIcon = {}; s.cats.forEach(function (c) { catIcon[c.name] = c.icon; });
  function view(o, i) {
    var isInc = o.type === 'inc', note = (o.desc || '').trim();
    if (note === o.cat || note === 'Доход') note = '';
    var title = isInc ? (note || 'Доход') : o.cat;
    var short = new Date(o.date + 'T12:00:00').toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
    return {
      title: title, desc: isInc ? '' : note, short: short, sub: (isInc || !note) ? short : note + ' · ' + short,
      avatarBg: 'transparent', icon: isInc ? ICON('income') : ICON(catIcon[o.cat]),
      amtText: (isInc ? '+' : '−') + rub(o.amt), amtColor: isInc ? '#5BD6A0' : '#FFFFFF', border: i === 0 ? '0' : '1px solid rgba(255,255,255,.08)',
      remove: function () { self.commit({ ops: self.state.ops.filter(function (x) { return x.id !== o.id; }) }); }
    };
  }
  var sorted = s.ops.slice().sort(function (a, b) { return a.date < b.date ? 1 : a.date > b.date ? -1 : b.id - a.id; });
  var shown = sorted.filter(function (o) { return s.filter === 'all' || o.type === s.filter; });
  var groups = [], gmap = {};
  shown.forEach(function (o) {
    if (!gmap[o.date]) { gmap[o.date] = { date: o.date, list: [], sum: 0 }; groups.push(gmap[o.date]); }
    gmap[o.date].list.push(o); if (o.type === 'exp') gmap[o.date].sum += o.amt;
  });
  groups = groups.map(function (g) {
    return { label: new Date(g.date + 'T12:00:00').toLocaleDateString('ru-RU', { weekday: 'short', day: 'numeric', month: 'long' }), total: g.sum ? '−' + rub(g.sum) : '', items: g.list.map(view) };
  });
  var seg = function (curv, key, label, fn) { return { label: label, pick: fn, bg: curv === key ? '#2F6BF0' : 'transparent', fg: curv === key ? '#FFFFFF' : '#9DACCF' }; };

  var daily = {}, max = 1, sumDays = 0;
  st.exp.forEach(function (o) { if (o.cat !== 'Заначка') daily[o.date] = (daily[o.date] || 0) + o.amt; });
  for (var d = 1; d <= dim; d++) { var k = viewKey + '-' + pad(d); max = Math.max(max, daily[k] || 0); if (d <= dom) sumDays += daily[k] || 0; }
  var days = [];
  for (var j = 1; j <= dim; j++) {
    var key = viewKey + '-' + pad(j), v = daily[key] || 0, future = j > dom;
    days.push({ h: future ? 3 : Math.max(3, Math.round(v / max * 86)), bg: future ? 'rgba(255,255,255,.08)' : (isCur && j === dom) ? '#D9F27A' : '#5B95FF', tip: j + ': ' + rub(v) });
  }
  var rows = st.cats.filter(function (c) { return c.limitVal > 0 || c.spentVal > 0; }).map(function (c) {
    var l = c.limitVal - c.spentVal;
    return { name: c.name, limit: c.limitVal > 0 ? num(c.limitVal) : '—', spent: num(c.spentVal), left: c.limitVal > 0 ? num(l) : '—', leftColor: c.limitVal > 0 && l < 0 ? '#FF8A80' : '#FFFFFF' };
  });
  var limSum = s.cats.reduce(function (a, c) { return a + (c.limit > 0 ? c.limit : 0); }, 0);
  var overCount = cs.cats.filter(function (c) { return c.over; }).length;
  var mi = s.month || 0, months = [];
  for (var m = 0; m < 12; m++) (function (m) {
    var on = m === mi, mk = shiftMonth(cur, -m);
    months.push({ label: monthShort(mk) + (mk.slice(0, 4) !== cur.slice(0, 4) ? ' ' + mk.slice(0, 4) : ''), pick: function () { self.setState({ month: m }); }, bg: on ? '#2F6BF0' : 'rgba(255,255,255,.06)', fg: on ? '#FFFFFF' : '#FFFFFF', border: on ? '#5B95FF' : 'rgba(255,255,255,.14)' });
  })(m);
  var inApp = sc !== 'hello';
  var tabColor = function (keys) { return keys.indexOf(sc) >= 0 ? '#7EA8FF' : '#8C9BC2'; };
  function byAvail(a, b) {
    var al = a.limitVal > 0, bl = b.limitVal > 0;
    if (al !== bl) return al ? -1 : 1;
    var ap = a.left > 0, bp = b.left > 0;
    if (ap !== bp) return ap ? -1 : 1;
    if (ap) return b.left - a.left;
    return b.spentVal - a.spentVal;
  }
  var topCats = cs.cats.filter(function (c) { return c.limitVal > 0 && c.name !== 'Заначка'; }).sort(byAvail).slice(0, 5);
  var GT = { must: 'Обязательные', opt: 'Второстепенные' };
  var groupsCat = ['must', 'opt'].map(function (g) {
    var items = cs.cats.filter(function (c) { return (c.group || 'opt') === g; }).sort(byAvail);
    var on = !!(s.openGroups || {})[g];
    var sp = items.reduce(function (a, c) { return a + c.spentVal; }, 0), lim = items.reduce(function (a, c) { return a + (c.limitVal > 0 ? c.limitVal : 0); }, 0);
    return { title: GT[g], count: String(items.length), items: items, open: on, rot: on ? 90 : 0, border: on ? '#5B95FF' : 'transparent',
      sub: 'траты ' + rub(sp) + (lim ? ' из ' + rub(lim) : ''),
      toggle: function () { var og = Object.assign({}, self.state.openGroups); og[g] = !og[g]; self.setState({ openGroups: og }); } };
  });
  var MON_ACC = ['январь', 'февраль', 'март', 'апрель', 'май', 'июнь', 'июль', 'август', 'сентябрь', 'октябрь', 'ноябрь', 'декабрь'];

  return {
    scr: { hello: sc === 'hello', home: sc === 'home', ops: sc === 'ops', add: sc === 'add', income: sc === 'income', cats: sc === 'cats', catForm: sc === 'catForm', report: sc === 'report' },
    tab: { home: tabColor(['home', 'income']), ops: tabColor(['ops']), cats: tabColor(['cats', 'catForm']), report: tabColor(['report']) },
    chrome: { header: false, tabs: inApp, pad: inApp ? '16px 16px 24px' : '0' },
    userName: USER_NAME,
    dateLine: 'Сегодня, ' + now.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' }),
    monthTitle: monthLabel(cur), todayTitle: now.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', year: 'numeric' }).replace(/\s*г\.?$/, ''), monthAcc: MON_ACC[now.getMonth()],
    t: {
      income: rub(st.income), spent: rub(st.spent), left: rub(st.left), extra: rub(cs.extra),
      spentPct: st.income > 0 ? Math.min(100, Math.round(st.spent / st.income * 100)) : (st.spent > 0 ? 100 : 0),
      spentPctText: st.income > 0 ? Math.round(st.spent / st.income * 100) + '%' : '—',
      perDay: rub(Math.max(0, st.left) / daysLeft), opsText: plural(st.exp.length, 'операция', 'операции', 'операций'),
      saveRate: st.income > 0 ? Math.round(st.left / st.income * 100) + '%' : '—',
      avgDay: rub(dom ? sumDays / dom : 0), limits: rub(limSum),
      overCount: overCount ? overCount + ' из ' + cs.cats.filter(function (c) { return c.limitVal > 0; }).length : 'нет', overColor: overCount ? '#FF8A80' : '#5BD6A0'
    },
    topCats: topCats, groupsCat: groupsCat, helloBtn: s.ready ? 'Начать' : 'Загружаю…', noTop: topCats.length === 0, hasTop: topCats.length > 0, noRecent: s.ops.length === 0, allCats: cs.cats.slice().sort(function (a, b) { return b.spentVal - a.spentVal; }),
    recent: sorted.slice(0, 5).map(view), groups: groups, noOps: groups.length === 0,
    filters: [seg(s.filter, 'all', 'Все', function () { self.setState({ filter: 'all' }); }), seg(s.filter, 'exp', 'Расходы', function () { self.setState({ filter: 'exp' }); }), seg(s.filter, 'inc', 'Доходы', function () { self.setState({ filter: 'inc' }); })],
    types: [seg(s.draft.type, 'exp', 'Расход', function () { self.setDraft('type', 'exp'); schedule(); }), seg(s.draft.type, 'inc', 'Доход', function () { self.setDraft('type', 'inc'); schedule(); })],
    chips: s.cats.map(function (c) { var on = s.draft.cat === c.name; return { name: c.name, icon: ICON(c.icon), tint: tint(c.icon), pick: function () { self.setDraft('cat', c.name); }, bg: on ? '#2F6BF0' : 'rgba(255,255,255,.06)', fg: on ? '#FFFFFF' : '#FFFFFF', border: on ? '#5B95FF' : 'rgba(255,255,255,.14)' }; }),
    incomes: cs.inc.map(view), noExtra: cs.inc.length === 0, toast: s.toast,
    days: days, rows: rows, axis: { a: isCur ? dom + ' — сегодня' : String(Math.round(dim / 3)), b: String(Math.round(dim * 2 / 3)), end: String(dim) },
    tot: { limit: num(limSum), spent: num(st.spent), left: num(limSum - st.spent), leftColor: limSum - st.spent < 0 ? '#FF8A80' : '#FFFFFF' },
    months: months, userInitial: (USER_NAME || '?').charAt(0).toUpperCase(), sym: CUR_SYM, showCur: !!s.showCur,
    curOptions: [['RUB', '₽', 'Рубль'], ['USD', '$', 'Доллар'], ['EUR', '€', 'Евро']].map(function (x) { var on = (s.cur || 'RUB') === x[0];
      return { sign: x[1], label: x[2], bg: on ? '#2F6BF0' : 'rgba(255,255,255,.06)', border: on ? '#5B95FF' : 'rgba(255,255,255,.12)',
        pick: function () { self.commit({ cur: x[0], showCur: false }); } }; }),
    month: { label: monthLabel(sel), genitive: MON_ACC[+sel.slice(5, 7) - 1], isPast: !st.hasData, isCurrent: st.hasData, nextColor: mi === 0 ? '#3A4A78' : '#7EA8FF',
      prev: function () { self.setState({ month: Math.min(11, (self.state.month || 0) + 1) }); },
      next: function () { self.setState({ month: Math.max(0, (self.state.month || 0) - 1) }); },
      toCurrent: function () { self.setState({ month: 0 }); } },
    draft: s.draft, isExp: s.draft.type === 'exp', descPlaceholder: s.draft.type === 'exp' ? 'Например, Пятёрочка' : 'Например, подработка',
    iconPicker: Object.keys(ICON_LABEL).map(function (k) { var on = (s.catDraft.icon || 'tag') === k; return { url: ICON(k), label: ICON_LABEL[k], bg: on ? 'rgba(91,149,255,.22)' : 'transparent', border: on ? '#5B95FF' : 'transparent', pick: function () { self.setCatDraft('icon', k); } }; }),
    groupPick: [['must', 'Обязательная'], ['opt', 'Второстепенная']].map(function (x) { var on = (s.catDraft.group || 'opt') === x[0]; return { label: x[1], bg: on ? '#2F6BF0' : 'transparent', fg: on ? '#FFFFFF' : '#9DACCF', pick: function () { self.setCatDraft('group', x[0]); } }; }),
    catDraft: s.catDraft, catEditing: !!s.catDraft.editing, catTitle: s.catDraft.editing ? 'Категория' : 'Новая категория',
    salaryDraft: s.salaryDraft, salarySaved: s.salarySaved, error: s.error,
    on: {
      amount: function (e) { self.state.draft.amount = e.target.value; },
      desc: function (e) { self.state.draft.desc = e.target.value; },
      date: function (e) { self.state.draft.date = e.target.value; },
      salary: function (e) { self.state.salaryDraft = e.target.value; },
      catName: function (e) { self.state.catDraft.name = e.target.value; },
      catLimit: function (e) { self.state.catDraft.limit = e.target.value; }
    },
    save: { op: function () { self.saveOp(); }, salary: function () { self.saveSalary(); }, cat: function () { self.saveCat(); }, delCat: function () { self.deleteCat(); } },
    go: {
      home: function () { if (!self.state.ready) return; self.go('home'); },
      toggleCur: function () { self.setState({ showCur: !self.state.showCur }); }, ops: function () { self.go('ops'); }, cats: function () { self.go('cats'); },
      report: function () { self.go('report', { month: 0 }); },
      income: function () { var v = self.salaryFor(monthKey(today())); self.go('income', { salaryDraft: v ? num(v) : '' }); },
      addExp: function () { self.openAdd('exp'); }, addInc: function () { self.openAdd('inc'); },
      addFiltered: function () { self.openAdd(self.state.filter === 'inc' ? 'inc' : 'exp'); },
      undo: function () { var id = self.state.undoId; self.commit({ toast: '', ops: self.state.ops.filter(function (x) { return x.id !== id; }) }); },
      back: function () { self.go(self.state.back === 'add' ? 'home' : self.state.back); },
      newCat: function () { self.go('catForm', { back: 'cats', catDraft: { name: '', limit: '', editing: null, icon: 'tag', group: 'opt' } }); },
      newCatFromAdd: function () { self.go('catForm', { back: 'add', catDraft: { name: '', limit: '', editing: null, icon: 'tag', group: 'opt' } }); },
      catBack: function () { self.go(self.state.back === 'add' ? 'add' : 'cats', self.state.back === 'add' ? { back: 'home' } : {}); },
      bot: function () { if (tg && inTelegram) tg.close(); else self.go('hello'); },
      export: function () { self.setState({ toast: 'Выгрузка в Excel появится в следующей версии' }); clearTimeout(self.toastT); self.toastT = setTimeout(function () { self.setState({ toast: '' }); }, 3000); }
    }
  };
};

/* Системная кнопка «Назад» Telegram на вложенных экранах */
var backHandler = null;
function syncBackButton() {
  if (!tg || !tg.BackButton || !inTelegram) return;
  var sc = app.state.screen, sub = { add: 1, income: 1, catForm: 1 };
  if (sub[sc]) {
    if (!backHandler) { backHandler = function () { var v = app.renderVals(); (sc === 'catForm' ? v.go.catBack : sc === 'income' ? v.go.home : v.go.back)(); }; }
    tg.BackButton.offClick(backHandler);
    backHandler = function () { var v = app.renderVals(), s2 = app.state.screen; (s2 === 'catForm' ? v.go.catBack : s2 === 'income' ? v.go.home : v.go.back)(); };
    tg.BackButton.onClick(backHandler); tg.BackButton.show();
  } else { if (backHandler) tg.BackButton.offClick(backHandler); tg.BackButton.hide(); }
}

/* Старт */
document.addEventListener('DOMContentLoaded', function () {
  tplRoot = document.getElementById('tpl').content;
  rootEl = document.getElementById('app');
  app = new App();
  store.onError = function () { app.setState({ toast: 'Нет связи с облаком Telegram — данные сохранены на телефоне, повторю автоматически' }); };
  render();
  trackEv('open');
  store.load(function (d) { app.loaded(d); });
});
})();
