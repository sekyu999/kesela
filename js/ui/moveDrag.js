// 行をまとまり（月など）の中で並べ替えたり、別のまとまりへ移したりする共通部品（指・マウス両対応）
// 使い方：
//   <section data-drop="2026-12"><ul><li data-id="a">…<span class="drag-handle">…</span></li></ul></section>
//   makeMovable(root, { onDrop: (id, key, at) => 保存処理, label: (key) => '12月' })
// ・行の「≡」（drag-handle）を押さえて動かすと、行の写しが指についてくる
// ・指の下にある [data-drop] が移動先。置かれる場所に線を出す。画面の端に近づくと自動でスクロール
// ・離した時、場所が変わっていれば onDrop(行の data-id, 移動先の data-drop, at) が呼ばれる
//   at … { beforeId: すぐ下の行, afterId: すぐ上の行, changed: まとまりが変わったか }
// ・label を渡すと、別のまとまりへ移す時に、写しの上に「→ 移動先の名前」を出す

const EDGE = 64; // 端からこの距離に入ったら自動スクロール（px）
const SPEED = 12; // 自動スクロールの速さ（px／フレーム）
const TOP_BAR = 114; // 上の見出しと切り替えの高さ
const BOTTOM_BAR = 90; // 下のタブの高さ

/**
 * @param {HTMLElement} root
 * @param {{ onDrop: (id: string, key: string, at: {beforeId: string|null, afterId: string|null, changed: boolean}) => void, label?: (key: string) => string, handle?: string }} opts
 */
export function makeMovable(root, { onDrop, label, handle = '.drag-handle' }) {
  root.addEventListener('pointerdown', (e) => {
    const h = e.target.closest(handle);
    if (!h || !root.contains(h) || e.button > 0) return;
    const item = h.closest('[data-id]');
    const from = item?.closest('[data-drop]');
    if (!item || !from) return;
    e.preventDefault();
    drag(e, h, item, from.dataset.drop);
  });

  function drag(e, h, item, fromKey) {
    // シートの中ならシートを、そうでなければ画面をスクロールする
    const sheet = root.closest('.sheet-body');
    const scroller = sheet ?? document.scrollingElement;
    const rect = item.getBoundingClientRect();
    const offsetY = e.clientY - rect.top;
    const ghost = item.cloneNode(true);
    ghost.classList.add('move-ghost');
    Object.assign(ghost.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px` });
    const tag = document.createElement('span');
    tag.className = 'move-to';
    tag.hidden = true;
    ghost.append(tag);
    (root.closest('dialog') ?? document.body).append(ghost); // シートの上に出すには、シートの中に置く必要がある
    item.classList.add('move-source');
    root.classList.add('is-moving');

    let pointerY = e.clientY;
    let over = null;
    let before = null; // この行の上に置く（null はいちばん下）
    let mark = null; // 線を出している行
    const rowsOf = (sec) => [...sec.querySelectorAll('[data-id]')].filter((x) => x.tagName === 'LI' && x !== item);
    let frame = 0;
    try {
      h.setPointerCapture(e.pointerId);
    } catch {
      /* 一部ブラウザでは不要 */
    }

    const update = () => {
      const view = sheet?.getBoundingClientRect();
      const top = view ? view.top : TOP_BAR;
      const bottom = view ? view.bottom : window.innerHeight - BOTTOM_BAR;
      // 端に近いほど速く
      if (pointerY > bottom - EDGE) scroller.scrollTop += Math.ceil(SPEED * Math.min(1, (pointerY - (bottom - EDGE)) / EDGE));
      else if (pointerY < top + EDGE) scroller.scrollTop -= Math.ceil(SPEED * Math.min(1, (top + EDGE - pointerY) / EDGE));
      ghost.style.top = `${pointerY - offsetY}px`;

      // 指の下の移動先（写しは pointer-events:none なので下の要素が取れる）
      // 横位置は一覧の中央で判定する（指が少し左右にずれても移動先が外れないように）
      const box = root.getBoundingClientRect();
      const hit = document.elementFromPoint(box.left + box.width / 2, pointerY);
      const target = hit?.closest('[data-drop]');
      // まとまりの間のすき間や一覧の下では、直前の移動先のままにする
      const next = target && root.contains(target) ? target : over;
      if (next !== over) {
        over?.classList.remove('drop-over');
        over = next;
        const moving = over && over.dataset.drop !== fromKey;
        if (moving) over.classList.add('drop-over');
        if (label) {
          tag.hidden = !moving;
          tag.textContent = moving ? `→ ${label(over.dataset.drop)}` : '';
        }
      }
      // 行の間のどこに置くか（置く場所の線は、下の行の上か、最後の行の下に出す）
      if (over) {
        const rows = rowsOf(over);
        before = rows.find((r) => {
          const b = r.getBoundingClientRect();
          return pointerY < b.top + b.height / 2;
        }) ?? null;
        const line = before ?? rows[rows.length - 1] ?? null;
        if (line !== mark || line?.classList.contains('drop-below') === !!before) {
          mark?.classList.remove('drop-above', 'drop-below');
          mark = line;
          mark?.classList.add(before ? 'drop-above' : 'drop-below');
        }
      }
      frame = requestAnimationFrame(update);
    };
    frame = requestAnimationFrame(update);

    const onMove = (ev) => {
      pointerY = ev.clientY;
      ev.preventDefault();
    };
    const onEnd = (ev) => {
      cancelAnimationFrame(frame);
      h.removeEventListener('pointermove', onMove);
      h.removeEventListener('pointerup', onEnd);
      h.removeEventListener('pointercancel', onEnd);
      ghost.remove();
      item.classList.remove('move-source');
      root.classList.remove('is-moving');
      over?.classList.remove('drop-over');
      mark?.classList.remove('drop-above', 'drop-below');
      if (ev.type !== 'pointerup' || !over) return;
      const changed = over.dataset.drop !== fromKey;
      const rows = rowsOf(over);
      const after = before ? rows[rows.indexOf(before) - 1] ?? null : rows[rows.length - 1] ?? null;
      // 元と同じ場所なら何もしない
      if (!changed && (item.nextElementSibling ?? null) === before) return;
      onDrop(item.dataset.id, over.dataset.drop, { beforeId: before?.dataset.id ?? null, afterId: after?.dataset.id ?? null, changed });
    };
    h.addEventListener('pointermove', onMove, { passive: false });
    h.addEventListener('pointerup', onEnd);
    h.addEventListener('pointercancel', onEnd);
  }
}
