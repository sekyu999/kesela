// KESELA-Money 今月のお金のウィジェット（iPhone の Scriptable アプリ用）
//
// 使い方は docs/DESIGN.md。v1.15 で買い物リストから「今月のお金と目標」に差し替えた。
// ・Dexie Cloud（同期のデータ）から今月の収入・支出・貯金・使えるお金と、目標（予定）を読む。書き換えはしない
// ・接続用の鍵（clientId / clientSecret）は iPhone のキーチェーンに保存する（このファイルには書かない）
// ・ウィジェットを押すと KESELA の家計画面を開く
// ・つながらない時は、最後に読めた内容を表示する
// ・固定費は「アプリを開いた時」に記録へ入るため、まだ入っていない月は「アプリを開いて更新」と出す

const DB_URL = 'https://zy157txa6.dexie.cloud';
const APP_URL = 'https://sekyu999.github.io/kesela/#/budget';
const KEY_NAME = 'kesela.dexieCloud'; // キーチェーンの名前（鍵）
const TOKEN_NAME = 'kesela.dexieCloud.token'; // キーチェーンの名前（1時間使える通行証）
const CACHE_FILE = 'kesela-widget-cache.json';
const REFRESH_MIN = 15; // 何分ごとに読み直してほしいか（実際の間隔は iOS が決める）

const ACCENT = Color.dynamic(new Color('#2f7d4f'), new Color('#7cc79a'));
const TEXT = Color.dynamic(new Color('#1b1c1a'), new Color('#f2f1ec'));
const SUB = Color.dynamic(new Color('#6b6a64'), new Color('#a9a8a1'));
const BG = Color.dynamic(new Color('#f6f5f1'), new Color('#1b1c1a'));

// ---------- 鍵と通行証 ----------

async function askKey() {
  const a = new Alert();
  a.title = 'KESELA の接続設定';
  a.message = 'Mac で表示した clientId と clientSecret を貼り付けてください（iPhone の中にだけ保存します）';
  a.addTextField('clientId');
  a.addSecureTextField('clientSecret');
  a.addAction('保存');
  a.addCancelAction('キャンセル');
  if ((await a.presentAlert()) === -1) return null;
  const key = { clientId: a.textFieldValue(0).trim(), clientSecret: a.textFieldValue(1).trim() };
  if (!key.clientId || !key.clientSecret) return null;
  Keychain.set(KEY_NAME, JSON.stringify(key));
  if (Keychain.contains(TOKEN_NAME)) Keychain.remove(TOKEN_NAME);
  return key;
}

function savedKey() {
  return Keychain.contains(KEY_NAME) ? JSON.parse(Keychain.get(KEY_NAME)) : null;
}

async function request(path, { method = 'GET', headers = {}, body } = {}) {
  const r = new Request(DB_URL + path);
  r.method = method;
  r.headers = headers;
  if (body !== undefined) r.body = JSON.stringify(body);
  r.timeoutInterval = 15;
  const text = await r.loadString();
  const status = r.response?.statusCode ?? 0;
  if (status < 200 || status >= 300) throw new Error(`${method} ${path} → ${status} ${text.slice(0, 200)}`);
  return text ? JSON.parse(text) : null;
}

async function token(key) {
  if (Keychain.contains(TOKEN_NAME)) {
    const t = JSON.parse(Keychain.get(TOKEN_NAME));
    if (t.expires > Date.now() + 60 * 1000) return t.accessToken;
  }
  const res = await request('/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: {
      grant_type: 'client_credentials',
      client_id: key.clientId,
      client_secret: key.clientSecret,
      scopes: ['ACCESS_DB', 'GLOBAL_READ'], // 読むだけ
    },
  });
  const expires = res.accessTokenExpiration ? new Date(res.accessTokenExpiration).getTime() : Date.now() + 50 * 60 * 1000;
  Keychain.set(TOKEN_NAME, JSON.stringify({ accessToken: res.accessToken, expires }));
  return res.accessToken;
}

/** /all/<テーブル> の結果を配列にする（配列そのもの・{ data: [...] } のどちらでも） */
function rows(res) {
  if (Array.isArray(res)) return res;
  if (res && Array.isArray(res.data)) return res.data;
  if (res && Array.isArray(res.result)) return res.result;
  return [];
}

// ---------- 今月のお金を作る ----------

const yen = (n) => `${Math.round(n).toLocaleString('ja-JP')}円`;
const thisMonth = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const addMonths = (ym, n) => {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
};
const sum = (list) => list.reduce((s, x) => s + (Number(x.amount) || 0), 0);
const monthsBetween = (from, to) => {
  const [y1, m1] = from.split('-').map(Number);
  const [y2, m2] = to.split('-').map(Number);
  return (y2 - y1) * 12 + (m2 - m1);
};

/**
 * 貯金目標を決める。
 * 保存の形は月ごとの { default: 50000, '2026-12': 80000 }（昔は数値ひとつ）。
 * 月ごとの形になった後も読めるようにしておく（数値として読むと NaN になり「未設定」と出てしまう）
 */
function pickGoal(value, month) {
  if (value == null) return 0;
  const v = typeof value === 'object' ? (value[month] ?? value.default) : value;
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : 0;
}

/**
 * 予備費（xか月にy円まで使ってよい枠）。アプリの js/domain/kakeibo.js と同じ計算。
 * 毎月 y÷x ずつ枠が増え（上限 y）、「予備費から出す」を付けた支出を引く
 */
function reserveNow(setting, transactions, month) {
  const months = Math.floor(Number(setting?.months));
  const amount = Math.round(Number(setting?.amount));
  const off = { on: false, add: 0, spent: 0, balance: 0, target: 0 };
  if (!Number.isFinite(months) || months < 1 || !Number.isFinite(amount) || amount <= 0) return off;
  const monthly = Math.round(amount / months);
  const start = setting.startMonth && setting.startMonth <= month ? setting.startMonth : month;
  const perMonth = new Map();
  for (const t of transactions) {
    if (!t.reserve || t.type !== 'expense') continue;
    const m = String(t.date ?? '').slice(0, 7);
    if (m < start || m > month) continue;
    perMonth.set(m, (perMonth.get(m) ?? 0) + (Number(t.amount) || 0));
  }
  let balance = 0;
  let add = 0;
  let spent = 0;
  let m = start;
  for (let i = 0; i < 600 && m <= month; i++) {
    add = Math.max(0, Math.min(monthly, amount - balance));
    spent = perMonth.get(m) ?? 0;
    balance += add - spent;
    m = addMonths(m, 1);
  }
  // 「xか月にy円」の、今の期間の終わり（末日）まであと何日か
  const periods = Math.floor(Math.max(0, monthsBetween(start, month)) / months) + 1;
  const endMonth = addMonths(start, periods * months - 1);
  const [ey, em] = endMonth.split('-').map(Number);
  const end = new Date(ey, em, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysLeft = Math.max(0, Math.round((end - today) / 86400000) + 1);
  return { on: true, add, spent, balance, target: amount, daysLeft };
}

async function loadMoney(key) {
  const auth = { Authorization: `Bearer ${await token(key)}` };
  const [transactions, plans, fixedCosts, meta] = await Promise.all(
    ['transactions', 'plans', 'fixedCosts', 'meta'].map((t) => request(`/all/${t}`, { headers: auth }).then(rows))
  );

  const month = thisMonth();
  // 予備費から出した支出は、ふだんの支出・貯金額には入れない
  const inMonth = (ym) => transactions.filter((t) => String(t.date ?? '').slice(0, 7) === ym && !t.reserve);
  const savingsOf = (ym) => {
    const r = inMonth(ym);
    return sum(r.filter((x) => x.type === 'income')) - sum(r.filter((x) => x.type === 'expense'));
  };

  const rowsNow = inMonth(month);
  const income = sum(rowsNow.filter((t) => t.type === 'income'));
  const expense = sum(rowsNow.filter((t) => t.type === 'expense'));
  const metaOf = (key) => meta.find((m) => m.key === key)?.value;
  const goal = pickGoal(metaOf('savingsGoal'), month);
  const reserve = reserveNow(metaOf('reserve'), transactions, month);
  // 貯金目標か予備費があれば「余り」を出す
  const planned = goal > 0 || reserve.add > 0;
  // 収入 − 支出 − 予備費に回す分 ＝ 貯金額
  const savings = income - expense - reserve.add;

  // 固定費がまだ今月の記録に入っていないか（アプリを開くと入る）
  const active = fixedCosts.filter((f) => (!f.startMonth || f.startMonth <= month) && (!f.endMonth || f.endMonth >= month));
  const done = new Set(rowsNow.filter((t) => t.fixedCostId).map((t) => t.fixedCostId));
  const pending = active.filter((f) => !done.has(f.id)).length;

  // 貯金ペース（直近3か月の平均）と、目標が届きそうか
  const months = [month, addMonths(month, -1), addMonths(month, -2)];
  const pace = Math.round(months.reduce((s, m) => s + savingsOf(m), 0) / months.length);
  const current = savingsOf(month);
  let need = 0;
  const goals = plans
    .filter((p) => p.month && p.month >= month)
    .sort((a, b) => a.month.localeCompare(b.month))
    .map((p) => {
      need += Number(p.price) || 0;
      const [y1, m1] = month.split('-').map(Number);
      const [y2, m2] = p.month.split('-').map(Number);
      const have = current + Math.max(0, pace) * Math.max(0, (y2 - y1) * 12 + (m2 - m1));
      return { title: p.title, price: Number(p.price) || 0, month: p.month, reachable: have >= need, short: Math.max(0, need - have) };
    })
    .slice(0, 3);

  const now = new Date();
  const daysInMonth = new Date(now.getFullYear(), now.getMonth() + 1, 0).getDate();
  const day = now.getDate();

  return {
    month,
    daysInMonth,
    day,
    daysLeft: Math.max(0, daysInMonth - day + 1), // 今日を含めてあと何日
    income,
    expense,
    savings,
    goal,
    reserve,
    free: planned ? savings - goal : null,
    hasIncome: rowsNow.some((t) => t.type === 'income'),
    pending,
    goals,
    at: new Date().toISOString(),
  };
}

function cachePath() {
  const fm = FileManager.local();
  return fm.joinPath(fm.documentsDirectory(), CACHE_FILE);
}

function readCache() {
  const fm = FileManager.local();
  const p = cachePath();
  return fm.fileExists(p) ? JSON.parse(fm.readString(p)) : null;
}

function writeCache(data) {
  FileManager.local().writeString(cachePath(), JSON.stringify(data));
}

// ---------- ウィジェットの見た目 ----------

const WARN = new Color('#d99a1e');

/**
 * 今月どれだけ使っていいか。
 * 貯金目標があれば「収入 − 支出 − 貯金目標」、無ければ予算の残り。どちらも無ければ null
 */
function spendableOf(data) {
  if (data.free !== null && data.hasIncome) return { value: data.free, label: '余り' };
  return { value: null, label: !data.hasIncome ? '収入が未記録' : '貯金目標が未設定' };
}

/** 今日の日付「11月22日」 */
function todayText() {
  const d = new Date();
  return `${d.getMonth() + 1}月${d.getDate()}日`;
}

/** 目盛り1本ぶんの帯（割合を 0〜1 で渡す） */
function addBar(stack, ratio, width, height, color) {
  const bar = stack.addStack();
  bar.size = new Size(width, height);
  bar.cornerRadius = height / 2;
  bar.backgroundColor = Color.dynamic(new Color('#e4f1e8'), new Color('#23382b'));
  const fill = bar.addStack();
  fill.size = new Size(Math.max(2, Math.min(width, ratio * width)), height);
  fill.backgroundColor = color;
  bar.addSpacer();
}

/**
 * 使った割合の帯。
 * 濃いバー＝使った割合、細い縦線＝今日の位置（今月のどこまで来たか）。
 * バーが縦線より先なら使いすぎ、手前なら余裕がある、と一目で分かる。
 */
function addPaceBar(stack, data, width, height) {
  const sp = spendableOf(data);
  const total = sp.value === null ? Math.max(data.expense, 1) : data.expense + Math.max(0, sp.value);
  const usedW = Math.max(2, Math.min(width, (data.expense / Math.max(total, 1)) * width));
  const elapsedW = Math.max(0, Math.min(width, (data.day / data.daysInMonth) * width));
  const over = usedW > elapsedW + width * 0.02;

  const bar = stack.addStack();
  bar.size = new Size(width, height);
  bar.cornerRadius = height / 2;
  bar.backgroundColor = Color.dynamic(new Color('#e4f1e8'), new Color('#23382b'));

  const used = bar.addStack();
  used.size = new Size(usedW, height);
  used.backgroundColor = over ? WARN : ACCENT;

  // 今日の位置の印
  const before = elapsedW - usedW - 2;
  if (before > 0) bar.addSpacer(before);
  const tick = bar.addStack();
  tick.size = new Size(2, height);
  tick.backgroundColor = Color.dynamic(new Color('#1f201d'), new Color('#ecebe6'));
  bar.addSpacer();
  return { over };
}

/** 大きな金額の下に出す1行（「余り・あと◯日」のように、左に見出し・右に残り日数） */
function addCaption(stack, label, daysLeft, size) {
  const row = stack.addStack();
  row.centerAlignContent();
  const l = row.addText(label);
  l.font = Font.systemFont(size);
  l.textColor = SUB;
  l.lineLimit = 1;
  l.minimumScaleFactor = 0.6;
  if (daysLeft === null || daysLeft === undefined) return;
  row.addSpacer();
  const d = row.addText(`あと${daysLeft}日`);
  d.font = Font.systemFont(size);
  d.textColor = SUB;
  d.lineLimit = 1;
}

/** 「支出」「貯金」などの1項目 */
function addStat(stack, label, value, size) {
  const col = stack.addStack();
  col.layoutVertically();
  const l = col.addText(label);
  l.font = Font.systemFont(size - 4);
  l.textColor = SUB;
  const v = col.addText(value);
  v.font = Font.boldSystemFont(size);
  v.textColor = TEXT;
  v.lineLimit = 1;
  v.minimumScaleFactor = 0.6;
}

function buildWidget(data, family, note) {
  const w = new ListWidget();
  w.url = APP_URL;
  w.refreshAfterDate = new Date(Date.now() + REFRESH_MIN * 60 * 1000);

  if (!data) {
    w.backgroundColor = BG;
    const t = w.addText(note ?? '読み込めませんでした');
    t.font = Font.systemFont(12);
    t.textColor = SUB;
    return w;
  }
  const lock = spendableOf(data);

  // ロック画面（丸）：余りとあと何日
  if (family === 'accessoryCircular') {
    w.addAccessoryWidgetBackground = true;
    const t = w.addText(lock.value === null ? '—' : yen(lock.value).replace('円', ''));
    t.font = Font.boldSystemFont(15);
    t.centerAlignText();
    t.minimumScaleFactor = 0.5;
    const s = w.addText(`あと${data.daysLeft}日`);
    s.font = Font.systemFont(9);
    s.centerAlignText();
    return w;
  }
  // ロック画面（横長）：余りと支出、あと何日
  if (family === 'accessoryRectangular') {
    const h = w.addText(lock.value === null ? lock.label : `${lock.label} ${yen(lock.value)}`);
    h.font = Font.boldSystemFont(13);
    h.lineLimit = 1;
    const s = w.addText(`${todayText()}・支出 ${yen(data.expense)}・あと${data.daysLeft}日`);
    s.font = Font.systemFont(12);
    s.lineLimit = 1;
    return w;
  }
  // ロック画面（1行）
  if (family === 'accessoryInline') {
    w.addText(lock.value === null ? `支出 ${yen(data.expense)}` : `${lock.label} ${yen(lock.value)}・あと${data.daysLeft}日`);
    return w;
  }

  // ホーム画面
  w.backgroundColor = BG;
  w.setPadding(12, 14, 12, 14);
  const sp = spendableOf(data);

  const barWidth = family === 'small' ? 128 : 300;

  const head = w.addStack();
  head.centerAlignContent();
  const title = head.addText(todayText());
  title.font = Font.boldSystemFont(family === 'small' ? 17 : 19);
  title.textColor = ACCENT;
  head.addSpacer();
  w.addSpacer(4);
  // 今月がどこまで来たかも、お金と同じように帯で出す
  addBar(w, (data.day - 1) / data.daysInMonth, barWidth, 4, SUB);

  w.addSpacer(family === 'small' ? 7 : 9);

  // いちばん大きく出すのは「余り」
  const big = w.addText(sp.value === null ? sp.label : yen(sp.value));
  big.font = Font.boldSystemFont(family === 'small' ? 22 : 26);
  big.textColor = sp.value !== null && sp.value < 0 ? new Color('#b4382c') : TEXT;
  big.lineLimit = 1;
  big.minimumScaleFactor = 0.5;
  const capSize = family === 'small' ? 10 : 11;
  addCaption(w, sp.value === null ? 'アプリで設定するとここに出ます' : sp.label, sp.value === null ? null : data.daysLeft, capSize);

  w.addSpacer(6);
  addPaceBar(w, data, barWidth, 8);
  w.addSpacer(5);

  const spent = w.addText(`支出 ${yen(data.expense)}`);
  spent.font = Font.systemFont(family === 'small' ? 10 : 12);
  spent.textColor = TEXT;
  spent.lineLimit = 1;
  spent.minimumScaleFactor = 0.6;

  // 予備費も「余り」と同じ形で：金額・あと◯日・残りの帯
  if (data.reserve?.on) {
    w.addSpacer(family === 'small' ? 7 : 9);
    const res = w.addText(`予備費 ${yen(data.reserve.balance)}`);
    res.font = Font.boldSystemFont(family === 'small' ? 13 : 15);
    res.textColor = data.reserve.balance < 0 ? new Color('#b4382c') : TEXT;
    res.lineLimit = 1;
    res.minimumScaleFactor = 0.6;
    addCaption(w, `枠 ${yen(data.reserve.target)}`, data.reserve.daysLeft, capSize);
    w.addSpacer(4);
    addBar(
      w,
      Math.max(0, data.reserve.balance) / Math.max(data.reserve.target, 1),
      barWidth,
      6,
      data.reserve.balance < 0 ? WARN : ACCENT
    );
  }

  if (family === 'large') {
    w.addSpacer(10);
    const stats = w.addStack();
    addStat(stats, '収入', yen(data.income), 14);
    stats.addSpacer();
    addStat(stats, '支出', yen(data.expense), 14);
    stats.addSpacer();
    addStat(stats, '貯金', yen(data.savings), 14);
    if (data.goals.length) {
      w.addSpacer(10);
      const h = w.addText('目標');
      h.font = Font.boldSystemFont(12);
      h.textColor = ACCENT;
      w.addSpacer(3);
      for (const g of data.goals) {
        const row = w.addStack();
        row.centerAlignContent();
        const n = row.addText(g.title);
        n.font = Font.systemFont(13);
        n.textColor = TEXT;
        n.lineLimit = 1;
        row.addSpacer();
        const r = row.addText(g.reachable ? '届きそう' : `あと${yen(g.short)}`);
        r.font = Font.boldSystemFont(12);
        r.textColor = g.reachable ? ACCENT : SUB;
        r.lineLimit = 1;
        w.addSpacer(3);
      }
    }
  }

  if (note) {
    w.addSpacer(4);
    const n = w.addText(note);
    n.font = Font.systemFont(10);
    n.textColor = SUB;
    n.rightAlignText();
  }
  return w;
}

// ---------- 実行 ----------

async function fetchData() {
  const key = savedKey();
  if (!key) return { data: readCache(), note: config.runsInWidget ? 'Scriptable で一度開いて設定' : null, needKey: true };
  try {
    const data = await loadMoney(key);
    writeCache(data);
    return { data };
  } catch (e) {
    console.error(e);
    return { data: readCache(), note: 'オフライン', error: e };
  }
}

if (config.runsInWidget) {
  const { data, note } = await fetchData();
  Script.setWidget(buildWidget(data, config.widgetFamily, note));
} else {
  // Scriptable のアプリの中で開いた時：設定とプレビュー
  if (!savedKey()) await askKey();
  const menu = new Alert();
  menu.title = 'KESELA-Money（今月のお金）';
  ['プレビュー（小）', 'プレビュー（中）', 'プレビュー（大）', '読み込みを確認', '接続設定をやり直す'].forEach((x) => menu.addAction(x));
  menu.addCancelAction('閉じる');
  const pick = await menu.presentSheet();
  if (pick >= 0 && pick <= 2) {
    const { data, note } = await fetchData();
    const fam = ['small', 'medium', 'large'][pick];
    const w = buildWidget(data, fam, note);
    await (fam === 'small' ? w.presentSmall() : fam === 'medium' ? w.presentMedium() : w.presentLarge());
  } else if (pick === 3) {
    const { data, error } = await fetchData();
    const a = new Alert();
    a.title = error ? '読み込めませんでした' : '読み込めました';
    a.message = error
      ? String(error.message ?? error)
      : `${data.month}\n収入 ${yen(data.income)}\n支出 ${yen(data.expense)}\n貯金 ${yen(data.savings)}\n` +
        `余り ${data.free === null ? '（貯金目標が未設定）' : yen(data.free)}` +
        (data.reserve?.on ? `\n予備費の残り ${yen(data.reserve.balance)} / ${yen(data.reserve.target)}` : '') +
        (data.pending ? `\n※ 固定費 ${data.pending}件が未反映（アプリを開くと入ります）` : '');
    a.addAction('OK');
    await a.presentAlert();
  } else if (pick === 4) {
    await askKey();
  }
}
Script.complete();
