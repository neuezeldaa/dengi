// Пример для тех, кто открыл приложение впервые: те же экраны, но записи живут только в памяти.
import { CURRENCIES, addM, daysIn, pad, today, ymNow, ymOf } from './util.js';

// Хранилище с тем же набором функций, что и githubStore, только без GitHub.
export function memStore(seed) {
  const m = new Map(Object.entries(seed)),
    L = new Set(),
    meta = { fromCache: false, hasPendingWrites: false };
  const kids = (p) =>
    [...m]
      .filter(([k]) => k.startsWith(p + '/') && !k.slice(p.length + 1).includes('/'))
      .map(([k, d]) => [k.slice(p.length + 1), d, meta]);
  const fire = (p) => {
    for (const l of L) if (l.p === p || l.p === p.slice(0, p.lastIndexOf('/'))) l.run();
  };
  const on = (p, run) => {
    const l = { p, run };
    L.add(l);
    setTimeout(run);
    return () => L.delete(l);
  };
  return {
    state: { pending: 0, offline: false, error: '', at: Date.now() },
    stop() {},
    put: async (p, d) => {
      m.set(p, JSON.parse(JSON.stringify(d)));
      fire(p);
    },
    del: async (p) => {
      m.delete(p);
      fire(p);
    },
    doc: (p, cb) => on(p, () => cb(m.get(p) || null, meta)),
    col: (p, cb) => on(p, () => cb(kids(p), meta)),
    all: async (p) => kids(p),
  };
}

// Три с лишним месяца правдоподобных трат. Цифры выдуманы, но при каждом запуске одни и те же.
export function sample(a, b, cur) {
  let z = 7;
  const rnd = () => {
      z = (z + 0x6d2b79f5) | 0;
      let t = Math.imul(z ^ (z >>> 15), 1 | z);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    },
    k = CURRENCIES[cur]?.[2] || 1,
    R = (v) => {
      const u = v * k,
        s = u >= 1e5 ? 1000 : u >= 1000 ? 10 : u >= 100 ? 5 : 1;
      return Math.max(1, Math.round(u / s) * s) * 100;
    };
  const now = ymNow(),
    td = today(),
    o = { 'settings/main': { a, b, cur } };
  let id = 0;
  const add = (t, d, w, v, c, n) => {
    if (d > td) return;
    const e = { t, s: R(v), w, d, at: new Date(d).getTime() + ++id * 1000 };
    if (c) e.c = c;
    if (n) e.n = n;
    o[t === 'save' ? `savings/x${id}` : `months/${ymOf(d)}/entries/x${id}`] = e;
  };
  const pk = (l) => l[Math.floor(rnd() * l.length)],
    bt = (x, y) => x + rnd() * (y - x);
  for (const q of [-3, -2, -1, 0]) {
    const ym = addM(now, q),
      D = daysIn(ym);
    o['months/' + ym] = { has: true };
    for (let i = 1; i <= D; i++) {
      const d = `${ym}-${pad(i)}`;
      if (i === 2) add('out', d, 'ab', 32000, 'home', 'Аренда');
      if (i === 12) add('out', d, 'ab', bt(3800, 4600), 'home', 'Коммуналка');
      if (i === 5) add('in', d, 'a', 62000, '', 'Зарплата');
      if (i === 10) add('in', d, 'b', 54000, '', 'Зарплата');
      if (i === 20) add('in', d, 'a', 28000, '', 'Аванс');
      if (i === 6) add('save', d, 'ab', q < -1 ? 8000 : 12000, '', 'На подушку');
      if (i === 4) add('out', d, 'a', 650, 'phone', 'Связь');
      if (i === 7) add('out', d, 'b', 990, 'phone', 'Связь и музыка');
      if (i % 3 === 1)
        add('out', d, 'ab', bt(1100, 3400), 'food', rnd() > 0.6 ? pk(['Продукты на неделю', 'Рынок', 'Магазин у дома']) : '');
      else if (rnd() > 0.72) add('out', d, pk(['a', 'b']), bt(250, 900), 'food', '');
      if (rnd() > 0.62) add('out', d, 'a', bt(60, 480), 'transport', rnd() > 0.7 ? 'Такси' : '');
      if (rnd() > 0.72) add('out', d, 'b', bt(60, 420), 'transport', rnd() > 0.7 ? 'Такси' : '');
      if (rnd() > (q ? 0.62 : 0.7)) add('out', d, 'a', bt(280, 900), 'cafe', pk(['Обед', 'Кофе', '']));
      if (rnd() > 0.74) add('out', d, 'b', bt(260, 760), 'cafe', pk(['Кофе с подругой', 'Кофе', '']));
      if (i % 7 === 6) add('out', d, 'ab', bt(1600, 3200), 'cafe', pk(['Ужин вдвоём', 'Доставка', 'Пицца']));
      if (i === 9) add('out', d, 'b', bt(2600, 3900), 'beauty', 'Стрижка');
      if (i === 14) add('out', d, 'ab', bt(1100, 1900), 'fun', 'Кино');
      if (i === 11) add('out', d, 'a', bt(1400, 2600), 'fun', pk(['Игра', 'Футбол']));
      if (i === 8) add('out', d, pk(['a', 'b']), bt(700, 2200), 'health', 'Аптека');
      if (i === 13) add('out', d, 'b', bt(4200, 7800), 'clothes', pk(['Свитер', 'Ботинки', 'Платье']));
      if (i === 15) add('out', d, 'a', bt(2200, 5200), 'clothes', pk(['Куртка', 'Джинсы']));
      if (i === 16) add('out', d, 'ab', bt(1200, 3400), 'things', pk(['Лампа', 'Посуда', 'Полотенца']));
      if (i === 3 || i === 22)
        add('out', d, pk(['a', 'b']), bt(1800, 4200), 'gifts', pk(['Подарок маме', 'День рождения друга']));
    }
  }
  o['plans/' + addM(now, -3)] = { total: R(120000), cats: { cafe: R(14000), food: R(26000), clothes: R(10000) } };
  o['notes/' + now] = { text: 'доставку заказываем только по пятницам' };
  return o;
}
