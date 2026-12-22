// 追加・編集のあとも、見ていた場所を保つ
//
// ・一覧は描き直すたびに中身を入れ替えるので、上に行が増えると見ていた行が下にずれる
//   → 描き直しの前後で「見えている行」の位置を比べ、ずれた分だけスクロールを戻す
// ・シートを開くとキーボードやフォーカスの移動で後ろの画面が動く
//   → 開く前の位置を覚えておき、閉じた時に戻す

const TOP_LIMIT = 60; // 上のヘッダーの分

/** シートを閉じた後に戻している途中の位置（描き直しによる調整と打ち消し合わないように共有する） */
let returning = null;

/** 見えている行の位置（キー → 上端）。同じ ID の行が2つある画面もあるので、何番目かも付ける */
function visibleRows() {
  const rows = new Map();
  const seen = new Map();
  document.querySelectorAll('#screen li').forEach((li) => {
    const id = li.dataset.id ?? li.querySelector('[data-id]')?.dataset.id;
    if (!id) return;
    const n = (seen.get(id) ?? 0) + 1;
    seen.set(id, n);
    const r = li.getBoundingClientRect();
    rows.set(`${id}#${n}`, { top: r.top, visible: r.bottom > TOP_LIMIT && r.top < window.innerHeight });
  });
  return rows;
}

/** update（描き直し）の前後で、見えている行の位置を保つ */
export function keepPosition(update) {
  if (window.scrollY <= 0) {
    update();
    return;
  }
  const before = visibleRows();
  update();
  const after = visibleRows();
  const moves = [];
  for (const [key, b] of before) {
    const a = after.get(key);
    if (b.visible && a) moves.push(a.top - b.top);
  }
  if (!moves.length) return;
  // 真ん中の値を使う（並べ替えで動かした1行に引きずられないように）
  moves.sort((a, b) => a - b);
  const delta = moves[Math.floor(moves.length / 2)];
  if (Math.abs(delta) < 1) return;
  window.scrollBy({ top: delta, behavior: 'instant' });
  if (returning) returning.y += delta;
}

/**
 * 今の位置を覚える。戻り値の関数を呼ぶとその位置に戻す（画面が切り替わっていたら何もしない）。
 * キーボードが閉じる動きのあとにもう一度合わせる
 */
export function rememberPosition() {
  const y = window.scrollY;
  const hash = location.hash;
  return () => {
    if (location.hash !== hash || returning) return;
    const job = { y };
    returning = job;
    const apply = () => {
      if (returning !== job || location.hash !== hash) return;
      if (Math.abs(window.scrollY - job.y) >= 1) window.scrollTo({ top: job.y, behavior: 'instant' });
    };
    const stop = () => {
      if (returning === job) returning = null;
      window.removeEventListener('touchstart', stop);
      window.removeEventListener('wheel', stop);
    };
    // 自分で動かし始めたら、戻すのをやめる
    window.addEventListener('touchstart', stop, { passive: true });
    window.addEventListener('wheel', stop, { passive: true });
    apply();
    requestAnimationFrame(apply);
    setTimeout(() => {
      apply();
      stop();
    }, 350);
  };
}
