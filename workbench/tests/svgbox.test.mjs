// SVG 内容包围盒：图适配屏幕要靠它把"画布大、内容小"的空白裁掉。
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const { svgSize, svgContentBox } = require('../src/main/svgbox.js');

const here = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(here, '..', '..');

function svg(body, w = 1120, h = 280) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${body}</svg>`;
}

test('尺寸：读 width/height，缺了退回 viewBox', () => {
  assert.deepEqual(svgSize(svg('', 640, 480)), { w: 640, h: 480 });
  const vb = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 300 200"></svg>';
  assert.deepEqual(svgSize(vb), { w: 300, h: 200 });
  assert.equal(svgSize('<svg></svg>'), null);
});

test('内容框：只画左下角一块时裁掉右边空白', () => {
  const box = svgContentBox(svg('<rect x="20" y="40" width="300" height="200" fill="#333"/>'));
  assert.equal(box.source, 'content');
  assert.ok(box.w < 400, `内容宽应该只包住矩形，实际 ${box.w}`);
  assert.ok(box.h < 260);
  assert.ok(box.x <= 20 && box.y <= 40);
});

test('内容框：铺满整幅的背景矩形不算内容', () => {
  const box = svgContentBox(svg(
    '<rect x="0" y="0" width="1120" height="280" fill="#111"/><rect x="20" y="40" width="120" height="60" fill="#333"/>',
  ));
  assert.equal(box.source, 'content');
  assert.ok(box.w < 200, `背景不该撑满内容框，实际 ${box.w}`);
});

test('内容框：defs 里的箭头 marker 不参与', () => {
  const withMarker = svg(
    '<defs><marker id="a"><path d="M0,0 L10,0 L10,10 Z"/></marker></defs><rect x="100" y="100" width="50" height="50"/>',
  );
  const box = svgContentBox(withMarker);
  assert.ok(box.x >= 80, `不该被 marker 拉到左上角，x=${box.x}`);
});

test('内容框：折线 / 圆 / 文本都算进来，文本按字数估宽', () => {
  const body = [
    '<rect x="100" y="100" width="100" height="40"/>',
    '<line x1="200" y1="120" x2="300" y2="120"/>',
    '<circle cx="320" cy="120" r="10"/>',
    '<text x="100" y="90" style="font-size:12px">这一段是标签文字</text>',
  ].join('');
  const box = svgContentBox(svg(body));
  assert.equal(box.source, 'content');
  assert.ok(box.x + box.w >= 330, '圆要算进来');
  assert.ok(box.y <= 90, '文本在矩形上方，框要往上长');
});

test('内容框：曲线路径跳过（不把控制点当坐标）', () => {
  const box = svgContentBox(svg(
    '<rect x="500" y="100" width="40" height="40"/><path d="M0,0 C 900,0 900,280 0,280"/>',
  ));
  assert.ok(box.x >= 450, `曲线不该把框拉到 0，x=${box.x}`);
});

test('内容框：空图 / 太小都退回整幅画布', () => {
  assert.equal(svgContentBox(svg('')).source, 'canvas');
  const tiny = svgContentBox(svg('<rect x="10" y="10" width="2" height="2"/>'));
  assert.equal(tiny.source, 'canvas', '内容不到画布的 0.5% 就当没量到，别放大成马赛克');
  assert.deepEqual(svgContentBox('not svg at all'), { x: 0, y: 0, w: 0, h: 0, source: 'canvas' });
});

test('内容框：gen_flow 真产的流程图能量出内容（整幅基本占满）', () => {
  // 用测试里现生成的一份真 SVG
  const { execFileSync } = require('node:child_process');
  const out = path.join(fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'lw-box-')), 'flow.svg');
  execFileSync('python', [path.join(repoRoot, 'scripts', 'gen_flow.py'), path.join(repoRoot, 'tests', 'fixtures', 'L01_Level.json'), '--out', out], { stdio: 'ignore' });
  const text = fs.readFileSync(out, 'utf8');
  const size = svgSize(text);
  const box = svgContentBox(text);
  assert.ok(size.w > 0 && size.h > 0);
  assert.equal(box.source, 'content');
  assert.ok(box.w >= size.w * 0.3, `流程图应该占满相当宽度：${box.w}/${size.w}`);
});
