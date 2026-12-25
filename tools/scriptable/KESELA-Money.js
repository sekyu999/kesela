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
 * 「始めた月」から xか月ずつを1つの期間として、その期間で使った分を引く
 */
function reserveNow(setting, transactions, month) {
  const months = Math.floor(Number(setting?.months));
  const amount = Math.round(Number(setting?.amount));
  const off = { on: false, spent: 0, balance: 0, target: 0 };
  if (!Number.isFinite(months) || months < 1 || !Number.isFinite(amount) || amount <= 0) return off;

  const start = setting.startMonth || month;
  const index = Math.floor(monthsBetween(start, month) / months);
  const from = addMonths(start, index * months);
  const to = addMonths(from, months - 1);
  const spent = transactions
    .filter((t) => {
      if (!t.reserve || t.type !== 'expense') return false;
      const m = String(t.date ?? '').slice(0, 7);
      return m >= from && m <= to;
    })
    .reduce((n, t) => n + (Number(t.amount) || 0), 0);

  // 期間の終わり（末日）まであと何日か
  const [ey, em] = to.split('-').map(Number);
  const end = new Date(ey, em, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysLeft = Math.max(0, Math.round((end - today) / 86400000) + 1);
  // 期間ぜんぶの日数と、今日が何日目か（帯の「今日の位置」に使う）
  const [fy, fm] = from.split('-').map(Number);
  const totalDays = Math.round((end - new Date(fy, fm - 1, 1)) / 86400000) + 1;
  const day = totalDays - daysLeft + 1;
  return { on: true, spent, balance: amount - spent, target: amount, daysLeft, day, totalDays };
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
  // 帯は固定費を除いた支出（変動費）で描く。固定費は月初にまとめて記録されるため
  const fixed = sum(rowsNow.filter((t) => t.type === 'expense' && t.source === 'fixed'));
  const metaOf = (key) => meta.find((m) => m.key === key)?.value;
  const goal = pickGoal(metaOf('savingsGoal'), month);
  const reserve = reserveNow(metaOf('reserve'), transactions, month);
  // 貯金目標か予備費があれば「予算」を出す
  // 予備費は家計とは別のお金なので、貯金額にも「予算」にも関わらない
  const planned = goal > 0;
  const savings = income - expense;

  // 固定費がまだ今月の記録に入っていないか（アプリを開くと入る）
  const active = fixedCosts.filter((f) => {
    if ((f.startMonth && f.startMonth > month) || (f.endMonth && f.endMonth < month)) return false;
    if (f.skipMonths?.includes(month)) return false; // その月の記録を自分で消した
    const every = Number(f.everyMonths) || 1;
    // 「請求の月にまとめて」は、来る月だけ
    return every === 1 || f.spread !== false || !f.startMonth || monthsBetween(f.startMonth, month) % every === 0;
  });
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
    variable: expense - fixed,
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
  if (data.free !== null && data.hasIncome) return { value: data.free, label: '予算' };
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
 * 使った割合の帯。「予算」（固定費を除いた支出で見る）と「予備費」で同じ物を使う。
 * 濃いバー＝使った割合、細い縦線＝今日の位置（今月のどこまで来たか）。
 * バーが縦線より先なら使いすぎ、手前なら余裕がある、と一目で分かる。
 */
function addPaceBar(stack, { spent, total, day, days }, width, height) {
  const usedW = Math.max(2, Math.min(width, (spent / Math.max(total, 1)) * width));
  const elapsedW = Math.max(0, Math.min(width, (day / Math.max(days, 1)) * width));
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

/**
 * 金額の行（「予算」「予備費」）。左に小さい見出し、右に大きい金額。
 * 「あと◯日」は帯の下に小さく出す（addDaysLeft）
 */
function addMoneyRow(w, { label, text, size, capSize, minus }) {
  const row = w.addStack();
  row.bottomAlignContent();
  const l = row.addText(label);
  l.font = Font.systemFont(capSize);
  l.textColor = SUB;
  l.lineLimit = 1;
  row.addSpacer();
  const v = row.addText(text);
  v.font = Font.boldSystemFont(size);
  v.textColor = minus ? new Color('#b4382c') : TEXT;
  v.lineLimit = 1;
  v.minimumScaleFactor = 0.5;
}

/** 帯の下に右よせで出す「あと◯日」 */
function addDaysLeft(w, daysLeft, capSize) {
  if (daysLeft === null || daysLeft === undefined) return;
  const foot = w.addStack();
  foot.addSpacer();
  const d = foot.addText(`あと${daysLeft}日`);
  d.font = Font.systemFont(capSize);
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

  // ロック画面（丸）：予算とあと何日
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
  // ロック画面（横長）：予算と支出、あと何日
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

  // ホーム画面：日付がいちばん大きい。その下に「予算」「予備費」を同じ形で並べる
  //   見出し＋金額 → 帯 → あと◯日（小さく右よせ）
  w.backgroundColor = BG;
  w.setPadding(12, 14, 12, 14);
  const sp = spendableOf(data);
  const barWidth = family === 'small' ? 128 : 300;
  const bigSize = family === 'small' ? 20 : 24;
  const capSize = family === 'small' ? 10 : 11;
  const gap = family === 'small' ? 11 : 14; // 予算と予備費の間

  const title = w.addText(todayText());
  title.font = Font.boldSystemFont(family === 'small' ? 28 : 34);
  title.textColor = TEXT;
  title.lineLimit = 1;
  title.minimumScaleFactor = 0.6;
  w.addSpacer(5);
  // 今月がどこまで来たかも、お金と同じように帯で出す
  addBar(w, (data.day - 1) / data.daysInMonth, barWidth, 4, SUB);

  w.addSpacer(gap);
  addMoneyRow(w, {
    label: sp.value === null ? '' : sp.label,
    text: sp.value === null ? sp.label : yen(sp.value),
    size: sp.value === null ? Math.round(bigSize * 0.6) : bigSize,
    capSize,
    minus: sp.value !== null && sp.value < 0,
  });
  w.addSpacer(3);
  // 固定費を除いた支出（変動費）で描く。古い保存にしか無い時は支出で代用する
  const spent = data.variable ?? data.expense;
  const total = sp.value === null ? Math.max(spent, 1) : spent + Math.max(0, sp.value);
  addPaceBar(w, { spent, total, day: data.day, days: data.daysInMonth }, barWidth, 6);
  w.addSpacer(2);
  addDaysLeft(w, data.daysLeft, capSize);

  if (data.reserve?.on) {
    w.addSpacer(gap);
    addMoneyRow(w, {
      label: '予備費',
      text: yen(data.reserve.balance),
      size: bigSize,
      capSize,
      minus: data.reserve.balance < 0,
    });
    w.addSpacer(3);
    const r = data.reserve;
    addPaceBar(w, { spent: r.spent, total: r.target, day: r.day ?? 0, days: r.totalDays ?? 1 }, barWidth, 6);
    w.addSpacer(2);
    addDaysLeft(w, data.reserve.daysLeft, capSize);
  }

  if (family === 'large') {
    w.addSpacer(12);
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
        `予算 ${data.free === null ? '（貯金目標が未設定）' : yen(data.free)}` +
        (data.reserve?.on ? `\n予備費の残り ${yen(data.reserve.balance)} / ${yen(data.reserve.target)}` : '') +
        (data.pending ? `\n※ 固定費 ${data.pending}件が未反映（アプリを開くと入ります）` : '');
    a.addAction('OK');
    await a.presentAlert();
  } else if (pick === 4) {
    await askKey();
  }
}
Script.complete();
