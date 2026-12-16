// Принимает изменения из приложения (или из формы «Записать трату»), проверяет их
// и сохраняет в data/db.json одним коммитом. Запускается из GitHub Actions.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { pathToFileURL } from 'node:url';

const FILE = 'data/db.json';
const KEEP = 300; // сколько последних изменений помнить, чтобы не применить одно дважды
const LATE = 10 * 60 * 1000; // изменение, пролежавшее на телефоне дольше, не перебивает более свежее
const phone = (id) => id.split('-')[0]; // номер изменения начинается с метки телефона

export const CATEGORIES = {
  food: 'Продукты',
  cafe: 'Кафе и доставка',
  home: 'Жильё и коммуналка',
  transport: 'Транспорт',
  health: 'Здоровье',
  phone: 'Связь и подписки',
  clothes: 'Одежда и обувь',
  beauty: 'Красота',
  fun: 'Развлечения',
  gifts: 'Подарки',
  things: 'Вещи для дома',
  debt: 'Кредиты и долги',
  other: 'Другое',
};

/* ---------- проверка данных ---------- */

const ID = '[A-Za-z0-9-]{1,60}';
const MONTH = '\\d{4}-(?:0[1-9]|1[0-2])';
const fail = (why) => {
  throw new Error(why);
};
const text = (v, max) => String(v ?? '').replace(/[\u0000-\u001f\u007f]+/g, ' ').trim().slice(0, max);
const int = (v, what) => (Number.isSafeInteger(v) && v >= 0 ? v : fail(`${what}: нужно целое число`));
const one = (v, list, what) => (list.includes(v) ? v : fail(`${what}: непонятное значение`));
const like = (v, re) => typeof v === 'string' && re.test(v);
const isId = (v) => like(v, new RegExp(`^${ID}$`));
const realDate = (d) => {
  if (!like(d, /^\d{4}-\d\d-\d\d$/)) return false;
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(+t) && t.toISOString().slice(0, 10) === d;
};

function entry(d, types) {
  const e = { t: one(d.t, types, 'вид записи'), s: int(d.s, 'сумма'), w: one(d.w, ['a', 'b', 'ab'], 'чья запись') };
  if (!e.s || e.s > 1e13) fail('сумма: должна быть больше нуля');
  e.d = realDate(d.d) ? d.d : fail('дата: нужна в виде ГГГГ-ММ-ДД');
  e.at = int(d.at ?? 0, 'время');
  if (e.t === 'out') e.c = isId(d.c) ? d.c : fail('категория: не указана');
  const n = text(d.n, 200);
  if (n) e.n = n;
  return e;
}

// Какие документы бывают и что в них допустимо. Всё остальное отклоняется.
const SHAPES = [
  ['settings/main', (d) => ({
    a: text(d.a, 20) || fail('имя: пустое'),
    b: text(d.b, 20) || fail('имя: пустое'),
    cur: like(d.cur, /^[A-Z]{3}$/) ? d.cur : fail('валюта: непонятный код'),
    at: int(d.at ?? 0, 'время'),
  })],
  [`cats/${ID}`, (d) => ({
    n: text(d.n, 40) || fail('категория: без названия'),
    g: one(d.g, ['need', 'want'], 'группа'),
    i: like(d.i, /^[a-z]{1,16}$/) ? d.i : 'dots',
    off: d.off === true,
    o: int(d.o ?? 0, 'порядок'),
  })],
  [`plans/${MONTH}`, (d) => ({
    total: int(d.total ?? 0, 'бюджет'),
    cats: Object.fromEntries(Object.entries(d.cats ?? {})
      .filter(([k]) => isId(k)).map(([k, v]) => [k, int(v, 'лимит')]).filter(([, v]) => v)),
    at: int(d.at ?? 0, 'время'),
  })],
  [`notes/${MONTH}`, (d) => ({ text: text(d.text, 400) || fail('договорённость: пустая'), at: int(d.at ?? 0, 'время') })],
  [`months/${MONTH}`, () => ({ has: true })],
  [`months/${MONTH}/entries/${ID}`, (d, path) => {
    const e = entry(d, ['out', 'in']);
    return path.startsWith(`months/${e.d.slice(0, 7)}/`) ? e : fail('дата: не из этого месяца');
  }],
  [`savings/${ID}`, (d) => entry(d, ['save'])],
].map(([p, f]) => [new RegExp(`^${p}$`), f]);

export function clean(path, data) {
  const shape = SHAPES.find(([re]) => re.test(path)) ?? fail('такого раздела нет');
  if (data === null) return null;
  if (typeof data !== 'object' || Array.isArray(data)) fail('данные: не объект');
  return shape[1](data, path);
}

/* ---------- применение ---------- */

export const empty = () => ({ v: 1, docs: {}, applied: [], rejected: [] });

export function parseOps(raw) {
  const list = JSON.parse(raw);
  if (!Array.isArray(list)) fail('ожидался список изменений');
  return list.map((o) => ({
    i: text(o.i, 60) || fail('изменение без номера'),
    p: String(o.p ?? ''),
    d: o.d ?? null,
    t: Number(o.t) || 0,
  }));
}

// Возвращает, что из пачки сделано. Повторная отправка той же пачки ничего не меняет.
export function apply(db, ops, now = Date.now()) {
  const done = [];
  for (const op of ops) {
    if (db.applied.some(([i]) => i === op.i)) continue;
    try {
      const data = clean(op.p, op.d);
      // Часы двух телефонов могут расходиться, поэтому чужое изменение считаем более свежим с запасом, своё сравниваем точно.
      const newer = db.applied.some(([i, p, t]) => p === op.p && t > op.t && (phone(i) === phone(op.i) || now - op.t > LATE));
      if (!newer) {
        if (data === null) delete db.docs[op.p];
        else db.docs[op.p] = data;
      }
    } catch (e) {
      db.rejected.push([op.i, e.message]);
      op.bad = e.message;
    }
    db.applied.push([op.i, op.p, op.t]);
    done.push(op);
  }
  db.applied = db.applied.slice(-KEEP);
  db.rejected = db.rejected.slice(-20);
  return done;
}

// Одна запись на строку: так в истории коммитов видно, что именно добавилось.
export function format(db) {
  const rows = (list) => (list.length ? `[\n${list.map((x) => '    ' + JSON.stringify(x)).join(',\n')}\n  ]` : '[]');
  const docs = Object.keys(db.docs).sort().map((k) => `    ${JSON.stringify(k)}: ${JSON.stringify(db.docs[k])}`);
  return `{\n  "v": 1,\n  "docs": {${docs.length ? `\n${docs.join(',\n')}\n  ` : ''}},\n  "applied": ${rows(db.applied)},\n  "rejected": ${rows(db.rejected)}\n}\n`;
}

/* ---------- форма «Записать трату» ---------- */

export function fromForm(inputs, db, { id, today, now }) {
  const sum = Math.round(parseFloat(String(inputs.sum).replace(/\s/g, '').replace(',', '.')) * 100);
  if (!(sum > 0)) fail(`Не понял сумму: ${inputs.sum}`);
  const w = { Слева: 'a', Справа: 'b' }[inputs.who] ?? 'ab';
  const own = Object.entries(db.docs).find(([k, d]) => k.startsWith('cats/') && d.n === inputs.category);
  const c = own ? own[0].slice(5) : Object.keys(CATEGORIES).find((k) => CATEGORIES[k] === inputs.category) ?? 'other';
  const d = text(inputs.date, 10) || today;
  if (!realDate(d)) fail(`Не понял дату: ${d}. Нужна в виде 2026-12-31.`);
  const month = d.slice(0, 7);
  const data = { t: 'out', s: sum, w, d, at: now, c };
  if (text(inputs.note, 200)) data.n = text(inputs.note, 200);
  return [
    { i: `${id}-m`, p: `months/${month}`, d: { has: true }, t: now },
    { i: id, p: `months/${month}/entries/${id}`, d: data, t: now },
  ];
}

/* ---------- запуск ---------- */

const git = (...args) => execFileSync('git', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const read = () => (fs.existsSync(FILE) ? { ...empty(), ...JSON.parse(fs.readFileSync(FILE, 'utf8')) } : empty());
const report = (s) => {
  console.log(s);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, s + '\n');
};

async function main() {
  // Данные берём из файла события, а не подставляем в команду: так текст заметки нельзя выполнить как код.
  const { inputs = {} } = JSON.parse(fs.readFileSync(process.env.GITHUB_EVENT_PATH, 'utf8'));
  const branch = process.env.GITHUB_REF_NAME || 'main';
  const now = Date.now();
  const today = new Date().toLocaleDateString('sv-SE', { timeZone: process.env.TZ || 'Europe/Moscow' });
  const build = inputs.ops === undefined
    ? (db) => fromForm(inputs, db, { id: `gh${process.env.GITHUB_RUN_ID}`, today, now })
    : () => parseOps(inputs.ops);

  for (let attempt = 1; attempt <= 12; attempt++) {
    git('fetch', '--quiet', 'origin', branch);
    git('reset', '--hard', '--quiet', 'FETCH_HEAD');
    const db = read();
    const done = apply(db, build(db));
    if (!done.length) return report('Связь есть, новых записей нет.');

    // Репозиторий может быть открытым, поэтому в названиях коммитов и в журнале подробностей нет.
    const bad = done.filter((o) => o.bad);
    const title = `Записи: изменений ${done.length}${bad.length ? `, отклонено ${bad.length}` : ''}`;
    fs.mkdirSync('data', { recursive: true });
    fs.writeFileSync(FILE, format(db));
    git('add', FILE);
    git('commit', '--quiet', '-m', title);
    try {
      git('push', '--quiet', 'origin', `HEAD:${branch}`);
      for (const o of bad) console.log(`::warning::Отклонено изменение ${o.i}: ${o.bad}`);
      return report(title);
    } catch (e) {
      // Кто-то успел записать раньше: берём свежую версию и накладываем свои изменения заново.
      console.log(`Попытка ${attempt}: ветка ушла вперёд, повторяю.`);
      if (attempt === 12) throw e;
      await sleep(400 * attempt + Math.random() * 600);
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((e) => {
    console.log(`::error::${String(e.message).split('\n')[0]}`);
    process.exit(1);
  });
}
