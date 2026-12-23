// アプリの起動とタブ切替
// URL の # 部分（#/list など）を見て、表示する画面を決める。
import * as shoppingTab from './screens/shoppingTab.js';
import * as meals from './screens/meals.js';
import * as kakeibo from './screens/kakeibo.js';
import * as goals from './screens/goals.js';
import { startScreen } from './ui/startScreen.js';
import * as settings from './screens/settings.js';
import { db, SYNC } from './data/db.js';
import { prepareCloudData } from './data/sync.js';
import { tidyDatabase } from './data/tidyRepo.js';
import { setSyncEnabled } from './data/syncConfig.js';
import { bindLoginSheet } from './screens/loginSheet.js';
import { requestPersistence } from './data/storage.js';
import { applyAppIcon } from './ui/appIcon.js';
import { hideToast, toast } from './ui/toast.js';
import { t, translateStatic } from './lib/i18n.js';
import { esc } from './lib/util.js';

/**
 * 各画面は次の2つを export する：
 *   title           … ヘッダーに出す名前
 *   mount(el)       … el の中に画面を作る。片付け用の関数を返す（任意）
 */
const ROUTES = { budget: kakeibo, list: shoppingTab, meals, goals, settings };
/** 以前の URL でも開けるようにする（#/health → 食事、#/prices・#/stock → リストタブの価格・在庫、#/stores → 設定） */
const ALIASES = { health: 'meals', prices: 'list', stock: 'list', stores: 'settings' };
const DEFAULT_ROUTE = 'budget';

const screenEl = document.getElementById('screen');
const titleEl = document.getElementById('screen-title');
const tabs = document.querySelectorAll('.tabbar a');
/** バックグラウンドからこの時間以上たって戻った時も、目標を表示する */
const RESUME_SHOW_MS = 30 * 60 * 1000;

let cleanup = null;

function currentRoute() {
  const raw = location.hash.replace(/^#\/?/, '').split('/')[0];
  if (raw === 'prices' || raw === 'stock') shoppingTab.setSegment(raw);
  const key = ALIASES[raw] ?? raw;
  return key in ROUTES ? key : DEFAULT_ROUTE;
}

function show() {
  const key = currentRoute();
  const screen = ROUTES[key];

  // 前の画面の監視を止めてから中身を入れ替える。
  // 画面ごとに新しい入れ物を作るので、前の画面のタップ処理は入れ物ごと消える。
  if (typeof cleanup === 'function') cleanup();
  // 開いたままのシート（戻るジェスチャーで画面が変わった時など）を閉じる
  document.querySelectorAll('dialog.sheet[open]').forEach((d) => d.close());
  hideToast();
  const container = document.createElement('div');
  screenEl.replaceChildren(container);
  screenEl.dataset.route = key; // 画面ごとの余白の調整用
  cleanup = screen.mount(container) ?? null;

  titleEl.textContent = t(screen.title);
  document.title = `${t(screen.title)} | KESELA`;
  tabs.forEach((a) => {
    if (a.dataset.route === key) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  window.scrollTo(0, 0);
}

/**
 * 入力中の全角スペースを半角スペースにする。
 * 商品名やメモの検索・並び替えで、見た目が同じなのに一致しない、ということを防ぐ。
 */
function normalizeSpaces() {
  document.addEventListener('input', (e) => {
    const el = e.target;
    const tag = el?.tagName;
    if (tag !== 'INPUT' && tag !== 'TEXTAREA') return;
    if (tag === 'INPUT' && ['date', 'month', 'number', 'checkbox', 'radio', 'range'].includes(el.type)) return;
    if (!el.value?.includes('\u3000')) return;
    const pos = el.selectionStart;
    el.value = el.value.replaceAll('\u3000', ' ');
    try {
      el.setSelectionRange(pos, pos);
    } catch {
      /* 位置を戻せない種類の入力欄もある */
    }
  });
}

async function start() {
  normalizeSpaces();
  // index.html に書いた文字（下のタブなど）を今の言語にする
  translateStatic();
  document.querySelector('.tabbar')?.setAttribute('aria-label', t('メイン'));
  // 同期中の端末は、開く時にログインを求められることがある（ログイン画面はシートで出す）
  // ログインを閉じてしまった時にも操作できるよう、ログインを待つ間は案内を出しておく（開けたら画面で置き換わる）
  if (SYNC) {
    showSyncLogin(t('同期にログインしてください'));
    bindLoginSheet();
  }
  try {
    await db.open();
  } catch (e) {
    console.error(e);
    if (SYNC) {
      showSyncLogin(t('同期にログインできませんでした'));
      return;
    }
    const p = document.createElement('p');
    p.className = 'notice';
    p.textContent = t('データベースを開けませんでした。プライベートブラウズでは使えない場合があります。');
    screenEl.replaceChildren(p);
    return;
  }
  let ready = true;
  if (SYNC) {
    const r = await prepareCloudData();
    ready = r !== 'offline';
    if (r === 'moved') toast(t('この端末のデータをクラウドに移しました'));
    else if (r === 'offline') toast(t('インターネットにつながっていないため、まだ同期できていません'));
  }

  // 使わなくなった項目の整理（データの版が上がった時に1回だけ）。失敗しても、アプリはそのまま使える
  if (ready) await tidyDatabase().catch((e) => console.error(e));

  // 起動時の画面（設定で変えられる。初期値は家計）
  if (!location.hash && startScreen() === 'goals' && (await goals.hasNote())) history.replaceState(null, '', '#/goals');
  else if (!location.hash) history.replaceState(null, '', `#/${DEFAULT_ROUTE}`);
  window.addEventListener('hashchange', show);
  // 今いるタブをもう一度押した時は、そのタブのいちばん左のセグメントに戻す
  // （URL が変わらないので hashchange が起きない。ここで自分で描き直す）
  document.querySelector('.tabbar').addEventListener('click', (e) => {
    const a = e.target.closest('a[data-route]');
    if (!a || a.dataset.route !== currentRoute()) return;
    ROUTES[a.dataset.route]?.resetSegment?.();
    show();
  });
  show();

  // アプリを閉じずにしばらく別のアプリにいて戻った時も、目標の画面を出す
  let hiddenAt = 0;
  document.addEventListener('visibilitychange', async () => {
    if (document.visibilityState === 'hidden') {
      hiddenAt = Date.now();
      return;
    }
    if (!hiddenAt || Date.now() - hiddenAt < RESUME_SHOW_MS) return;
    hiddenAt = 0;
    // 入力中のシートがある時は邪魔しない
    if (startScreen() !== 'goals' || currentRoute() === 'goals' || document.querySelector('dialog.sheet[open]')) return;
    if (await goals.hasNote()) location.hash = '#/goals';
  });


  requestPersistence();
  applyAppIcon();

  // 以前の版で出していたアイコンのバッジ（買い物リストの件数）を消す
  clearOldBadge();

  // オフライン対応（HTTPS か localhost のときだけ動く）
  if ('serviceWorker' in navigator) {
    // updateViaCache: 'none' … sw.js 自体もブラウザのキャッシュを使わず、毎回新しい版があるか確認する
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker
      .register('sw.js', { updateViaCache: 'none' })
      .then((reg) => {
        // アプリに戻ってきた時にも更新を確認する
        document.addEventListener('visibilitychange', () => {
          if (document.visibilityState === 'visible') reg.update().catch(() => {});
        });
      })
      .catch((e) => console.warn('SW登録失敗', e)); // i18n-ignore
    // 新しい版に切り替わったら1回だけ読み込み直す（古いファイルと新しいファイルが混ざらないように）
    let reloaded = false;
    navigator.serviceWorker.addEventListener('controllerchange', () => {
      if (!hadController || reloaded) return;
      reloaded = true;
      // 書きかけの内容が消えないように、入力中なら画面を離れる時まで待つ
      if (!isEditing()) location.reload();
      else document.addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && location.reload(), { once: true });
    });
  }
}

/** 何か入力しているところか（シートを開いている・欄に触っている・かんたん入力に金額かメモがある） */
function isEditing() {
  if (document.querySelector('dialog.sheet[open]')) return true;
  if (document.activeElement?.matches('input, textarea, select, [contenteditable]')) return true;
  return [...document.querySelectorAll('.quick-form [name="amount"], .quick-form [name="memo"]')].some((x) => x.value);
}

/** 同期中、ログインを待っている・できなかった時の画面 */
function showSyncLogin(message) {
  const box = document.createElement('div');
  box.className = 'stack';
  box.innerHTML = `
    <p class="notice">${esc(message)}</p>
    <button type="button" class="btn btn-primary btn-block" data-retry>${t('もう一度ログインする')}</button>
    <button type="button" class="btn btn-block" data-off>${t('同期をやめて、この端末のデータで使う')}</button>`;
  box.querySelector('[data-retry]').addEventListener('click', () => location.reload());
  box.querySelector('[data-off]').addEventListener('click', () => setSyncEnabled(false));
  screenEl.replaceChildren(box);
}

/** v1.4 のバッジ機能をオンにしていた端末で、残っている数字を消す */
function clearOldBadge() {
  try {
    if (localStorage.getItem('yuteli.badge') !== '1') return;
    localStorage.removeItem('yuteli.badge');
  } catch {
    return;
  }
  navigator.clearAppBadge?.().catch(() => {});
}

start();
