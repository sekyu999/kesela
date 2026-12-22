import test from 'node:test';
import assert from 'node:assert/strict';
import { donutSegments, fixedGroup, segmentLabel, segmentPath, DONUT, FIXED_KEY } from '../js/domain/donut.js';

const row = (key, ratio, extra = {}) => ({ key, name: key, amount: ratio * 1000, ratio, children: [], ...extra });

test('円グラフ：グループの内側と外側がそろい、固定費は最後の1グループ', () => {
  const rows = [
    row('fx:1', 0.4, { fixedCostId: '1' }),
    row('g:1', 0.3, { children: [row('c:1', 0.1), row('c:2', 0.2)] }),
    row('c:3', 0.2),
    row('fx:2', 0.1, { fixedCostId: '2' }),
  ];
  const segs = donutSegments(rows, fixedGroup(rows, '固定費'));
  assert.deepEqual(segs.map((s) => s.key), ['g:1', 'c:1', 'c:2', 'c:3', FIXED_KEY, 'fx:1', 'fx:2']);
  const by = Object.fromEntries(segs.map((s) => [s.key, s]));
  assert.equal(by['c:1'].a0, by['g:1'].a0);
  assert.ok(Math.abs(by['c:2'].a1 - by['g:1'].a1) < 1e-9);
  assert.ok(Math.abs(by[FIXED_KEY].a1 - Math.PI * 2) < 1e-9);
  assert.deepEqual([by['c:3'].r0, by['c:3'].r1], [DONUT.hole, DONUT.outer]); // グループなしは両方の輪にまたがる
  assert.equal(fixedGroup([row('c:3', 1)], '固定費'), null);
});

test('円グラフの文字：広ければ名前と割合、狭ければ名前だけ、入らなければ出さない', () => {
  const seg = (span, name = '日用品') => ({ name, ratio: span / (Math.PI * 2), r0: DONUT.split, r1: DONUT.outer, a0: 1, a1: 1 + span });
  assert.equal(segmentLabel(seg(1.5)).lines.length, 2);
  assert.equal(segmentLabel(seg(0.36)).lines.length, 1);
  assert.equal(segmentLabel(seg(0.05)), null);
  assert.equal(segmentLabel(seg(0.6, 'とても長い名前のカテゴリです')), null);
  // 内側の輪は狭いので、4文字の名前は2行に折る
  assert.deepEqual(segmentLabel({ ...seg(1.2, '交際関係'), r0: DONUT.hole, r1: DONUT.split, a0: 1 }).lines.slice(0, 2).join(''), '交際関係');
  assert.ok(segmentLabel(seg(Math.PI * 2)));
  assert.doesNotMatch(segmentPath(seg(Math.PI * 2)), /NaN/);
});
