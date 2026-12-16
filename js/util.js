// Справочники и мелкие помощники: валюты, категории, даты, числа.

export const $ = (s, r = document) => r.querySelector(s);
export const $$ = (s, r = document) => [...r.querySelectorAll(s)];
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt() + ';');

// код: [знак, название, множитель для выдуманных цифр в примере]
export const CURRENCIES = {
  RUB: ['₽', 'Рубль', 1],
  KZT: ['₸', 'Тенге', 5.5],
  UAH: ['₴', 'Гривна', 0.5],
  BYN: ['Br', 'Белорусский рубль', 0.036],
  UZS: ['сум', 'Узбекский сум', 140],
  KGS: ['сом', 'Киргизский сом', 1],
  GEL: ['₾', 'Лари', 0.03],
  AMD: ['֏', 'Драм', 4.5],
  AZN: ['₼', 'Манат', 0.02],
  MDL: ['лей', 'Молдавский лей', 0.2],
  ILS: ['₪', 'Шекель', 0.04],
  TRY: ['₺', 'Лира', 0.5],
  EUR: ['€', 'Евро', 0.011],
  USD: ['$', 'Доллар', 0.012],
  PLN: ['zł', 'Злотый', 0.045],
  CZK: ['Kč', 'Крона', 0.27],
  RSD: ['дин.', 'Динар', 1.2],
  GBP: ['£', 'Фунт', 0.009],
  AED: ['AED', 'Дирхам', 0.045],
};

// [id, название, нужное или желаемое, значок]. Те же id знает scripts/apply.mjs в репозитории с записями.
export const CATEGORIES = [
  ['food', 'Продукты', 'need', 'basket'],
  ['cafe', 'Кафе и доставка', 'want', 'coffee'],
  ['home', 'Жильё и коммуналка', 'need', 'house'],
  ['transport', 'Транспорт', 'need', 'bus'],
  ['health', 'Здоровье', 'need', 'heart'],
  ['phone', 'Связь и подписки', 'need', 'phone'],
  ['clothes', 'Одежда и обувь', 'want', 'shirt'],
  ['beauty', 'Красота', 'want', 'scissors'],
  ['fun', 'Развлечения', 'want', 'ticket'],
  ['gifts', 'Подарки', 'want', 'gift'],
  ['things', 'Вещи для дома', 'want', 'lamp'],
  ['debt', 'Кредиты и долги', 'need', 'bank'],
  ['other', 'Другое', 'want', 'dots'],
];

export const MONTHS = [
  'Январь',
  'Февраль',
  'Март',
  'Апрель',
  'Май',
  'Июнь',
  'Июль',
  'Август',
  'Сентябрь',
  'Октябрь',
  'Ноябрь',
  'Декабрь',
];
export const MONTHS_OF = [
  'января',
  'февраля',
  'марта',
  'апреля',
  'мая',
  'июня',
  'июля',
  'августа',
  'сентября',
  'октября',
  'ноября',
  'декабря',
];
export const MONTHS_IN = [
  'январе',
  'феврале',
  'марте',
  'апреле',
  'мае',
  'июне',
  'июле',
  'августе',
  'сентябре',
  'октябре',
  'ноябре',
  'декабре',
];

/* Деньги храним целыми копейками, чтобы суммы не расходились. */
export const whole = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: 0 });
export const exact = new Intl.NumberFormat('ru-RU', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
export const num = (v, full) => {
  const a = Math.abs(v);
  const t = full && a % 100 ? exact.format(a / 100) : whole.format(a / 100);
  return (v < 0 && Math.round(a / 100) ? '−' : '') + t;
};
export const parseSum = (s) => {
  s = String(s)
    .replace(/[\s  ]/g, '')
    .replace(',', '.');
  if (!/^\d*\.?\d*$/.test(s) || !/\d/.test(s)) return NaN;
  const v = Math.round(parseFloat(s) * 100);
  return v <= 1e13 ? v : NaN;
};
// Округляет вниз до удобного числа: 1 699 → 1 690, 43 870 → 43 800.
export const nice = (v) => {
  const u = v / 100;
  const k = u >= 1e5 ? 1000 : u >= 1e4 ? 100 : u >= 1000 ? 10 : 1;
  return Math.floor(u / k) * k * 100;
};
export const plural = (n, one, few, many) => {
  const x = n % 10;
  const y = n % 100;
  return x === 1 && y !== 11 ? one : x > 1 && x < 5 && (y < 10 || y > 20) ? few : many;
};

/* Даты живут строками ГГГГ-ММ-ДД по часам телефона, месяцы строками ГГГГ-ММ. */
export const pad = (n) => String(n).padStart(2, '0');
export const iso = (d) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const today = () => iso(new Date());
export const shift = (d, n) => {
  const [y, m, k] = d.split('-').map(Number);
  return iso(new Date(y, m - 1, k + n));
};
export const ymOf = (d) => d.slice(0, 7);
export const ymNow = () => ymOf(today());
export const addM = (ym, n) => ymOf(iso(new Date(+ym.slice(0, 4), +ym.slice(5) - 1 + n, 1)));
export const daysIn = (ym) => new Date(+ym.slice(0, 4), +ym.slice(5), 0).getDate();
export const mi = (ym) => +ym.slice(5) - 1;
const thisYear = (s) => s.slice(0, 4) === today().slice(0, 4);
export const dTxt = (d) => `${+d.slice(8)} ${MONTHS_OF[+d.slice(5, 7) - 1]}`;
export const dFull = (d) => dTxt(d) + (thisYear(d) ? '' : ' ' + d.slice(0, 4));
export const mTxt = (ym) => MONTHS[mi(ym)] + (thisYear(ym) ? '' : ' ' + ym.slice(0, 4));

// Настройки этого устройства. Если браузер не даёт их хранить, приложение работает и без них.
export const ls = {
  get(k) {
    try {
      return JSON.parse(localStorage.getItem('dnd.' + k));
    } catch {
      return null;
    }
  },
  set(k, v) {
    try {
      v === null ? localStorage.removeItem('dnd.' + k) : localStorage.setItem('dnd.' + k, JSON.stringify(v));
    } catch {
      /* не сохранилось, не страшно */
    }
  },
};
