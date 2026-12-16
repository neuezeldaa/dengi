// Хранилище поверх GitHub.
//
// Читаем файл data/db.json из репозитория через API. Сами туда не пишем: отдаём пачку изменений
// workflow record.yml, он проверяет её и сохраняет коммитом. Пока этого не случилось,
// изменения лежат на телефоне и видны как «отправляется», поэтому записывать можно и без сети.

const API = 'https://api.github.com';
const WORKFLOW = 'record.yml';
const FILE = 'data/db.json';

const BATCH = 30000; // символов в одном запуске (GitHub принимает до 65 535)
const PAUSE = 1200; // ждём столько после правки, чтобы собрать соседние в одну пачку
const FAST = 4000; // как часто проверять, пока запись в пути
const SLOW = 20000; // как часто проверять в покое
const STUCK = 4 * 60 * 1000; // дольше этого запись не идёт, значит что-то случилось

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);

function request(auth, path, { headers, ...init } = {}) {
  return fetch(API + path, {
    cache: 'no-store',
    ...init,
    headers: { Accept: 'application/vnd.github+json', Authorization: `Bearer ${auth.token}`, ...headers },
  });
}

const readFile = (auth, etag) =>
  request(auth, `/repos/${auth.repo}/contents/${FILE}`, {
    headers: { Accept: 'application/vnd.github.raw+json', ...(etag && { 'If-None-Match': etag }) },
  });

const startWorkflow = (auth, ops, title) =>
  request(auth, `/repos/${auth.repo}/actions/workflows/${WORKFLOW}/dispatches`, {
    method: 'POST',
    body: JSON.stringify({ ref: 'main', inputs: { ops: JSON.stringify(ops), title: title.slice(0, 100) } }),
  });

/* ---------- ключи ---------- */

// Код для второго телефона: репозиторий, ключ и чей это телефон одной строкой.
export function makeCode({ repo, token, who }) {
  const bytes = new TextEncoder().encode(JSON.stringify([repo, token, who]));
  return (
    'dnd1.' +
    btoa(String.fromCharCode(...bytes))
      .replace(/\+/g, '-')
      .replace(/\//g, '_')
      .replace(/=+$/, '')
  );
}

// Понимает и код, и сам ключ GitHub, даже если их вставили вместе с текстом сообщения.
export function readCode(text, repo) {
  const code = text.match(/dnd1\.([\w-]+)/);
  if (!code) {
    const token = text.match(/(?:github_pat_|ghp_)\w{20,}/);
    return token ? { repo, token: token[0] } : null;
  }
  try {
    const raw = atob(code[1].replace(/-/g, '+').replace(/_/g, '/'));
    const [r, token, who] = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, (c) => c.charCodeAt())));
    return /^[\w.-]+\/[\w.-]+$/.test(r) && token ? { repo: r, token: String(token), who: who === 'b' ? 'b' : 'a' } : null;
  } catch {
    return null;
  }
}

// Проверяет ключ целиком: видит ли он репозиторий, читает ли записи и может ли запустить запись.
// Возвращает { error, open }: объяснение для человека (пустое, если всё в порядке) и открыт ли репозиторий для всех.
export async function checkAccess(auth) {
  const seen = {};
  const error = await findProblem(auth, seen);
  return { error, open: !!seen.open };
}

// Открыт ли репозиторий сейчас. null, если узнать не вышло.
export const isOpen = (auth) =>
  request(auth, `/repos/${auth.repo}`)
    .then((r) => (r.ok ? r.json() : null))
    .then((r) => r && r.private === false)
    .catch(() => null);

async function findProblem(auth, seen) {
  const name = auth.repo.split('/')[1];
  try {
    const repo = await request(auth, `/repos/${auth.repo}`);
    if (repo.status === 401) return 'GitHub не принял ключ: он скопирован не целиком, истёк или отозван.';
    if (repo.status === 404) return `Ключ не видит репозиторий ${auth.repo}. Проверьте имя и то, что в ключе отмечен именно он.`;
    if (!repo.ok) return `GitHub ответил ошибкой ${repo.status}. Попробуйте через пару минут.`;
    seen.open = (await repo.json()).private === false;

    const file = await readFile(auth);
    if (file.status === 404) return `В репозитории ${name} нет файла ${FILE}, или у ключа нет права Contents: Read-only.`;
    if (!file.ok) return 'У ключа нет права Contents: Read-only. Добавьте его на странице ключа.';

    const run = await startWorkflow(auth, [], 'Проверка связи');
    // Открытый репозиторий читается с любым ключом, поэтому забытая галочка видна только здесь.
    if (run.status === 403)
      return `Читать записи с этим ключом можно, а сохранять нельзя. На странице ключа отметьте в Repository access репозиторий ${name}, а в Permissions поставьте Actions: Read and write.`;
    if (run.status === 404) return `В репозитории ${name} нет ${WORKFLOW}, или у ключа нет права Actions: Read and write.`;
    if (!run.ok)
      return `GitHub Actions не запустился, ошибка ${run.status}. Проверьте, что Actions включены в настройках репозитория.`;
    return '';
  } catch {
    return 'Нет связи с GitHub. Проверьте интернет и попробуйте ещё раз.';
  }
}

/* ---------- хранилище ---------- */

export function githubStore(auth, onState) {
  const disk = (k) => `dnd.gh.${auth.repo}.${k}`;
  const load = (k, empty) => {
    try {
      return JSON.parse(localStorage.getItem(disk(k))) ?? empty;
    } catch {
      return empty;
    }
  };
  const save = (k, v) => {
    try {
      localStorage.setItem(disk(k), JSON.stringify(v));
    } catch {
      /* места нет: останется в памяти до закрытия */
    }
  };

  let base = load('base', { etag: '', docs: {}, applied: [], at: 0 }); // последнее, что отдал GitHub
  let queue = load('queue', []); // что ещё не сохранено: { i, p, d, t, l, sent }
  let docs = null; // base с наложенной очередью
  let pushing = false;
  let pulling = false;
  let stopped = false;
  let timers = {};
  const listeners = new Set();
  const phone = load('phone', '') || uid().slice(-5); // метка телефона, чтобы его правки не путались местами
  save('phone', phone);
  const state = { pending: 0, offline: !navigator.onLine, error: '', at: base.at };

  const changed = () => {
    state.pending = queue.length;
    state.at = base.at;
    if (!stopped) onState(state);
  };

  // Вкладок может быть две: не затираем то, что добавила соседняя, и не возвращаем уже сохранённое.
  function saveQueue() {
    const done = new Set(base.applied.map(([i]) => i));
    const all = new Map([...load('queue', []), ...queue].map((o) => [o.i, o]));
    queue = [...all.values()].filter((o) => !done.has(o.i) && !o.dropped).sort((x, y) => x.t - y.t);
    save('queue', queue);
    docs = null;
  }

  function all() {
    if (docs) return docs;
    docs = new Map(Object.entries(base.docs).map(([p, d]) => [p, { d, w: false }]));
    for (const o of queue) o.d === null ? docs.delete(o.p) : docs.set(o.p, { d: o.d, w: true });
    return docs;
  }
  const meta = (w) => ({ fromCache: !base.at, hasPendingWrites: w });
  function children(p) {
    const at = p.length + 1;
    const list = [];
    for (const [k, { d, w }] of all()) if (k.startsWith(p + '/') && !k.includes('/', at)) list.push([k.slice(at), d, meta(w)]);
    return list;
  }
  const fire = (p) => {
    for (const l of listeners) if (!p || l.p === p || l.p === p.slice(0, p.lastIndexOf('/'))) l.run();
  };

  const later = (name, ms, fn) => {
    clearTimeout(timers[name]);
    if (!stopped) timers[name] = setTimeout(fn, ms);
  };

  function change(p, d, label = '') {
    // Правку, которая ещё не ушла, заменяем новой; если документа на GitHub не было, а его удалили, слать нечего.
    const waiting = queue.filter((o) => o.p === p && !o.sent);
    for (const o of waiting) o.dropped = true;
    const onServer = p in base.docs || queue.some((o) => o.p === p && o.sent);
    if (!onServer) label = label.replace(/^Правка: /, ''); // для GitHub это новая запись
    if (d !== null || onServer) queue.push({ i: `${phone}-${uid()}`, p, d, t: Date.now(), l: label });
    saveDropped(waiting);
    fire(p);
    changed();
    later('push', PAUSE, push);
    return Promise.resolve();
  }
  function saveDropped(gone) {
    if (gone.length) {
      const ids = new Set(gone.map((o) => o.i));
      save(
        'queue',
        load('queue', []).filter((o) => !ids.has(o.i)),
      );
      queue = queue.filter((o) => !ids.has(o.i));
    }
    saveQueue();
  }

  /* отправка */
  const alone = (fn) => (navigator.locks ? navigator.locks.request('dnd-push', fn) : fn());
  async function push() {
    if (pushing || stopped) return;
    pushing = true;
    try {
      await alone(async () => {
        saveQueue(); // соседняя вкладка могла уже отправить часть
        const batch = [];
        let size = 0;
        for (const o of queue.filter((o) => !o.sent)) {
          size += JSON.stringify(o).length;
          if (batch.length && size > BATCH) break;
          batch.push(o);
        }
        if (!batch.length) return;
        const title = `Изменений: ${batch.length}`;
        // Помечаем до ответа: если запись тут же удалят, удаление не должно потеряться.
        for (const o of batch) o.sent = Date.now();
        const res = await startWorkflow(
          auth,
          batch.map(({ i, p, d, t }) => ({ i, p, d, t })),
          title,
        ).catch((e) => {
          for (const o of batch) o.sent = 0;
          throw e;
        });
        state.offline = false;
        if (res.ok) {
          saveQueue();
          state.error = '';
          if (queue.some((o) => !o.sent)) later('push', PAUSE, push);
          later('pull', 7000, pull); // раньше Actions всё равно не успеет
        } else {
          for (const o of batch) o.sent = 0;
          problem(res);
        }
      });
    } catch {
      state.offline = true;
      later('push', 15000, push);
    } finally {
      pushing = false;
      changed();
    }
  }

  function problem(res) {
    if (res.status === 401) state.error = 'key';
    else if (res.status === 429 || res.headers.get('x-ratelimit-remaining') === '0') later('push', 60000, push);
    else if (res.status === 403 || res.status === 404) state.error = 'rights';
    else {
      state.error = res.status >= 500 ? '' : 'workflow';
      later('push', 30000, push);
    }
  }

  /* получение */
  async function pull() {
    if (pulling || stopped) return;
    pulling = true;
    try {
      const res = await readFile(auth, base.etag);
      state.offline = false;
      if (res.status === 200) {
        const db = await res.json();
        const refused = new Map(db.rejected ?? []);
        const lost = queue.filter((o) => refused.has(o.i) && o.l);
        base = { etag: res.headers.get('etag') || '', docs: db.docs ?? {}, applied: db.applied ?? [], at: Date.now() };
        save('base', base);
        saveQueue();
        fire();
        if (lost.length) onState(state, `GitHub не принял запись «${lost[0].l}»: ${refused.get(lost[0].i)}.`);
      } else if (res.status === 304) base.at = Date.now();
      else if (res.status === 401) state.error = 'key';
      else if (res.status === 404 || res.status === 403)
        state.error = res.headers.get('x-ratelimit-remaining') === '0' ? '' : 'rights';
      if (res.ok || res.status === 304) {
        if (state.error === 'key') state.error = '';
        await overdue();
      }
    } catch {
      state.offline = true;
    } finally {
      pulling = false;
      changed();
      if (!document.hidden) later('pull', queue.some((o) => o.sent) ? FAST : SLOW, pull);
    }
  }

  // Запись ушла, но так и не появилась: смотрим, что с запуском.
  async function overdue() {
    const old = queue.filter((o) => o.sent && Date.now() - o.sent > STUCK);
    if (!old.length || state.error === 'failed') return;
    const res = await request(auth, `/repos/${auth.repo}/actions/workflows/${WORKFLOW}/runs?per_page=20`);
    if (!res.ok) return;
    const runs = (await res.json()).workflow_runs ?? [];
    if (runs.some((r) => r.status !== 'completed')) return; // очередь ещё движется
    const since = Math.min(...old.map((o) => o.sent)) - 60000;
    if (runs.some((r) => Date.parse(r.created_at) >= since && r.conclusion !== 'success')) state.error = 'failed';
    else resend();
  }
  function resend() {
    for (const o of queue) if (o.sent && Date.now() - o.sent > 30000) o.sent = 0;
    state.error = '';
    saveQueue();
    later('push', 0, push);
    changed();
  }

  const wake = () => {
    if (document.hidden) return;
    later('pull', 0, pull);
    if (queue.some((o) => !o.sent)) later('push', 300, push);
  };
  const offline = () => {
    state.offline = true;
    changed();
  };
  const neighbour = (e) => {
    if (e.key !== disk('queue') && e.key !== disk('base')) return;
    if (e.key === disk('base')) base = load('base', base);
    const ids = new Set(load('queue', []).map((o) => o.i));
    queue = [...load('queue', []), ...queue.filter((o) => !ids.has(o.i) && !o.sent)];
    docs = null;
    fire();
    changed();
  };
  addEventListener('online', wake);
  addEventListener('offline', offline);
  addEventListener('storage', neighbour);
  document.addEventListener('visibilitychange', wake);
  wake();

  const listen = (p, run) => {
    const l = { p, run };
    listeners.add(l);
    if (base.at) setTimeout(() => listeners.has(l) && run());
    return () => listeners.delete(l);
  };
  return {
    state,
    put: change,
    del: (p, label) => change(p, null, label),
    doc: (p, cb) => listen(p, () => cb(all().get(p)?.d ?? null, meta(!!all().get(p)?.w))),
    col: (p, cb) => listen(p, () => cb(children(p), meta(false))),
    all: async (p) => children(p),
    refresh: wake,
    resend,
    stop() {
      stopped = true;
      Object.values(timers).forEach(clearTimeout);
      removeEventListener('online', wake);
      removeEventListener('offline', offline);
      removeEventListener('storage', neighbour);
      document.removeEventListener('visibilitychange', wake);
    },
    forget() {
      this.stop();
      for (const k of ['base', 'queue', 'phone']) localStorage.removeItem(disk(k));
    },
  };
}
