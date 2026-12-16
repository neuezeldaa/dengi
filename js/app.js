// «Деньги на двоих»: экраны приложения. Откуда берутся записи, см. github.js.
import { checkAccess, githubStore, isOpen, makeCode, readCode } from './github.js';
import { ICONS } from './icons.js';
import { memStore, sample } from './sample.js';
import {
  $,
  $$,
  CATEGORIES,
  CURRENCIES,
  MONTHS,
  MONTHS_IN,
  MONTHS_OF,
  addM,
  dFull,
  dTxt,
  daysIn,
  esc,
  exact,
  ls,
  mTxt,
  mi,
  nice,
  num,
  pad,
  parseSum,
  plural,
  shift,
  today,
  whole,
  ymNow,
  ymOf,
} from './util.js';

const KINDS = { in: 'Доход', save: 'Накопления' };
const PICK = ['plane', 'car', 'paw', 'baby', 'sport', 'book', 'wrench', 'gift', 'heart', 'ticket', 'basket', 'dots'];

const ic = (n) => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[n] || ICONS.dots}</svg>`;
$$('[data-i]').forEach((n) => {
  n.setAttribute('viewBox', '0 0 24 24');
  n.setAttribute('aria-hidden', 'true');
  n.innerHTML = ICONS[n.dataset.i];
});

/* ---------- состояние ---------- */

const S = {
  mode: 'boot', // boot → connect → notice → whose или hello → app
  demo: false,
  net: null, // связь с GitHub: { pending, offline, error, at }
  set: null, // имена и валюта
  over: {}, // свои и изменённые категории
  plans: {}, // бюджет и лимиты по месяцам
  notes: {}, // договорённости по месяцам
  months: new Set(), // месяцы, в которых есть записи
  sav: [], // накопления
  data: {}, // записи по месяцам
  ld: {}, // какие месяцы уже прочитаны
  ym: ymNow(),
  view: 'month',
  who: 'all',
  q: '',
  day: '',
};
let auth = ls.get('auth'); // { repo, token, who, open }: чем открываем записи, чей это телефон, видны ли они всем
let invited = null; // приглашение, которое ждёт согласия
let store = null;
let editing = null;

const sym = () => (CURRENCIES[S.set?.cur] || CURRENCIES.RUB)[0];
const txt = (v, full) => num(v, full) + ' ' + sym();
const big = (v, full) => `<span class="m">${num(v, full)}<i>${esc(sym())}</i></span>`;
const raw = (v) => (v ? num(v, 1) : '');
const name = (w) => (w === 'ab' ? 'Общее' : S.set?.[w] || '');
const cats = () => {
  const l = CATEGORIES.map(([id, n, g, i], o) => ({ id, n, g, i, o, off: false, ...S.over[id] }));
  for (const [id, c] of Object.entries(S.over)) if (!CATEGORIES.some((b) => b[0] === id)) l.push({ id, own: true, ...c });
  return l.sort((p, q) => p.o - q.o);
};
const cat = (id) => cats().find((c) => c.id === id) || { id, n: 'Без категории', g: 'want', i: 'dots' };
const ent = (ym) => S.data[ym] || [],
  sum = (l) => l.reduce((t, e) => t + e.s, 0),
  inW = (e) => S.who === 'all' || e.w === S.who;
const savOf = (ym) => S.sav.filter((e) => ymOf(e.d) === ym);
const planOf = (ym) => {
  const k = Object.keys(S.plans)
    .filter((k) => k <= ym)
    .sort()
    .pop();
  return { total: 0, cats: {}, ...(k ? S.plans[k] : {}) };
};
const me = () => (S.demo ? 'a' : auth?.who || 'a');
function calc(ym) {
  const r = { out: 0, inc: 0, sav: 0, w: { a: 0, b: 0, ab: 0 }, iw: { a: 0, b: 0, ab: 0 }, sw: { a: 0, b: 0, ab: 0 }, c: {} };
  for (const e of ent(ym))
    if (e.t === 'in') {
      r.inc += e.s;
      r.iw[e.w] += e.s;
    } else {
      r.out += e.s;
      r.w[e.w] += e.s;
      const c = (r.c[e.c] ??= { a: 0, b: 0, ab: 0, t: 0 });
      c[e.w] += e.s;
      c.t += e.s;
    }
  for (const e of savOf(ym)) {
    r.sav += e.s;
    r.sw[e.w] += e.s;
  }
  const p = planOf(ym);
  r.plan = p.total || 0;
  r.lim = p.cats || {};
  r.base = r.plan ? 'plan' : r.inc > 0 && r.inc >= r.out + r.sav ? 'inc' : '';
  r.T = r.base === 'plan' ? Math.max(r.plan, r.out) : r.base === 'inc' ? r.inc : r.out;
  r.left = r.base === 'plan' ? r.plan - r.out : r.base === 'inc' ? r.inc - r.out - r.sav : null;
  return r;
}

/* ---------- данные ---------- */

const norm = (id, d, mt) => {
  const s = Math.round(Number(d?.s));
  if (!(s > 0) || !/^\d{4}-\d\d-\d\d$/.test(d.d)) return null;
  return {
    id,
    t: d.t === 'in' || d.t === 'save' ? d.t : 'out',
    s,
    c: String(d.c || 'other'),
    w: d.w === 'a' || d.w === 'b' ? d.w : 'ab',
    d: d.d,
    n: String(d.n || '').slice(0, 200),
    at: Number(d.at) || 0,
    p: !!mt?.hasPendingWrites, // ещё не сохранено на GitHub
  };
};
const byNew = (x, y) => (x.d < y.d ? 1 : x.d > y.d ? -1 : y.at - x.at);

// Подписывает экран на хранилище: настоящее или из примера.
function attach(st) {
  store?.stop();
  store = st;
  const mine = (cb) => (data, meta) => {
    if (store !== st) return;
    cb(data, meta);
    paint();
  };
  Object.assign(S, { over: {}, plans: {}, notes: {}, months: new Set(), sav: [], data: {}, ld: {}, set: null, net: st.state });

  st.doc(
    'settings/main',
    mine((d, m) => {
      if (d) {
        S.set = { a: String(d.a || '').slice(0, 20), b: String(d.b || '').slice(0, 20), cur: CURRENCIES[d.cur] ? d.cur : 'RUB' };
        S.mode = S.demo || auth?.who ? 'app' : 'whose';
      } else if (!m.fromCache) {
        S.set = null;
        S.mode = 'hello';
      }
    }),
  );
  st.col(
    'cats',
    mine((l) => {
      S.over = {};
      for (const [id, d] of l)
        S.over[id] = {
          n: String(d.n || '').slice(0, 40) || 'Без названия',
          g: d.g === 'need' ? 'need' : 'want',
          i: ICONS[d.i] ? d.i : 'dots',
          off: !!d.off,
          o: Number(d.o) || 0,
        };
    }),
  );
  st.col(
    'plans',
    mine((l) => {
      S.plans = {};
      for (const [id, d] of l) {
        const limits = Object.entries(d.cats || {})
          .filter(([, v]) => Number(v) > 0)
          .map(([k, v]) => [k, Number(v)]);
        S.plans[id] = { total: Math.max(0, Number(d.total) || 0), cats: Object.fromEntries(limits) };
      }
    }),
  );
  st.col(
    'notes',
    mine((l) => {
      S.notes = Object.fromEntries(l.map(([id, d]) => [id, String(d.text || '').slice(0, 400)]));
    }),
  );
  st.col(
    'months',
    mine((l) => {
      S.months = new Set(l.map((x) => x[0]));
    }),
  );
  st.col(
    'savings',
    mine((l) => {
      S.sav = l
        .map(([id, d, m]) => norm(id, { ...d, t: 'save' }, m))
        .filter(Boolean)
        .sort(byNew);
    }),
  );
}

// Записи месяца читаем, когда до него дошли.
function need(ym) {
  const st = store;
  if (S.ld[ym] !== undefined) return;
  S.ld[ym] = false;
  st.col(`months/${ym}/entries`, (l, m) => {
    if (store !== st) return;
    S.data[ym] = l
      .map((x) => norm(...x))
      .filter(Boolean)
      .sort(byNew);
    S.ld[ym] = !m.fromCache && true;
    paint();
  });
}

const at = (e) => (e.t === 'save' ? `savings/${e.id}` : `months/${ymOf(e.d)}/entries/${e.id}`);
const body = (e) => ({ t: e.t, s: e.s, w: e.w, d: e.d, at: e.at, ...(e.t === 'out' && { c: e.c }), ...(e.n && { n: e.n }) });

// Подпись для сообщений в самом приложении. На GitHub она не уходит.
const caption = (e) =>
  `${e.t === 'out' ? cat(e.c).n : KINDS[e.t]}, ${txt(e.s, 1)}, ${e.w === 'ab' ? 'общее' : name(e.w)}`.replace(/ /g, ' ');
function saveEntry(e, old) {
  const ym = ymOf(e.d);
  if (e.t !== 'save' && !S.months.has(ym)) store.put(`months/${ym}`, { has: true });
  store.put(at(e), body(e), (old ? 'Правка: ' : '') + caption(e));
  if (old && at(old) !== at(e)) store.del(at(old));
}
const dropEntry = (e) => store.del(at(e), 'Удалено: ' + caption(e));

function openBudget() {
  isOpen(auth).then((open) => {
    if (open === null || !auth || auth.open === open) return;
    auth = { ...auth, open };
    ls.set('auth', auth);
    paint();
  });
  S.mode = 'boot';
  S.demo = false;
  attach(
    githubStore(auth, (net, message) => {
      S.net = net;
      if (message) toast(message, '', null, 12000);
      paint();
    }),
  );
  paint();
}

/* --- вывод --- */
let queued = 0;
const paint = () => {
  if (!queued) {
    queued = 1;
    setTimeout(() => {
      queued = 0;
      render();
    }, 12);
  }
};
function put(el, html) {
  if (typeof el === 'string') el = $(el);
  if (el._h === html) return;
  const f = document.activeElement,
    k = el.contains(f) && f.dataset.k;
  el._h = html;
  el.innerHTML = html;
  if (k) $(`[data-k="${CSS.escape(k)}"]`, el)?.focus({ preventScroll: true });
}
const cx = document.createElement('canvas').getContext('2d');
const wNum = (s) => {
    cx.font = '800 100px "Sofia Sans Extra Condensed","Roboto Condensed","Arial Narrow",sans-serif';
    return cx.measureText(s).width / 100;
  },
  wTxt = (s, px, w = 600) => {
    cx.font = `${w} ${px}px Onest,system-ui,sans-serif`;
    return cx.measureText(s).width;
  };
function render() {
  for (const m of ['boot', 'connect', 'notice', 'whose', 'hello', 'app']) $('#' + m).hidden = m !== S.mode;
  if (S.mode === 'boot') renderBoot();
  if (S.mode === 'whose') {
    $('#wA').textContent = S.set.a;
    $('#wB').textContent = S.set.b;
  }
  if (S.mode === 'connect') $('#kBack').hidden = !auth;
  if (S.mode === 'hello')
    $('#hV').textContent = auth?.open
      ? 'Репозиторий открытый, имена увидят все. Можно вписать прозвища.'
      : 'Имена и валюту потом можно поменять в настройках.';
  if (S.mode !== 'app') return;

  const now = ymNow();
  const ym = S.ym;
  need(ym);
  need(addM(ym, -1));
  if (S.view === 'learn') for (const n of [0, -1, -2, -3]) need(addM(now, n));

  renderNet();
  $$('[data-act=go]').forEach((b) =>
    b.dataset.v === S.view && b.tagName === 'BUTTON' ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current'),
  );
  $('.mon').hidden = S.view === 'learn';
  $('#mName').textContent = mTxt(ym);
  $('#mNow').hidden = ym === now;
  $('#mNext').disabled = ym > now;
  $('#vMonth').hidden = S.view !== 'month';
  $('#vRecords').hidden = S.view !== 'records';
  $('#vLearn').hidden = S.view !== 'learn';
  ({ month: vMonth, records: vRecords, learn: vLearn })[S.view]();
}

function renderBoot() {
  const n = S.net || {};
  const stuck = n.error === 'key' || n.error === 'rights';
  $('#bT').textContent = stuck ? 'Записи не открылись' : 'Открываю записи';
  $('#bP').textContent = stuck
    ? 'GitHub не принимает ключ, сохранённый на этом телефоне. Вставьте новый.'
    : n.offline
      ? 'Нет связи с GitHub. Для первого открытия нужен интернет, продолжаю пробовать.'
      : 'Ещё секунду.';
  $('#bA').hidden = !stuck;
}

// Облачко в шапке показывает, всё ли сохранено, а полоса под шапкой появляется, только если нужно вмешаться.
function renderNet() {
  const n = S.net || {};
  const count = `${n.pending} ${plural(n.pending, 'изменение', 'изменения', 'изменений')}`;
  const [icon, says] = n.error
    ? ['trouble', 'Есть проблема со связью']
    : n.offline
      ? ['away', n.pending ? `Нет сети, ждёт отправки: ${count}` : 'Нет сети']
      : n.pending
        ? ['send', `Отправляется: ${count}`]
        : ['sync', 'Всё сохранено на GitHub'];
  $('#net').hidden = S.demo;
  put('#net', ic(icon) + (n.pending ? `<b>${n.pending}</b>` : ''));
  $('#net').setAttribute('aria-label', says);
  $('#net').title = says;

  const actions = `https://github.com/${auth?.repo}/actions`;
  const link = `<a class="link" href="${esc(actions)}" target="_blank" rel="noopener">Открыть Actions</a>`;
  const notes = {
    key: `<span>GitHub больше не принимает ключ: он истёк или отозван. Новые записи пока хранятся на этом телефоне.</span><button class="link" data-act="rekey">Вставить новый</button>`,
    rights: `<span>GitHub не пускает с этим ключом. В нём должен быть отмечен репозиторий ${esc(auth?.repo.split('/')[1])} и права Contents: Read-only, Actions: Read and write.</span><button class="link" data-act="rekey">Вставить другой</button>`,
    workflow: `<span>GitHub Actions не принимает записи. Проверьте, что Actions включены в репозитории.</span>${link}`,
    failed: `<span>GitHub Actions не сохранил ${count}.</span><span class="acts"><button class="link" data-act="resend">Отправить ещё раз</button>${link}</span>`,
  };
  const note = S.demo
    ? ''
    : notes[n.error] ||
      (n.offline && n.pending ? `<span>Нет сети. На телефоне ${count}, отправлю, когда появится интернет.</span>` : '');
  $('#nDemo').hidden = !S.demo;
  $('#nNet').hidden = !note;
  put('#nNet', note);
}

/* --- месяц --- */
function topCat(r) {
  const w = S.who,
    l = Object.entries(r.c)
      .map(([id, c]) => [id, w === 'all' ? c.t : c[w]])
      .filter((x) => x[1] > 0)
      .sort((p, q) => q[1] - p[1]);
  return l[0];
}
function headline(ym, r) {
  const now = ymNow(),
    cur = ym === now,
    d = +today().slice(8),
    D = daysIn(ym),
    say = [];
  let k,
    n,
    edit = true;
  const tc = topCat(r),
    prev = calc(addM(ym, -1));
  const biggest = () => tc && say.push(`Самая большая категория: ${cat(tc[0]).n}, ${txt(tc[1])}.`);
  if (S.who !== 'all') {
    k = `${name(S.who)}: потрачено`;
    n = r.w[S.who];
    edit = false;
    if (n) {
      const p = Math.round((n / r.out) * 100);
      say.push(`Это ${p || 'меньше 1'}% всех трат ${cur ? 'месяца' : 'за ' + MONTHS[mi(ym)].toLowerCase()}.`);
      biggest();
    } else say.push('Записей пока нет.');
    return { k, n, say, edit };
  }
  const any = ent(ym).length || savOf(ym).length;
  if (!S.ld[ym] && !any) return { k: 'Потрачено', n: 0, say: ['Загружаю записи.'], edit: false };
  if (r.left !== null && ym >= now) {
    k = r.left >= 0 ? 'Осталось' : 'Сверх бюджета';
    n = Math.abs(r.left);
    if (!any)
      say.push(
        cur
          ? 'Записей пока нет. Начните с последней траты, которую помните.'
          : 'Месяц ещё не начался. Бюджет и лимиты можно поправить заранее.',
      );
    else if (r.left < 0) biggest();
    else if (cur) {
      const per = nice(r.left / (D - d + 1));
      if (per > 0 && d < D) say.push(`Выходит по ${txt(per)} в день до ${D}\u00a0${MONTHS_OF[mi(ym)]}.`);
      const from = shift(today(), -6),
        all = [...ent(ym), ...ent(addM(ym, -1))].filter((e) => e.t === 'out'),
        first = all.length ? all[all.length - 1].d : today(),
        wk = all.filter((e) => e.d >= from && e.d <= today() && e.c !== 'home' && e.c !== 'debt'),
        span = Math.min(7, Math.round((new Date(today()) - new Date(first)) / 864e5) + 1);
      const pace = span >= 5 ? sum(wk) / span : 0,
        lasts = pace ? Math.floor(r.left / pace) : 99;
      if (pace && lasts < D - d)
        say.push(`Если тратить как последнюю неделю, по ${txt(nice(pace))} в день, хватит до ${dTxt(shift(today(), lasts))}.`);
    }
  } else {
    k = 'Потрачено';
    n = r.out;
    if (!any)
      say.push(
        cur
          ? 'Записей пока нет. Начните с последней траты, которую помните.'
          : ym > now
            ? 'Месяц ещё не начался.'
            : 'За этот месяц записей нет.',
      );
    else if (r.left !== null)
      say.push(
        r.left >= 0
          ? r.base === 'plan'
            ? `Уложились в бюджет, осталось ${txt(r.left)}.`
            : `Из дохода осталось ${txt(r.left)}.`
          : `Вышли за бюджет на ${txt(-r.left)}.`,
      );
    else if (r.inc && r.inc < r.out + r.sav)
      say.push(
        cur
          ? `Записанного дохода пока меньше на ${txt(r.out + r.sav - r.inc)}.`
          : `Это на ${txt(r.out + r.sav - r.inc)} больше, чем получили.`,
      );
    if (!cur && r.out && prev.out) {
      const p = Math.round((r.out / prev.out - 1) * 100);
      if (p) say.push(`На ${Math.abs(p)}% ${p > 0 ? 'больше' : 'меньше'}, чем в ${MONTHS_IN[mi(addM(ym, -1))]}.`);
    }
    if (any) biggest();
  }
  return { k, n, say, edit };
}
function vMonth() {
  const ym = S.ym,
    r = calc(ym),
    w = S.who,
    h = headline(ym, r);
  $('#vMonth').style.opacity = S.ld[ym] ? 1 : 0.45;
  const past = ym < ymNow();
  put(
    '#kK',
    `<span>${esc(h.k)}${h.edit && r.left !== null ? (r.base === 'plan' ? (r.left < 0 && !past ? '' : ' из бюджета') + (past ? ' ' + txt(r.plan) : '') : past ? '' : ' из дохода') : ''}</span>${h.edit && !past ? `<button data-act="plan" data-k="plan">${r.plan ? `${txt(r.plan)} ${ic('pen')}` : 'Задать бюджет'}</button>` : ''}`,
  );
  const el = $('#kN'),
    s = num(h.n);
  put(el, big(h.n));
  const max = matchMedia('(min-width:980px)').matches ? 148 : 104,
    av = el.clientWidth - 8;
  el.style.fontSize = Math.min(max, av / (wNum(s) + 0.3 + sym().length * 0.28)) + 'px';
  put('#kS', esc(h.say.join(' ')));
  const ag = S.notes[ym];
  $('#kD').hidden = !ag;
  if (ag) put('#kD', `${ic('deal')}<span>Договорились: ${esc(ag)}</span>`);
  const iv = me() === 'a' && !S.demo && w === 'all' && ym === ymNow() && !ls.get('inv') && S.months.size < 2;
  $('#kI').hidden = !iv;
  if (iv)
    put(
      '#kI',
      `<span>${esc(name('b'))} сможет записывать со своего телефона.</span><button class="link" data-act="invite" data-k="inv">Подключить</button><button class="link" data-act="noinv">Скрыть</button>`,
    );
  const pick = (o, t) => (w === 'all' ? t : o[w]),
    F = [
      ['Доход', pick(r.iw, r.inc), 'in'],
      ['Отложено', pick(r.sw, r.sav), 'save'],
    ];
  if (h.k !== 'Потрачено' && w === 'all') F.splice(1, 0, ['Потрачено', r.out]);
  put(
    '#facts',
    F.map(
      ([t, v, a]) =>
        `<div><dt>${t}</dt><dd>${v || !a ? big(v) : `<button data-act="add" data-t="${a}" data-k="f${a}">Записать</button>`}</dd></div>`,
    ).join(''),
  );
  const tab = (x) =>
    `<button class="tab ${x}" data-act="zoom" data-w="${x}" data-k="z${x}" aria-pressed="${w === x}"><span class="tn"><span>${esc(name(x))}</span>${ic(w === x ? 'min' : 'max')}</span><span class="tv">${num(r.w[x])}</span></button>`;
  put(
    '#tabs',
    tab('a') +
      (w !== 'all' ? '<button class="link" data-act="zoom" data-w="all" data-k="zall">Показать всё</button>' : '') +
      tab('b'),
  );
  put(
    '#under',
    tab('ab') + `<p>${r.out ? 'Чем больше блок, тем больше денег ушло. Нажмите на него, чтобы увидеть записи.' : ''}</p>`,
  );
  drawField(r);
  vCats(ym, r);
  vPace(ym, r);
  const pc = $('#pace'),
    fit = matchMedia('(min-width:980px)').matches
      ? Math.max(4, Math.min(12, Math.floor(($('#cats').offsetHeight - (pc.hidden ? 0 : pc.offsetHeight + 44) - 50) / 65)))
      : 5,
    l = [...ent(ym), ...savOf(ym)]
      .filter(inW)
      .sort((p, q) => q.at - p.at || byNew(p, q))
      .slice(0, fit);
  put(
    '#last',
    l.length
      ? `<div class="h" style="margin-top:${$('#pace').hidden ? 0 : 44}px"><h2>Последние записи</h2><button class="link" data-act="go" data-v="records" data-k="all">Все записи</button></div>${l.map((e) => row(e, 1)).join('')}`
      : '',
  );
}

function squarify(items, x, y, w, h) {
  const out = [];
  let l = items.filter((i) => i.v > 0).sort((p, q) => q.v - p.v);
  const tot = l.reduce((s, i) => s + i.v, 0);
  if (!tot) return out;
  if (w < 0.01 || h < 0.01) return l.map((i) => ({ ...i, x, y, w: Math.max(0, w), h: Math.max(0, h) }));
  const k = (w * h) / tot;
  while (l.length) {
    const sh = Math.min(w, h);
    let r = [],
      s = 0,
      best = 1 / 0;
    for (const i of l) {
      const a = i.v * k,
        s2 = s + a,
        mx = (r[0] || i).v * k,
        ws = Math.max((sh * sh * mx) / (s2 * s2), (s2 * s2) / (sh * sh * a));
      if (r.length && ws > best) break;
      r.push(i);
      s = s2;
      best = ws;
    }
    const t = s / sh;
    let p = 0;
    for (const i of r) {
      const n = (i.v * k) / t;
      out.push(w >= h ? { ...i, x, y: y + p, w: t, h: n } : { ...i, x: x + p, y, w: n, h: t });
      p += n;
    }
    if (w >= h) {
      x += t;
      w -= t;
    } else {
      y += t;
      h -= t;
    }
    l = l.slice(r.length);
  }
  return out;
}
const nodes = new Map();
let first = true;
function plot(r, W, H) {
  const by = (w) =>
    Object.entries(r.c)
      .filter(([, c]) => c[w] > 0)
      .map(([id, c]) => ({ k: w + ':' + id, w, c: id, v: c[w] }));
  if (S.who !== 'all') return { B: squarify(by(S.who), 0, 0, W, H), f: null };
  if (!r.T) return { B: [], f: { x: 0, y: 0, w: W, h: H } };
  const hs = (H * r.w.ab) / r.T,
    top = H - hs,
    rest = r.T - r.w.ab,
    wa = rest ? (W * r.w.a) / rest : 0,
    wb = rest ? (W * r.w.b) / rest : 0,
    fw = Math.max(0, W - wa - wb);
  const sv = r.base === 'inc' ? r.sav : 0,
    fr = Math.max(0, rest - r.w.a - r.w.b - sv),
    sh = sv ? (top * sv) / (sv + fr) : 0;
  const B = [...squarify(by('a'), 0, 0, wa, top), ...squarify(by('b'), W - wb, 0, wb, top), ...squarify(by('ab'), 0, top, W, hs)];
  if (sv) B.push({ k: 'sv', v: sv, x: wa, y: top - sh, w: fw, h: sh });
  return { B, f: { x: wa, y: 0, w: fw, h: top - sh } };
}
function drawField(r) {
  const el = $('#field'),
    W = el.clientWidth,
    H = el.clientHeight;
  if (!W) return;
  const { B, f } = plot(r, W, H),
    seen = new Set();
  const pos = (n, x, y, w, h) =>
    Object.assign(n.style, { left: x + 'px', top: y + 'px', width: Math.max(0, w) + 'px', height: Math.max(0, h) + 'px' });
  const edge = (k, y, h, x, w) =>
    k === 'a' ? [0, y, 0, h] : k === 'b' ? [W, y, 0, h] : k === 'ab' ? [x, H, w, 0] : [x, y + h, w, 0];
  for (const b of B) {
    const own = b.k.split(':')[0],
      bw = b.w;
    seen.add(b.k);
    const g = (v, lim, sz) => (v <= 0.5 || v >= lim - 0.5 ? 0 : Math.min(1.5, sz * 0.25)),
      x1 = b.x + g(b.x, W, bw),
      y1 = b.y + g(b.y, H, b.h),
      x2 = b.x + bw - g(b.x + bw, W, bw),
      y2 = b.y + b.h - g(b.y + b.h, H, b.h),
      w = x2 - x1,
      h = y2 - y1;
    let n = nodes.get(b.k);
    if (!n) {
      n = document.createElement(own === 'sv' ? 'div' : 'button');
      if (own !== 'sv') {
        n.type = 'button';
        n.dataset.act = 'blk';
      }
      n.className = 'blk ' + own;
      n.dataset.b = b.k;
      pos(n, ...edge(own, y1, h, x1, w));
      el.append(n);
      nodes.set(b.k, n);
      n.offsetWidth;
    }
    const c = own === 'sv' ? { n: 'Отложено', i: 'pig' } : cat(b.c),
      v = num(b.v),
      em = wNum(v);
    let html = '';
    const px = w < 120 ? 13 : 14,
      pd = w < 120 ? 9 : 12,
      fs = Math.min(58, (w - pd * 2) / em, (h - 38) * 0.95),
      short = c.n.split(' ')[0],
      t = wTxt(c.n, px) <= w - pd * 2 + 2 ? c.n : short.length > 3 && wTxt(short, px) <= w - pd * 2 + 2 ? short : '';
    n.classList.toggle('sm', w < 120);
    const f1 = Math.min(26, h * 0.66),
      one = t && fs < 19 && h >= 20 && wTxt(t, px) + em * f1 + pd * 2 + 12 <= w;
    n.classList.toggle('one', !!one);
    if (one) html = `<span>${esc(t)}</span><b style="font-size:${f1.toFixed(1)}px">${v}</b>`;
    else if (t && fs >= 19) html = `<span>${esc(t)}</span><b style="font-size:${fs.toFixed(1)}px">${v}</b>`;
    else if (t && h >= 32) html = `<span>${esc(t)}</span>`;
    else if (w >= 30 && h >= 30) html = ic(c.i);
    put(
      n,
      `<i class="vh">${esc(own === 'sv' ? '' : name(own) + ', ')}${html.includes('<span>') ? '' : esc(c.n) + ', '}${html.includes('<b') ? '' : v + ', '}</i>` +
        html,
    );
    n._t = [
      c.n,
      own === 'sv' ? '' : name(own),
      b.v,
      r.T && S.who === 'all' ? Math.round((b.v / r.T) * 100) : Math.round((b.v / (r.w[own] || b.v)) * 100),
      S.who === 'all' ? (r.base === 'plan' ? 'бюджета' : r.base === 'inc' ? 'дохода' : 'трат месяца') : 'личных трат',
    ];
    if (first) el.classList.remove('still');
    pos(n, x1, y1, w, h);
  }
  for (const [k, n] of nodes)
    if (!seen.has(k)) {
      nodes.delete(k);
      const o = k.split(':')[0],
        q = n.getBoundingClientRect(),
        z = el.getBoundingClientRect();
      pos(n, ...edge(o, q.top - z.top, q.height, q.left - z.left, q.width));
      n.style.pointerEvents = 'none';
      setTimeout(() => n.remove(), 520);
    }
  let fr = $('.free', el);
  if (!fr) {
    fr = document.createElement('div');
    fr.className = 'free';
    el.prepend(fr);
  }
  const empty = !r.out && S.who === 'all',
    lab =
      S.who !== 'all'
        ? r.w[S.who]
          ? ''
          : 'Записей пока нет'
        : empty
          ? `Здесь появятся траты: слева ${name('a')}, справа ${name('b')}, снизу общие`
          : 'Свободно';
  if (f || !B.length) {
    const q = f || { x: 0, y: 0, w: W, h: H };
    pos(fr, q.x, q.y, q.w, q.h);
    const fit = empty || !B.length ? q.w > 150 : q.w >= wTxt('Свободно', 16) + 20 && q.h >= 40;
    fr.textContent = fit ? lab : '';
  } else fr.textContent = '';
  first = false;
}

function vCats(ym, r) {
  const w = S.who,
    L = cats().map((c) => ({ c, x: r.c[c.id] || { a: 0, b: 0, ab: 0, t: 0 }, lim: w === 'all' ? r.lim[c.id] || 0 : 0 })),
    known = new Set(L.map((l) => l.c.id));
  for (const id in r.c) if (!known.has(id)) L.push({ c: cat(id), x: r.c[id], lim: 0 });
  const R = L.map((l) => ({ ...l, v: w === 'all' ? l.x.t : l.x[w] }))
      .filter((l) => l.v > 0 || l.lim)
      .sort((p, q) => q.v - p.v || q.lim - p.lim),
    mx = Math.max(1, ...R.map((l) => Math.max(l.v, l.lim)));
  put(
    '#cats',
    `<div class="h"><h2>Куда уходят деньги${w === 'all' ? '' : ': ' + esc(name(w))}</h2>${w !== 'all' || ym < ymNow() ? '' : '<button class="link" data-act="plan" data-k="lim">Лимиты</button>'}</div>${w === 'all' && R.length ? `<div class="keys">${['a', 'b', 'ab'].map((x) => `<span><i class="q ${x}"></i>${esc(name(x))}</span>`).join('')}</div>` : ''}${
      R.map(({ c, v, x, lim }) => {
        const seg = ['a', 'b', 'ab'].filter((k) => (w === 'all' || w === k) && x[k] > 0),
          ov = lim && v > lim,
          st = !lim
            ? ''
            : ov
              ? `<small class="over">${ic('warn')}Лимит ${txt(lim)} превышен на ${txt(v - lim)}</small>`
              : `<small>Осталось ${txt(lim - v)} из ${txt(lim)}</small>`;
        return `<button class="cat" data-act="cat" data-c="${esc(c.id)}" data-k="c${esc(c.id)}"><span class="tile">${ic(c.i)}</span><strong>${esc(c.n)}</strong><span class="v">${big(v)}</span><span class="meter">${lim ? `<i class="tr" style="width:${(lim / mx) * 100}%"></i>` : ''}<span class="sg" style="width:${(v / mx) * 100}%">${seg.map((k) => `<i class="${k}" style="flex:${x[k]} 0 0"></i>`).join('')}</span>${lim ? `<i class="tk" style="left:${(lim / mx) * 100}%"></i>` : ''}</span>${st}</button>`;
      }).join('') || '<p class="none dim">Запишите первую трату, и здесь появятся категории.</p>'
    }`,
  );
}

const cum = (ym) => {
  const a = Array(daysIn(ym)).fill(0);
  for (const e of ent(ym)) if (e.t === 'out' && inW(e)) a[+e.d.slice(8) - 1] += e.s;
  for (let i = 1; i < a.length; i++) a[i] += a[i - 1];
  return a;
};
function vPace(ym, r) {
  const now = ymNow(),
    pm = addM(ym, -1),
    A = cum(ym),
    P = cum(pm),
    cur = ym === now,
    d = cur
      ? Math.max(
          +today().slice(8),
          ...ent(ym)
            .filter((e) => e.t === 'out' && inW(e))
            .map((e) => +e.d.slice(8)),
        )
      : A.length,
    has = A[A.length - 1] > 0,
    hp = P[P.length - 1] > 0;
  $('#pace').hidden = !has;
  if (!has) return;
  const pa = A[d - 1],
    pp = P[Math.min(d, P.length) - 1],
    df = pp ? Math.round((pa / pp - 1) * 100) : 0,
    lim = S.who === 'all' ? r.plan : 0;
  $('#pT').textContent =
    (S.who === 'all' ? '' : name(S.who) + '. ') +
    (hp && pp
      ? cur
        ? `К ${d} ${MONTHS_OF[mi(ym)]} потрачено ${df ? `на ${Math.abs(df)}% ${df < 0 ? 'меньше' : 'больше'}, чем` : 'столько же, сколько'} к ${Math.min(d, P.length)} ${MONTHS_OF[mi(pm)]}`
        : `${MONTHS[mi(ym)]}: как росли траты`
      : 'Как растут траты за месяц');
  put(
    '#pK',
    `<span><i></i>${MONTHS[mi(ym)]} ${txt(pa)}</span>${hp ? `<span class="p"><i></i>${MONTHS[mi(pm)]} ${txt(P[P.length - 1])}</span>` : ''}${lim ? `<span class="l"><i></i>Бюджет ${txt(lim)}</span>` : ''}`,
  );
  const el = $('#chart'),
    W = el.clientWidth,
    H = 214;
  if (!W) return;
  const n = Math.max(A.length, hp ? P.length : 0),
    mx = Math.max(pa, hp ? P[P.length - 1] : 0, lim) * 1.06,
    X = (i) => (i / (n - 1)) * (W - 10) + 5,
    Y = (v) => H - 26 - (v / mx) * (H - 44);
  const step = (() => {
      const q = mx / 3,
        m = 10 ** Math.floor(Math.log10(q));
      return [1, 2, 5, 10].map((k) => k * m).find((k) => k >= q);
    })(),
    short = (v) => {
      const u = v / 100;
      return u >= 1e6
        ? exact.format(u / 1e6).replace(/,?0+$/, '') + ' млн'
        : u >= 1e4
          ? whole.format(u / 1e3) + ' тыс.'
          : whole.format(u);
    };
  let g = '';
  for (let v = step; v < mx; v += step)
    if (!lim || Math.abs(Y(v) - Y(lim)) > 20)
      g += `<path d="M0 ${Y(v)}H${W}" stroke="var(--line)"/><text x="0" y="${Y(v) - 5}" font-size="13" fill="var(--dim)">${short(v)}</text>`;
  for (const q of [1, 10, 20, A.length])
    g += `<text x="${X(q - 1)}" y="${H - 5}" font-size="13" fill="var(--dim)" text-anchor="${q === 1 ? 'start' : q === A.length ? 'end' : 'middle'}">${q}</text>`;
  const line = (a, to) =>
    a
      .slice(0, to)
      .map((v, i) => (i ? 'L' : 'M') + X(i).toFixed(1) + ' ' + Y(v).toFixed(1))
      .join('');
  put(
    el,
    `<svg role="img" aria-label="Накопленные траты по дням: ${esc(MONTHS[mi(ym)].toLowerCase())} ${esc(txt(pa))}${hp ? ', ' + esc(MONTHS[mi(pm)].toLowerCase() + ' ' + txt(P[P.length - 1])) : ''}"><path d="M0 ${Y(0)}H${W}" stroke="var(--edge)"/>${g}${lim ? `<path d="M0 ${Y(lim)}H${W}" stroke="var(--dim)" stroke-width="1.5" stroke-dasharray="6 4"/>` : ''}${hp ? `<path d="${line(P, P.length)}" fill="none" stroke="var(--edge)" stroke-width="2" stroke-linejoin="round"/>` : ''}<path d="${line(A, d)}" fill="none" stroke="var(--ink)" stroke-width="3" stroke-linejoin="round" stroke-linecap="round"/><circle cx="${X(d - 1)}" cy="${Y(pa)}" r="6" fill="var(--ink)" stroke="var(--bg)" stroke-width="2"/><path class="ch" stroke="var(--ink)" visibility="hidden"/></svg>`,
  );
  el._p = (i) => {
    if (i < 0 || i >= n) return null;
    $('.ch', el).setAttribute('visibility', 'visible');
    $('.ch', el).setAttribute('d', `M${X(i)} 10V${Y(0)}`);
    return `<b>${i + 1}-е число</b>${i < d ? `<br>${MONTHS[mi(ym)]}: ${txt(A[i])}` : ''}${hp && i < P.length ? `<br>${MONTHS[mi(pm)]}: ${txt(P[i])}` : ''}`;
  };
  el._i = (x) => Math.round(((x - 5) / (W - 10)) * (n - 1));
}

/* --- записи --- */

function row(e, dt) {
  const c = e.t === 'out' ? cat(e.c) : { n: KINDS[e.t], i: e.t === 'in' ? 'coins' : 'pig' },
    who = e.w === 'ab' ? (e.t === 'out' ? 'общее' : 'вместе') : name(e.w),
    sub = [
      e.n && dt !== 2 ? c.n : '',
      who,
      dt ? (e.d === today() ? 'сегодня' : e.d === shift(today(), -1) ? 'вчера' : dTxt(e.d)) : '',
    ]
      .filter(Boolean)
      .join(', ');
  return `<button class="row" data-act="edit" data-e="${esc(e.id)}" data-m="${e.t === 'save' ? '' : ymOf(e.d)}" data-k="${dt ? 'l' : 'e'}${esc(e.id)}"><span class="tile ${e.w}">${ic(c.i)}</span><span><strong>${esc(e.n || c.n)}</strong><small>${esc(sub.charAt(0).toUpperCase() + sub.slice(1))}${e.p ? ic('send') + '<i class="vh">отправляется</i>' : ''}</small></span><span class="v"><span class="m">${e.t === 'in' ? '+' : ''}${num(e.s, 1)}<i>${esc(sym())}</i></span></span></button>`;
}
function vRecords() {
  const ym = S.ym,
    q = S.q.trim().toLowerCase(),
    qd = q.replace(/[\s\u00a0]/g, '').replace('.', ',');
  put(
    '#rW',
    ['all', 'a', 'b', 'ab']
      .map(
        (w) =>
          `<button data-act="who" data-w="${w}" data-k="w${w}" aria-pressed="${S.who === w}">${w === 'all' ? 'Все' : esc(name(w))}</button>`,
      )
      .join(''),
  );
  const all = [...ent(ym), ...savOf(ym)].filter(inW),
    hit = all
      .filter(
        (e) =>
          (!S.day || e.d === S.day) &&
          (!q ||
            [e.n, e.t === 'out' ? cat(e.c).n : KINDS[e.t], name(e.w), e.t === 'save' ? 'отложили' : '']
              .join(' ')
              .toLowerCase()
              .includes(q) ||
            (/^[\d,]+$/.test(qd) && num(e.s, 1).replace(/\s/g, '').startsWith(qd))),
      )
      .sort(byNew);
  $('#vRecords').style.opacity = S.ld[ym] ? 1 : 0.45;
  let h = '',
    d = '';
  const o = sum(hit.filter((e) => e.t === 'out'));
  if ((q || S.day || S.who !== 'all') && all.length)
    h += `<p class="none" style="padding:14px 0 0">${hit.length ? `${hit.length} ${plural(hit.length, 'запись', 'записи', 'записей')}${o ? ', траты на ' + txt(o) : ''}` : 'Ничего не нашлось'}${S.day ? `, ${dTxt(S.day)}` : ''}. <button class="link" data-act="clear" data-k="clr">Показать все</button></p>`;
  for (const e of hit) {
    if (e.d !== d) {
      d = e.d;
      const t = sum(hit.filter((x) => x.d === d && x.t === 'out')),
        wd = new Date(+d.slice(0, 4), +d.slice(5, 7) - 1, +d.slice(8)).toLocaleDateString('ru-RU', { weekday: 'long' });
      h += `<div class="day"><h2>${d === today() ? 'Сегодня' : d === shift(today(), -1) ? 'Вчера' : dTxt(d)}<span class="dim" style="font-weight:400">, ${d === today() || d === shift(today(), -1) ? dTxt(d) : wd}</span></h2><span>${t ? txt(t) : ''}</span></div>`;
    }
    h += row(e);
  }
  if (!all.length && S.ld[ym])
    h = `<div class="none"><p>${S.who === 'all' ? `За ${MONTHS[mi(ym)].toLowerCase()} записей пока нет.` : `${esc(name(S.who))}: записей за ${MONTHS[mi(ym)].toLowerCase()} пока нет.`}</p>${'<button class="btn" data-act="add">Записать трату</button>'}</div>`;
  put('#list', h);
  const D = daysIn(ym),
    t = Array(D).fill(0);
  for (const e of ent(ym)) if (e.t === 'out' && inW(e)) t[+e.d.slice(8) - 1] += e.s;
  const mx = Math.max(...t, 1),
    off = (new Date(+ym.slice(0, 4), mi(ym), 1).getDay() + 6) % 7;
  put(
    '#cal',
    `<h2>Траты по дням</h2><div class="g">${['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'].map((x) => `<span>${x}</span>`).join('')}${'<span></span>'.repeat(off)}${t
      .map((v, i) => {
        const k = `${ym}-${pad(i + 1)}`,
          f = Math.sqrt(v / mx),
          p = f > 0.8 ? 70 : f > 0.5 ? 38 : f > 0.28 ? 24 : 12,
          u = v / 100;
        return `<button data-act="day" data-d="${k}" data-k="d${k}" aria-pressed="${S.day === k}" class="${k === today() ? 'td' : ''}" style="${v ? `background:color-mix(in srgb,var(--ink) ${p}%,var(--bg));color:var(${p === 70 ? '--bg' : '--ink'})` : 'color:var(--dim)'}">${i + 1}<i class="vh"> ${MONTHS_OF[mi(ym)]}, ${v ? 'потрачено ' : 'без трат'}</i>${v ? `<small>${u >= 1e6 ? whole.format(u / 1e6) + ' млн' : whole.format(u)}</small>` : ''}</button>`;
      })
      .join('')}</div>`,
  );
}

/* --- учимся --- */
function vLearn() {
  const now = ymNow(),
    pm = addM(now, -1),
    r = calc(now),
    pr = calc(pm),
    td = today();
  const days = new Set([0, -1, -2, -3].flatMap((n) => ent(addM(now, n)).map((e) => e.d))),
    last = [...Array(14)].map((_, i) => shift(td, i - 13)),
    got = last.filter((d) => days.has(d)).length;
  put(
    '#w1',
    `<h3>${got} из последних 14 дней с записями</h3><div class="days">${last.map((d) => `<button data-act="addday" data-d="${d}" data-k="dd${d}" class="${days.has(d) ? 'ok' : ''}" aria-label="${dTxt(d)}: ${days.has(d) ? 'есть записи' : 'нет записей, дописать'}">${+d.slice(8)}</button>`).join('')}</div><p class="dim">Нажмите на пустой день, чтобы дописать забытое.</p>`,
  );
  /* 50/30/20: берём текущий месяц, если в нём записан доход, иначе прошлый */
  const bm = r.inc || !pr.inc ? now : pm,
    b = bm === now ? r : pr,
    g = { need: 0, want: 0 };
  for (const id in b.c) g[cat(id).g] += b.c[id].t;
  const bs = b.inc || b.out,
    pc = (v) => (bs ? Math.round((v / bs) * 100) : 0);
  const gauge = (t, v, to, word) =>
    `<div class="gauge"><span><strong>${t}</strong> ${pc(v)}%</span><b>${big(v)}</b><span class="t"><i style="width:${Math.min(100, pc(v))}%"></i>${to ? `<u style="left:${to}%"></u>` : ''}</span>${to ? `<small>Ориентир: ${word} ${to}%${b.inc ? ', это ' + txt(nice((b.inc * to) / 100)) : ''}</small>` : ''}</div>`;
  const chip = (c) => `<button data-act="grp" data-c="${esc(c.id)}" data-k="g${esc(c.id)}">${ic(c.i)}${esc(c.n)}</button>`,
    vis = cats().filter((c) => !c.off);
  put(
    '#w2',
    (b.out
      ? `<h3>${MONTHS[mi(bm)]}: ${b.inc ? 'доля дохода' : 'доля трат'}</h3>${gauge('Нужное', g.need, b.inc ? 50 : 0, 'до')}${gauge('Желаемое', g.want, b.inc ? 30 : 0, 'до')}${b.inc ? gauge('Отложено', b.sav, 20, 'от') : '<p>Запишите доход, и появится сравнение с 50/30/20.</p>'}`
      : '<p>Как только появятся траты, здесь будет видно, сколько уходит на нужное и на желаемое.</p>') +
      (b.inc ? '' : `<button class="btn" data-act="add" data-t="in">Записать доход</button>`) +
      `<h3 style="margin-top:24px">Считаем нужным</h3><div class="grp">${vis
        .filter((c) => c.g === 'need')
        .map(chip)
        .join('')}</div><h3>Считаем желаемым</h3><div class="grp">${vis
        .filter((c) => c.g === 'want')
        .map(chip)
        .join('')}</div><p class="dim">Нажмите на категорию, чтобы перенести её в другую группу.</p>`,
  );
  const P = planOf(now),
    lims = Object.keys(P.cats).length,
    full = pr.out > 0 && [...days].filter((d) => ymOf(d) === pm).length >= 10;
  const sg = full
    ? Object.entries(pr.c)
        .filter(([id, c]) => cat(id).g === 'want' && c.t > 0 && !P.cats[id])
        .sort((p, q) => q[1].t - p[1].t)
        .slice(0, 3)
    : [];
  put(
    '#w3',
    `${lims ? `<h3>${plural(lims, 'Стоит', 'Стоят', 'Стоят')} ${lims} ${plural(lims, 'лимит', 'лимита', 'лимитов')}</h3>` : ''}${
      sg.length
        ? `<p>В ${MONTHS_IN[mi(pm)]} больше всего желаемых трат${lims ? ' без лимита' : ''} пришлось сюда:</p><div>${sg
            .map(([id, c]) => {
              const v = nice(c.t * 0.9);
              return `<div class="sug"><span><strong>${esc(cat(id).n)}</strong><br><span class="dim">Потратили ${txt(c.t)}</span></span><button class="btn2" data-act="setlim" data-c="${esc(id)}" data-v="${v}" data-k="sl${esc(id)}">Лимит ${txt(v)}</button></div>`;
            })
            .join('')}</div>`
        : lims
          ? ''
          : '<p>Подсказки появятся, когда наберётся полный месяц записей. Если уже знаете, где тратите лишнее, поставьте лимит сами.</p>'
    }<button class="btn" data-act="plan">${lims ? 'Изменить план' : 'Открыть план'}</button>`,
  );
  /* подушка: среднее нужного за полные месяцы, а если их нет, то за текущий */
  const kept = (m) => [...days].filter((d) => ymOf(d) === m).length,
    nd = [-1, -2, -3]
      .map((n) => addM(now, n))
      .filter((m) => kept(m) >= 15)
      .map(calc)
      .map((x) => Object.entries(x.c).reduce((t, [id, c]) => t + (cat(id).g === 'need' ? c.t : 0), 0)),
    cn = Object.entries(r.c).reduce((t, [id, c]) => t + (cat(id).g === 'need' ? c.t : 0), 0),
    avg = nd.length ? nd.reduce((x, y) => x + y, 0) / nd.length : kept(now) >= 14 ? cn : 0,
    goal = avg * 3,
    have = sum(S.sav),
    rate = sum(S.sav.filter((e) => e.d > shift(td, -90))) / 3,
    left = Math.max(0, goal - have),
    mo = rate && left ? Math.ceil(left / rate) : 0;
  put(
    '#w4',
    goal
      ? `<div class="gauge"><span><strong>Отложено</strong> ${Math.min(100, Math.floor((have / goal) * 100))}%</span><b>${big(have)}</b><span class="t"><i style="width:${Math.min(100, (have / goal) * 100)}%"></i></span><small>Цель ${txt(goal)}: нужное у вас занимает ${txt(avg)} в месяц${nd.length ? '' : ', пока по неполному месяцу'}.</small></div><p>${!left ? 'Подушка собрана. Дальше можно копить на цели.' : mo ? `Если откладывать как сейчас, по ${txt(nice(rate))} в месяц, соберёте за ${mo} ${plural(mo, 'месяц', 'месяца', 'месяцев')}, ${mo > 60 ? 'это долго: попробуйте увеличить взнос' : 'к ' + MONTHS_OF[mi(addM(now, mo))].replace(/я$/, 'ю').replace(/а$/, 'у') + ' ' + addM(now, mo).slice(0, 4)}.` : b.inc ? `Начните с 10% дохода: это ${txt(nice(b.inc * 0.1))}.` : 'Начните с любой суммы, важна привычка.'}</p><button class="btn" data-act="add" data-t="save">Записать, что отложили</button>`
      : `<p>Сумму посчитаю, когда наберутся две недели записей. ${have ? `Уже отложено ${txt(have)}.` : 'Откладывать можно начать и раньше.'}</p><button class="btn" data-act="add" data-t="save">Записать, что отложили</button>`,
  );
  const ms = [-3, -2, -1, 0]
      .map((n) => addM(now, n))
      .map((m) => [m, calc(m).out])
      .filter((x) => x[1]),
    mm = Math.max(1, ...ms.map((x) => x[1]));
  put(
    '#w5',
    ms.length > 1
      ? `<h3>Траты по месяцам</h3><div class="mm" style="margin-top:10px">${ms.map(([m, v]) => `<span>${MONTHS[mi(m)]}${m === now ? ', пока' : ''}</span><span class="br" style="width:${(v / mm) * 100}%"></span><b>${big(v)}</b>`).join('')}</div>`
      : '',
  );
  const nx = addM(now, 1),
    key = (S.agKey = +td.slice(8) <= 7 && !S.notes[nx] ? now : nx),
    ag = $('#ag');
  $('#agL').textContent = `О чём договорились на ${MONTHS[mi(key)].toLowerCase()}`;
  if (document.activeElement !== ag && !ag.dataset.dirty) ag.value = S.notes[key] || '';
  const done = [days.size >= 14, b.inc > 0 && b.out > 0, lims >= 2, goal > 0 && have >= goal, !!(S.notes[nx] || S.notes[now])],
    c = done.indexOf(false);
  done.forEach((ok, i) => {
    const s = $('#s' + (i + 1));
    s.classList.toggle('cur', i === c);
    put($('.st', s), ok ? ic('check') + 'Пройден' : i === c ? 'Сейчас вы здесь' : '');
  });
  $('#prog').setAttribute('aria-label', `Пройдено ${done.filter(Boolean).length} из 5`);
  put('#prog', done.map((ok, i) => `<i class="${ok ? 'ok' : i === c ? 'cur' : ''}"></i>`).join(''));
}

/* --- окна --- */
const open = (d) => {
    const el = $(d);
    if (!el.open) el.showModal();
    $('.dc', el).scrollTop = 0;
  },
  shut = () => $$('dialog[open]').forEach((d) => d.close());
$$('dialog').forEach((d) =>
  d.addEventListener('click', (e) => {
    if (e.target === d) {
      const r = d.getBoundingClientRect();
      if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) d.close();
    }
  }),
);
let tt;
function hush() {
  const t = $('#toast');
  clearTimeout(tt);
  try {
    t.hidePopover();
  } catch {}
  t.hidden = true;
}
function toast(msg, act, fn, ms = 6000) {
  const t = $('#toast');
  hush();
  t.replaceChildren();
  const s = document.createElement('span');
  s.textContent = msg;
  t.append(s);
  if (act) {
    const b = document.createElement('button');
    b.textContent = act;
    b.onclick = () => {
      hush();
      fn();
    };
    t.append(b);
  }
  t.hidden = false;
  try {
    t.showPopover();
  } catch {}
  tt = setTimeout(hush, ms);
}
function group(el) {
  const tail = el.value.length - (el.selectionStart ?? el.value.length);
  let v = el.value.replace(/[^\d.,]/g, '').replace(/\./g, ',');
  const k = v.indexOf(','),
    a = (k < 0 ? v : v.slice(0, k)).replace(/^0+(?=\d)/, '').slice(0, 11),
    o =
      a.replace(/\B(?=(\d{3})+$)/g, '\u00a0') +
      (k < 0
        ? ''
        : ',' +
          v
            .slice(k + 1)
            .replace(/,/g, '')
            .slice(0, 2));
  if (o !== el.value) {
    el.value = o;
    const p = Math.max(0, o.length - tail);
    el.setSelectionRange(p, p);
  }
}
const radio = (n) => $(`#fEntry [name=${n}]:checked`)?.value;
function sumSize() {
  const el = $('#eSum');
  el.style.fontSize = el.value.length > 11 ? '44px' : el.value.length > 8 ? '56px' : '';
}
function typeUI() {
  const t = radio('t');
  $('#eCF').hidden = t !== 'out';
  $('#eWL').textContent = { out: 'Чья трата', in: 'Чей доход', save: 'Кто отложил' }[t];
  $$('#eWho em').forEach((e, i) => {
    if (i === 2) e.textContent = { out: 'Общая', in: 'Общий', save: 'Вместе' }[t];
  });
  $('#eNL').textContent = !S.demo && auth?.open ? 'Заметка, её увидят все' : 'Заметка';
  $('#eNote').placeholder = { out: 'Например, подарок маме', in: 'Например, зарплата', save: 'Например, на подушку' }[t];
}
function openEntry(p = {}, old = null) {
  editing = old;
  shut();
  const w = p.w || me(),
    c = p.c || '';
  $('#eT').textContent = old ? 'Изменить запись' : 'Новая запись';
  $('#eGo').textContent = old ? 'Сохранить' : 'Записать';
  $('#eDel').hidden = $('#eRe').hidden = !old;
  $('#eErr').textContent = '';
  $('#eCur').textContent = sym();
  put(
    '#eWho',
    [
      ['a', 'pa'],
      ['b', 'pb'],
      ['ab', 'ps'],
    ]
      .map(
        ([k, cl]) =>
          `<label class="pick"><input type="radio" name="w" value="${k}"><span class="${cl}"><em>${k === 'ab' ? '' : esc(name(k))}</em></span></label>`,
      )
      .join(''),
  );
  put(
    '#eCat',
    cats()
      .filter((x) => !x.off || x.id === c)
      .map(
        (x) => `<label class="pick"><input type="radio" name="c" value="${esc(x.id)}"><span>${ic(x.i)}${esc(x.n)}</span></label>`,
      )
      .join(''),
  );
  $$('#fEntry input[type=radio]').forEach((r) => (r.checked = false));
  const on = (n, v) => {
    const r = $$(`#fEntry [name=${n}]`).find((r) => r.value === v);
    if (r) r.checked = true;
  };
  on('t', p.t || 'out');
  on('w', w);
  on('c', c);
  const d = p.d || '',
    yd = shift(today(), -1),
    dm = p.dm || (!d || d === today() ? 't' : d === yd ? 'y' : 'o');
  on('dm', dm);
  $('#eDate').value = dm === 'o' ? d : '';
  dateUI();
  $('#eDate').max = `${+today().slice(0, 4) + 2}-12-31`;
  $('#eSum').value = p.sum ?? raw(p.s || 0);
  $('#eNote').value = p.n || '';
  sumSize();
  typeUI();
  open('#dEntry');
  if (!old || !p.s) $('#eSum').focus();
}
const dateUI = () => {
  const v = $('#eDate').value;
  $('#dPick').classList.toggle('on', !!v);
  $('#eDT').textContent = v ? dFull(v) : 'Другой день';
};
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
$('#eSum').addEventListener('input', (e) => {
  group(e.target);
  sumSize();
  $('#eErr').textContent = '';
});
$('#eDate').addEventListener('change', (e) => {
  $(e.target.value ? '#dmO' : '#dmT').checked = true;
  dateUI();
});
$('#fEntry').addEventListener('change', (e) => {
  if (e.target.name === 't') typeUI();
  if (e.target.name === 'dm' && e.target.value !== 'o') {
    $('#eDate').value = '';
    dateUI();
  }
  if (e.target.name === 'c') {
    $('#eErr').textContent = '';
    $('#eSum').blur();
  }
});
$('#fEntry').addEventListener('submit', (ev) => {
  ev.preventDefault();
  const s = parseSum($('#eSum').value),
    t = radio('t'),
    c = radio('c'),
    w = radio('w'),
    old = editing,
    err = $('#eErr');
  if (!(s > 0)) {
    err.textContent = 'Впишите сумму.';
    $('#eSum').focus();
    return;
  }
  if (t === 'out' && !c) {
    err.textContent = 'Выберите, на что потратили.';
    $('#eCat').scrollIntoView({ block: 'center' });
    return;
  }
  const dm = radio('dm'),
    d = dm === 'o' ? $('#eDate').value : dm === 'y' ? shift(today(), -1) : today();
  const e = { id: old?.id || uid(), t, s, w, d, n: $('#eNote').value.trim(), at: old?.at || Date.now(), c: t === 'out' ? c : '' };
  $('#dEntry').close();
  const word = `${t === 'out' ? cat(c).n : KINDS[t]}, ${txt(s, 1)}`;
  if (S.view !== 'learn' && !S.day) S.ym = ymOf(d);
  paint();
  saveEntry(e, old);
  if (old)
    toast(`Сохранено: ${word}`, 'Вернуть как было', () => {
      saveEntry(old, e);
      toast('Вернул как было');
    });
  else
    toast(`Записано: ${word}`, 'Отменить', () => {
      dropEntry(e);
      toast('Запись отменена');
    });
});
function openCat(id, w = 'all') {
  shut();
  const ym = S.ym,
    r = calc(ym),
    c = cat(id),
    l = ent(ym).filter((e) => e.t === 'out' && e.c === id && (w === 'all' || e.w === w)),
    lim = w === 'all' ? r.lim[id] : 0,
    v = sum(l);
  $('#cT').innerHTML = `<span class="tile ${w === 'all' ? '' : w}">${ic(c.i)}</span>${esc(c.n)}`;
  $('#cB').innerHTML =
    `<p>${MONTHS[mi(ym)]}${w === 'all' ? '' : ', ' + esc(w === 'ab' ? 'общее' : name(w))}: ${txt(v)}${v && r.out ? `, ${Math.round((v / r.out) * 100) || 'меньше 1'}% всех трат` : ''}.${lim ? (v > lim ? ` Лимит ${txt(lim)} превышен на ${txt(v - lim)}.` : ` До лимита ещё ${txt(lim - v)}.`) : ''}</p><div>${l.map((e) => row(e, 2)).join('') || '<p class="dim">Записей пока нет.</p>'}</div>`;
  $('#cF').innerHTML =
    `<button class="btn" data-act="addcat" data-c="${esc(id)}" data-w="${w === 'all' ? '' : w}">Записать сюда</button>${ym < ymNow() ? '' : `<button class="btn2" data-act="plan" data-c="${esc(id)}">${r.lim[id] ? 'Изменить лимит' : 'Поставить лимит'}</button>`}`;
  open('#dCat');
}
function openPlan(focus) {
  shut();
  const ym = S.ym < ymNow() ? ymNow() : S.ym,
    r = calc(ym),
    pr = calc(addM(ym, -1)),
    inc = r.inc || pr.inc;
  S.planYm = ym;
  $('#pnT').textContent = `План на ${MONTHS[mi(ym)].toLowerCase()}`;
  $('#pnB').innerHTML =
    `<div><label class="fld">Бюджет на месяц, ${esc(sym())}<input id="pT0" inputmode="decimal" value="${raw(r.plan)}" placeholder="Сколько готовы потратить вдвоём"></label><p class="dim" style="margin-top:8px">Действует и в следующих месяцах, пока не измените.</p>${inc ? `<button type="button" class="btn2" style="margin-top:10px" data-act="p80" data-v="${nice(inc * 0.8)}">80% дохода: ${txt(nice(inc * 0.8))}</button>` : ''}</div><div><h3>Лимиты по категориям</h3><p class="dim" id="pSum"></p><div style="margin-top:6px">${cats()
      .filter((c) => !c.off || r.lim[c.id])
      .map((c) => {
        const p = pr.c[c.id]?.t,
          u = r.c[c.id]?.t;
        return `<label class="lim"><span class="tile">${ic(c.i)}</span><span>${esc(c.n)}<small>${p ? `в ${MONTHS_IN[mi(addM(ym, -1))]} ${txt(p)}` : u ? `уже ${txt(u)}` : ''}</small></span><input class="inp" id="pl-${esc(c.id)}" data-c="${esc(c.id)}" inputmode="decimal" placeholder="Без лимита" value="${raw(r.lim[c.id])}"></label>`;
      })
      .join('')}</div></div>`;
  planSum();
  open('#dPlan');
  const f = (focus && document.getElementById('pl-' + focus)) || $('#pT0');
  f.focus();
  if (focus) f.scrollIntoView({ block: 'center' });
}
function planSum() {
  const t = parseSum($('#pT0').value) || 0,
    s = $$('#pnB [data-c]').reduce((x, i) => x + (parseSum(i.value) || 0), 0);
  $('#pSum').textContent = s
    ? `В сумме ${txt(s)}${t ? (s > t ? `, это на ${txt(s - t)} больше бюджета` : ` из ${txt(t)}`) : ''}.`
    : 'Ставьте только там, где хотите себя остановить.';
}
$('#pnB').addEventListener('input', (e) => {
  group(e.target);
  planSum();
});
$('#fPlan').addEventListener('submit', (e) => {
  e.preventDefault();
  const c = {};
  $$('#pnB [data-c]').forEach((i) => {
    const v = parseSum(i.value);
    if (v > 0) c[i.dataset.c] = v;
  });
  const d = { total: parseSum($('#pT0').value) || 0, cats: c, at: Date.now() },
    k = S.planYm;
  $('#dPlan').close();
  store.put(
    'plans/' + k,
    d,
    `План на ${MONTHS[mi(k)].toLowerCase()}${d.total ? ': ' + txt(d.total).replace(/\u00a0/g, ' ') : ''}`,
  );
  toast('План сохранён');
});
/* ---------- настройки ---------- */

const keyUrl = (who) => {
  const [owner] = auth.repo.split('/');
  const q = new URLSearchParams({
    name: `Деньги на двоих, ${who}`.slice(0, 40),
    description: 'Открывает записи в приложении «Деньги на двоих». Нужен один репозиторий.',
    ...(owner && { target_name: owner }),
    expires_in: '366',
    contents: 'read',
    actions: 'write',
  });
  return `https://github.com/settings/personal-access-tokens/new?${q}`;
};
const clock = (ms) => new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

function netText() {
  const n = S.net;
  const count = `${n.pending} ${plural(n.pending, 'изменение', 'изменения', 'изменений')}`;
  if (n.error) return 'Записи сейчас не сохраняются на GitHub. Что сделать, написано вверху экрана.';
  if (n.offline)
    return n.pending
      ? `Нет сети. На телефоне ${count}, отправлю, когда появится интернет.`
      : 'Нет сети. Показаны записи с последней проверки.';
  if (n.pending) return `Отправляется: ${count}. GitHub Actions сохраняет их примерно за полминуты.`;
  return `Всё сохранено. Последняя проверка в ${clock(n.at)}.`;
}

function openSet(where) {
  shut();
  const options = Object.entries(CURRENCIES)
    .map(([k, c]) => `<option value="${k}"${k === S.set.cur ? ' selected' : ''}>${c[1]}, ${c[0]}</option>`)
    .join('');
  const names = `<form id="fSet" autocomplete="off">
      <div class="two">
        <label class="fld">Слева<input id="sA" maxlength="14" value="${esc(S.set.a)}"></label>
        <label class="fld">Справа<input id="sB" maxlength="14" value="${esc(S.set.b)}"></label>
      </div>
      <label class="fld gap">Валюта<select id="sC">${options}</select></label>
      <button class="btn gap">Сохранить</button>
    </form>`;

  const repoUrl = `https://github.com/${esc(auth?.repo)}`;
  const github = S.demo
    ? ''
    : `<div class="hr" id="sNet">
      <h3>Записи на GitHub</h3>
      <p>${netText()}${auth.open ? ' Репозиторий открытый, прочитать записи может любой.' : ''}</p>
      <p class="acts"><button type="button" class="btn2" data-act="refresh">Проверить сейчас</button>
        <a class="link" href="${repoUrl}" target="_blank" rel="noopener">Репозиторий</a>
        <a class="link" href="${repoUrl}/actions" target="_blank" rel="noopener">Журнал Actions</a></p>
      <fieldset><legend>Чей это телефон</legend><div class="seg">${['a', 'b'].map((w) => `<button type="button" data-act="iam" data-w="${w}" aria-pressed="${me() === w}">${esc(name(w))}</button>`).join('')}</div></fieldset>
    </div>
    <div class="hr" id="how">
      <h3>Подключить второй телефон</h3>
      <ol class="how">
        <li><a href="${esc(keyUrl(name(me() === 'a' ? 'b' : 'a')))}" target="_blank" rel="noopener">Создайте отдельный ключ</a>. Права уже выбраны, в Repository access отметьте только ${esc(auth.repo.split('/')[1])}, как и для первого.</li>
        <li>Вставьте ключ сюда и скопируйте приглашение.</li>
        <li>Отправьте его в личном чате. На втором телефоне приглашение вставляют один раз, аккаунт GitHub там не нужен.</li>
      </ol>
      <form id="fKey" autocomplete="off">
        <label class="fld">Ключ для второго телефона<input id="k2" type="password" autocomplete="off" placeholder="github_pat_…"></label>
        <p class="err" id="k2E" role="alert"></p>
        <button class="btn2">${ic('copy')}Скопировать приглашение</button>
        <textarea id="k2T" class="inp" readonly hidden aria-label="Приглашение"></textarea>
      </form>
      <p class="dim">Приглашение открывает все записи, поэтому удалите сообщение, когда телефон подключится. Потерялся телефон: отзовите его ключ на GitHub.</p>
    </div>`;

  const groups = [
    ['need', 'Нужное'],
    ['want', 'Желаемое'],
    ['off', 'Не показывать'],
  ];
  const categories = `<div class="hr">
      <h3>Категории</h3>
      <div id="cEd">${cats()
        .map(
          (c) => `<div class="ce" data-c="${esc(c.id)}"><span class="tile">${ic(c.i)}</span>
        <input class="inp" id="cn-${esc(c.id)}" maxlength="30" value="${esc(c.n)}" aria-label="Название">
        <select class="inp" id="cg-${esc(c.id)}" aria-label="Группа: ${esc(c.n)}">${groups.map(([v, t]) => `<option value="${v}"${(c.off ? 'off' : c.g) === v ? ' selected' : ''}>${t}</option>`).join('')}</select></div>`,
        )
        .join('')}</div>
      <form id="fCat" autocomplete="off">
        <label class="fld">Своя категория<input id="nC" maxlength="30" placeholder="Например, Отпуск"></label>
        <div class="icons gap" role="radiogroup" aria-label="Значок">${PICK.map((k, i) => `<label class="pick"><input type="radio" name="ni" value="${k}"${i ? '' : ' checked'} aria-label="Значок ${i + 1}"><span>${ic(k)}</span></label>`).join('')}</div>
        <button class="btn2 gap">Добавить категорию</button>
      </form>
    </div>`;

  const rest = `<div class="hr">
      <h3>Скачать все записи</h3>
      <p class="dim">Таблица CSV, открывается в Excel и Google Таблицах.</p>
      <button type="button" class="btn2" data-act="csv">${ic('down')}Скачать</button>
    </div>
    ${
      S.demo
        ? ''
        : `<div class="hr">
      <h3>Иконка на экране телефона</h3>
      <p class="dim">iPhone: в Safari «Поделиться», затем «На экран „Домой“». Android: в Chrome меню с точками, затем «Добавить на главный экран».</p>
    </div>
    <div class="hr">
      <h3>Отключить этот телефон</h3>
      <p class="dim">Ключ и копия записей сотрутся с телефона. На GitHub всё останется.</p>
      <button type="button" class="btn2" data-act="leave">${ic('exit')}Отключить</button>
    </div>`
    }`;

  $('#stB').innerHTML = names + github + categories + rest;
  open('#dSet');
  if (where) $(where).scrollIntoView();
}

const saveCat = (c, change) =>
  store.put(`cats/${c.id}`, { n: c.n, g: c.g, i: c.i, off: !!c.off, o: c.o ?? 0, ...change }, `Категория: ${change.n ?? c.n}`);

$('#stB').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (e.target.id === 'fSet') {
    const a = $('#sA').value.trim();
    const b = $('#sB').value.trim();
    if (!a || !b) return (a ? $('#sB') : $('#sA')).focus();
    store.put('settings/main', { a, b, cur: $('#sC').value, at: Date.now() }, 'Настройки');
    shut();
    toast('Сохранено');
  }
  if (e.target.id === 'fCat') {
    const n = $('#nC').value.trim();
    if (!n) return $('#nC').focus();
    const i = $('#fCat [name=ni]:checked').value;
    saveCat({ id: 'c-' + uid(), g: 'want', i, o: 100 + Object.keys(S.over).length }, { n });
    openSet('#fCat');
    toast(`Добавлено: ${n}`);
  }
  if (e.target.id === 'fKey') invite();
});
$('#stB').addEventListener('change', (e) => {
  const r = e.target.closest('.ce');
  if (!r) return;
  const c = cat(r.dataset.c);
  const n = $('input', r).value.trim() || c.n;
  const g = $('select', r).value;
  $('input', r).value = n;
  saveCat(c, { n, g: g === 'off' ? c.g : g, off: g === 'off' });
});

// Приглашение для второго телефона: ссылка на сайт и код, в котором ключ и чей это телефон.
async function invite() {
  const typed = $('#k2').value.trim();
  const got = typed ? readCode(typed, auth.repo) : null;
  if (!got) {
    $('#k2E').textContent = typed ? 'Это не похоже на ключ GitHub: он начинается с github_pat_.' : 'Сначала вставьте ключ.';
    return $('#k2').focus();
  }
  $('#k2E').textContent = 'Проверяю ключ…';
  const why =
    got.token === auth.token
      ? 'Это ключ от вашего телефона. Для второго создайте отдельный, чтобы их можно было отозвать по одному.'
      : (await checkAccess(got)).error;
  if (!$('#k2E')) return;
  $('#k2E').textContent = why;
  if (why) return;
  const note = auth.open ? ' Записи хранятся открыто, прочитать их может любой.' : '';
  const message = `Наш бюджет: ${location.origin}${location.pathname}\nОткрой ссылку и вставь туда это сообщение целиком.${note}\n${makeCode({ ...got, who: me() === 'a' ? 'b' : 'a' })}`;
  try {
    await navigator.clipboard.writeText(message);
    toast('Приглашение скопировано');
  } catch {
    $('#k2T').hidden = false;
    $('#k2T').value = message;
    $('#k2T').select();
    toast('Скопируйте текст из поля');
  }
}
async function csv() {
  const cell = (s) => {
    s = String(s);
    if (/^[=+\-@\t]/.test(s)) s = "'" + s; // чтобы таблица не приняла заметку за формулу
    return /[;"\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  };
  const list = [...S.sav];
  for (const ym of S.months) for (const x of await store.all(`months/${ym}/entries`)) list.push(norm(...x));
  const rows = list
    .filter(Boolean)
    .sort((x, y) => -byNew(x, y))
    .map((e) => [
      e.d.split('-').reverse().join('.'),
      { out: 'Трата', in: 'Доход', save: 'Отложили' }[e.t],
      e.t === 'out' ? cat(e.c).n : '',
      name(e.w),
      (e.s / 100).toFixed(2).replace('.', ','),
      S.set.cur,
      e.n,
    ]);
  const text =
    '﻿' +
    [['Дата', 'Что', 'Категория', 'Чьё', 'Сумма', 'Валюта', 'Заметка'], ...rows].map((r) => r.map(cell).join(';')).join('\r\n');
  const file = new File([text], `Деньги на двоих ${today()}.csv`, { type: 'text/csv' });
  if (matchMedia('(pointer:coarse)').matches && navigator.canShare?.({ files: [file] })) {
    return navigator.share({ files: [file] }).catch(() => {});
  }
  const a = document.createElement('a');
  a.href = URL.createObjectURL(file);
  a.download = file.name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 10000);
}

/* --- действия --- */
const find = (id, m) => (m ? ent(m) : S.sav).find((e) => e.id === id);
const act = {
  net: () => openSet('#sNet'),
  agreeOpen: () => enter(invited),
  refuse() {
    invited = null;
    S.mode = 'connect';
    paint();
  },
  rekey() {
    store?.stop();
    store = null;
    S.mode = 'connect';
    paint();
    scrollTo(0, 0);
  },
  back: openBudget,
  resend() {
    store.resend();
    toast('Отправляю ещё раз');
  },
  refresh(b) {
    b.textContent = 'Проверяю…';
    store.refresh();
    setTimeout(() => $('#dSet').open && openSet('#sNet'), 2500);
  },
  iam(b) {
    auth = { ...auth, who: b.dataset.w };
    ls.set('auth', auth);
    if (S.mode === 'whose') S.mode = 'app';
    else openSet('#sNet');
    paint();
  },
  leave(b) {
    if (!b.dataset.sure) {
      b.dataset.sure = 1;
      b.textContent = store.state.pending ? 'Есть неотправленное, всё равно отключить' : 'Точно отключить';
      return;
    }
    shut();
    store.forget();
    store = null;
    auth = null;
    ls.set('auth', null);
    S.mode = 'connect';
    paint();
    scrollTo(0, 0);
  },
  add: (b) => openEntry({ t: b.dataset.t || 'out', w: b.dataset.t === 'save' ? 'ab' : '' }),
  addday: (b) => openEntry({ d: b.dataset.d }),
  addcat: (b) => openEntry({ c: b.dataset.c, w: b.dataset.w }),
  edit(b) {
    const e = find(b.dataset.e, b.dataset.m);
    if (e) openEntry(e, e);
  },
  close: () => shut(),
  gear: () => openSet(),
  invite: () => openSet('#how'),
  noinv() {
    ls.set('inv', 1);
    paint();
  },
  csv,
  plan: (b) => openPlan(b.dataset.c),
  again() {
    const e = editing;
    openEntry({ ...e, d: '', s: e.s, id: null });
  },
  del() {
    const e = editing;
    $('#dEntry').close();
    dropEntry(e);
    toast('Удалено', 'Вернуть', () => {
      saveEntry(e);
      toast('Вернул');
    });
  },
  go(b, ev) {
    ev.preventDefault();
    go(b.dataset.v);
  },
  mon(b) {
    const n = +b.dataset.n;
    if (n > 0 && S.ym > ymNow()) return;
    S.ym = addM(S.ym, n);
    S.day = '';
    paint();
  },
  now() {
    S.ym = ymNow();
    S.day = '';
    paint();
  },
  zoom(b) {
    S.who = S.who === b.dataset.w ? 'all' : b.dataset.w;
    paint();
  },
  who(b) {
    S.who = b.dataset.w;
    paint();
  },
  day(b) {
    S.day = S.day === b.dataset.d ? '' : b.dataset.d;
    paint();
  },
  clear() {
    S.q = '';
    $('#q').value = '';
    S.day = '';
    S.who = 'all';
    paint();
  },
  blk(b) {
    const [w, ...c] = b.dataset.b.split(':');
    openCat(c.join(':'), w);
  },
  cat: (b) => openCat(b.dataset.c, S.who),
  p80(b) {
    $('#pT0').value = raw(+b.dataset.v);
    planSum();
  },
  setlim(b) {
    const k = ymNow(),
      p = planOf(k),
      old = S.plans[k];
    const n = cat(b.dataset.c).n;
    store.put('plans/' + k, { total: p.total, cats: { ...p.cats, [b.dataset.c]: +b.dataset.v }, at: Date.now() }, `Лимит: ${n}`);
    toast(`Лимит поставлен: ${n}`, 'Отменить', () =>
      old ? store.put('plans/' + k, old, `Лимит снят: ${n}`) : store.del('plans/' + k, `Лимит снят: ${n}`),
    );
  },
  grp(b) {
    const c = cat(b.dataset.c);
    saveCat(c, { g: c.g === 'need' ? 'want' : 'need' });
  },
  agree() {
    const ag = $('#ag'),
      t = ag.value.trim(),
      k = S.agKey;
    const l = `Договорённость на ${MONTHS[mi(k)].toLowerCase()}`;
    if (t) store.put('notes/' + k, { text: t, at: Date.now() }, l);
    else store.del('notes/' + k, l);
    delete ag.dataset.dirty;
    toast(t ? 'Договорённость сохранена' : 'Договорённость убрана');
  },
  demo() {
    S.demo = true;
    S.mode = 'boot';
    S.ym = ymNow();
    S.who = 'all';
    S.view = 'month';
    first = true;
    $('#field').classList.add('still');
    attach(memStore(sample('Максим', 'Аня', 'RUB')));
    paint();
    scrollTo(0, 0);
  },
  undemo() {
    store.stop();
    store = null;
    S.demo = false;
    S.who = 'all';
    S.ym = ymNow();
    S.view = 'month';
    if (auth) openBudget();
    else S.mode = 'connect';
    paint();
    scrollTo(0, 0);
  },
};
document.addEventListener('click', (e) => {
  const b = e.target.closest('[data-act]');
  if (b && !b.disabled) act[b.dataset.act]?.(b, e);
});
$('#q').addEventListener('input', (e) => {
  S.q = e.target.value;
  paint();
});
$('#ag').addEventListener('input', (e) => {
  e.target.dataset.dirty = 1;
});
const VIEWS = ['month', 'records', 'learn'];
function go(v) {
  if (location.hash !== '#' + v) location.hash = v;
  else route();
}
function route() {
  const v = location.hash.slice(1);
  S.view = VIEWS.includes(v) ? v : 'month';
  S.day = '';
  paint();
  scrollTo(0, 0);
}
addEventListener('hashchange', route);

/* подсказки и размер */
const tip = $('#tip'),
  tipAt = (h, x, y) => {
    tip.innerHTML = h;
    tip.hidden = false;
    const r = tip.getBoundingClientRect();
    tip.style.left = Math.max(8, Math.min(innerWidth - r.width - 8, x + 14)) + 'px';
    tip.style.top = Math.max(8, y - r.height - 14) + 'px';
  };
$('#field').addEventListener('pointermove', (e) => {
  const n = e.target.closest('.blk');
  if (!n || e.pointerType === 'touch') {
    tip.hidden = true;
    return;
  }
  const [c, w, v, p, of] = n._t;
  tipAt(
    `<b>${txt(v)}</b><br>${esc(c)}${w ? ', ' + esc(w === 'Общее' ? 'общее' : w) : ''}<br>${p || 'меньше 1'}% ${of}`,
    e.clientX,
    e.clientY,
  );
});
$('#chart').addEventListener('pointermove', (e) => {
  const c = $('#chart'),
    h = c._p?.(c._i(e.clientX - c.getBoundingClientRect().left));
  if (h) tipAt(h, e.clientX, e.clientY);
});
for (const id of ['#field', '#chart'])
  $(id).addEventListener('pointerleave', () => {
    tip.hidden = true;
    $('.ch')?.setAttribute('visibility', 'hidden');
  });
let lw = 0;
const ro = new ResizeObserver(() => {
  const w = innerWidth;
  if (w !== lw) {
    lw = w;
    $('#field').classList.add('still');
    paint();
    setTimeout(() => $('#field').classList.remove('still'), 80);
  }
});
ro.observe(document.body);
document.fonts?.ready.then(() => paint());
document.fonts?.addEventListener?.('loadingdone', () => paint());
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) paint();
});

/* ---------- вход и запуск ---------- */

// Сайт и записи лежат в одном репозитории, поэтому его имя видно из адреса: владелец.github.io/имя/.
const guessRepo = () => {
  const owner = location.hostname.endsWith('.github.io') ? location.hostname.split('.')[0] : '';
  const repo = location.pathname.split('/')[1] || location.hostname;
  return owner ? `${owner}/${repo}` : '';
};
$('#kRepo').value = auth?.repo || guessRepo();
$('#kRepo').addEventListener('input', keyLink);
function keyLink() {
  const repo = $('#kRepo').value.trim();
  const keep = auth;
  auth = { repo: /^[\w.-]+\/[\w.-]+$/.test(repo) ? repo : '/' };
  $('#kNew').href = keyUrl('мой телефон');
  auth = keep;
  $('#kName').textContent = repo.split('/')[1] || 'этот репозиторий';
}
keyLink();

$('#connect').addEventListener('submit', async (e) => {
  e.preventDefault();
  const say = (s) => ($('#kE').textContent = s);
  const repo = $('#kRepo')
    .value.trim()
    .replace(/^https:\/\/github\.com\//, '')
    .replace(/(\.git)?\/?$/, '');
  const got = readCode($('#kKey').value, repo);
  if (!got) {
    say(
      $('#kKey').value.trim()
        ? 'Это не похоже на приглашение или ключ. Приглашение содержит код с dnd1., ключ начинается с github_pat_.'
        : 'Вставьте приглашение или ключ.',
    );
    return $('#kKey').focus();
  }
  if (!/^[\w.-]+\/[\w.-]+$/.test(got.repo)) {
    $('#kMore').open = true;
    say('Впишите репозиторий в виде владелец/имя.');
    return $('#kRepo').focus();
  }
  $('#kGo').disabled = true;
  say('Проверяю ключ…');
  const { error, open } = await checkAccess(got);
  $('#kGo').disabled = false;
  say(error);
  if (error) return;
  $('#kKey').value = '';
  const next = { who: auth?.repo === got.repo ? auth.who : '', ...got, open };
  // Того, кого пригласили, сначала предупреждаем: решать, показывать ли свои траты всем, ему самому.
  if (open && got.who) {
    invited = next;
    S.mode = 'notice';
    paint();
    scrollTo(0, 0);
  } else enter(next);
});

function enter(next) {
  auth = next;
  invited = null;
  ls.set('auth', auth);
  openBudget();
}

$('#hC').innerHTML = Object.entries(CURRENCIES)
  .map(([k, c]) => `<option value="${k}">${c[1]}, ${c[0]}</option>`)
  .join('');
$('#hello').addEventListener('submit', (e) => {
  e.preventDefault();
  const a = $('#hA').value.trim();
  const b = $('#hB').value.trim();
  $('#hE').textContent = !a ? 'Впишите ваше имя.' : !b ? 'Впишите имя девушки.' : '';
  if (!a || !b) return (a ? $('#hB') : $('#hA')).focus();
  auth.who ||= 'a';
  ls.set('auth', auth);
  store.put('settings/main', { a, b, cur: $('#hC').value, at: Date.now() }, `Начали: ${a} и ${b}`);
});

if (VIEWS.includes(location.hash.slice(1))) S.view = location.hash.slice(1);
if (auth?.repo && auth?.token) openBudget();
else S.mode = 'connect';
paint();

if ('serviceWorker' in navigator && window.isSecureContext) navigator.serviceWorker.register('sw.js').catch(() => {});
