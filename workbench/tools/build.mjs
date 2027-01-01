// 构建：渲染层打包成单文件 bundle.js，并生成浏览器预览页（无 Electron 也能看 2D/3D）。
import { build } from 'esbuild';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const renderer = path.join(root, 'src', 'renderer');
const outfile = path.join(renderer, 'bundle.js');

// 山体部件数据（构建期重新生成，幂等）：从 model-library/mountain/ 打成一份可直接内联的 JSON。
const mountainLib = path.join(root, '..', 'model-library', 'mountain');
const mountainPartsPath = path.join(root, 'src', 'shared', 'mountain-parts.json');
const mountainCatalog = JSON.parse(fs.readFileSync(path.join(mountainLib, 'catalog.json'), 'utf8'));
const mountainParts = {};
const mountainEntries = (Array.isArray(mountainCatalog.entries) ? mountainCatalog.entries : [])
  .filter((item) => item && typeof item.id === 'string' && item.id && item.files && item.files.mesh)
  .slice()
  .sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
for (const entry of mountainEntries) {
  const mesh = JSON.parse(fs.readFileSync(path.join(mountainLib, entry.files.mesh), 'utf8'));
  mountainParts[entry.id] = {
    id: entry.id,
    family: entry.family,
    height: entry.height,
    base: entry.base,
    v: mesh.v,
    t: mesh.t,
  };
}
fs.writeFileSync(mountainPartsPath, JSON.stringify(mountainParts), 'utf8');
console.log(`mountain-parts.json  ${Object.keys(mountainParts).length} 件`);

await build({
  entryPoints: [path.join(renderer, 'main.js')],
  bundle: true,
  outfile,
  format: 'iife',
  platform: 'browser',
  target: 'chrome120',
  charset: 'utf8',
  logLevel: 'warning',
});

const previewDir = path.join(root, 'preview');
fs.mkdirSync(previewDir, { recursive: true });
fs.copyFileSync(outfile, path.join(previewDir, 'bundle.js'));
fs.copyFileSync(path.join(renderer, 'style.css'), path.join(previewDir, 'style.css'));

const fixturePath = path.join(root, '..', 'tests', 'fixtures', 'L01_Level.json');
const fixture = fs.existsSync(fixturePath) ? fs.readFileSync(fixturePath, 'utf8') : 'null';
const html = fs.readFileSync(path.join(renderer, 'index.html'), 'utf8');
fs.writeFileSync(
  path.join(previewDir, 'index.html'),
  html.replace(
    '<script src="bundle.js"></script>',
    `<script>window.__LW_PREVIEW__ = ${fixture};</script>\n<script src="bundle.js"></script>`,
  ),
  'utf8',
);

const sizeKb = Math.round(fs.statSync(outfile).size / 1024);
console.log(`bundle.js  ${sizeKb} KB`);
console.log(`preview/    index.html + bundle.js + style.css`);
