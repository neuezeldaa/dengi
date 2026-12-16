import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CATEGORIES, apply, clean, empty, format, fromForm, parseOps } from './apply.mjs';

const T = Date.UTC(2026, 11, 16, 12);
const out = (over = {}) => ({ t: 'out', s: 125050, w: 'a', d: '2026-12-16', at: T, c: 'food', ...over });
const op = (i, p, d, t = T) => ({ i, p, d, t });
const P = 'months/2026-12/entries/';

test('запись, правка и удаление', () => {
  const db = empty();
  apply(db, [op('1', P + 'x', out())], T);
  assert.equal(db.docs[P + 'x'].s, 125050);
  apply(db, [op('2', P + 'x', out({ s: 900 }), T + 1)], T);
  assert.equal(db.docs[P + 'x'].s, 900);
  apply(db, [op('3', P + 'x', null, T + 2)], T);
  assert.equal(db.docs[P + 'x'], undefined);
});

test('повторная отправка ничего не меняет', () => {
  const db = empty();
  const ops = [op('1', P + 'x', out())];
  assert.equal(apply(db, ops, T).length, 1);
  db.docs[P + 'x'].s = 1;
  assert.equal(apply(db, ops, T).length, 0);
  assert.equal(db.docs[P + 'x'].s, 1);
});

test('давняя правка с телефона без сети не перебивает свежую', () => {
  const db = empty();
  apply(db, [op('new', P + 'x', out({ s: 200 }), T)], T);
  apply(db, [op('old', P + 'x', out({ s: 100 }), T - 3600e3)], T);
  assert.equal(db.docs[P + 'x'].s, 200);
  // а разница часов в пару минут не мешает
  apply(db, [op('skew', P + 'x', out({ s: 300 }), T - 120e3)], T);
  assert.equal(db.docs[P + 'x'].s, 300);
});

test('правки одного телефона, пришедшие не по порядку, не путаются', () => {
  const db = empty();
  apply(db, [op('p1-b', P + 'x', out({ s: 200 }), T + 1000)], T + 2000);
  apply(db, [op('p1-a', P + 'x', out({ s: 100 }), T)], T + 2000);
  assert.equal(db.docs[P + 'x'].s, 200);
  apply(db, [op('p2-a', P + 'x', null, T)], T + 2000);
  assert.equal(db.docs[P + 'x'], undefined);
});

test('плохие данные отклоняются, хорошие рядом проходят', () => {
  const db = empty();
  apply(db, [
    op('1', P + 'a', out({ s: -5 })), op('2', P + 'b', out({ s: 1.5 })), op('3', P + 'c', out({ d: '2026-02-30' })),
    op('4', P + 'd', out({ d: '2026-11-30' })), op('5', P + 'e', out({ c: undefined })), op('6', 'secrets/x', { a: 1 }),
    op('7', '../../.github/workflows/x', { a: 1 }), op('8', P + 'ok', out()), op('9', 'savings/s', out()),
  ], T);
  assert.deepEqual(Object.keys(db.docs), [P + 'ok']);
  assert.deepEqual(db.rejected.map((r) => r[0]), ['1', '2', '3', '4', '5', '6', '7', '9']);
  assert.equal(db.applied.length, 9);
});

test('лишние поля не сохраняются, переносы строк вычищаются', () => {
  assert.deepEqual(clean(P + 'x', out({ n: 'Кофе\n::set-output', hack: 1 })), { t: 'out', s: 125050, w: 'a', d: '2026-12-16', at: T, c: 'food', n: 'Кофе ::set-output' });
  assert.deepEqual(clean('plans/2026-12', { total: 100, cats: { cafe: 5, 'a b': 1, food: 0 }, at: 1 }), { total: 100, cats: { cafe: 5 }, at: 1 });
  assert.throws(() => clean('plans/2026-13', { total: 1 }));
});

test('файл читается обратно, по строке на запись', () => {
  const db = empty();
  apply(db, [op('1', P + 'b', out()), op('2', P + 'a', out({ n: 'Чай "и" кофе' }))], T);
  const s = format(db);
  assert.deepEqual(JSON.parse(s), db);
  assert.ok(s.indexOf('entries/a') < s.indexOf('entries/b'));
  assert.equal(s.split('\n').filter((l) => l.includes('"s":')).length, 2);
  assert.deepEqual(JSON.parse(format(empty())), empty());
});

test('память о сделанном ограничена', () => {
  const db = empty();
  for (let i = 0; i < 700; i++) apply(db, [op('i' + i, P + 'x' + (i % 9), out())], T);
  assert.equal(db.applied.length, 300);
  assert.equal(db.applied.at(-1)[0], 'i699');
});

test('форма «Записать трату»', () => {
  const db = empty();
  db.docs['cats/c-1'] = { n: 'Отпуск', g: 'want', i: 'plane', off: false, o: 100 };
  const ctx = { id: 'gh1', today: '2026-12-16', now: T };
  apply(db, fromForm({ sum: '1 250,50', category: CATEGORIES.cafe, who: 'Справа', date: '', note: 'Ужин' }, db, ctx), T);
  assert.deepEqual(db.docs[P + 'gh1'], { t: 'out', s: 125050, w: 'b', d: '2026-12-16', at: T, c: 'cafe', n: 'Ужин' });
  assert.deepEqual(db.docs['months/2026-12'], { has: true });
  assert.equal(fromForm({ sum: '5', category: 'Отпуск', who: 'Общая', date: '2027-01-02' }, db, ctx)[1].d.c, 'c-1');
  assert.throws(() => fromForm({ sum: 'много', category: 'Другое', who: 'Общая' }, db, ctx));
  assert.throws(() => fromForm({ sum: '5', category: 'Другое', who: 'Общая', date: '31.12.2026' }, db, ctx));
});

test('разбор пачки', () => {
  assert.deepEqual(parseOps('[]'), []);
  assert.throws(() => parseOps('{"a":1}'));
  assert.throws(() => parseOps('[{"p":"x"}]'));
});
