// 六档怪物的 3D 变换：三轴移动、只绕竖直轴旋转（仅改朝向）、不可缩放；模型随朝向转动。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const MAIN = readFileSync(new URL('../src/renderer/main.js', import.meta.url), 'utf8');
const VIEW3D = readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');

test('能力：全选六档怪物时开放移动 / 旋转，关闭缩放', () => {
  assert.match(MAIN, /const monsterOnly = units\.length > 0/);
  assert.match(MAIN, /const canRotate = monsterOnly \|\| rotate;/);
  assert.match(MAIN, /const canScale = !monsterOnly && scale;/);
  assert.match(MAIN, /return \{ move: units\.length > 0, rotate: canRotate, scale: canScale, monsterOnly/);
  assert.match(MAIN, /monsterOnly: info\.monsterOnly/);
  assert.match(MAIN, /怪物的大小由体型档位决定，不能用坐标轴缩放/);
});

test('3D 手柄：怪物只画一个竖直轴方向环；其余旋转轴不显示', () => {
  assert.match(VIEW3D, /if \(tfCaps\.monsterOnly && tfMode === 'rotate' && h\.axis !== 2\)/);
  assert.match(VIEW3D, /class: `tf-handle tf-\$\{mode\}-\$\{kind\} tf-axis-/);
  assert.match(VIEW3D, /title\.textContent = tfCaps\.monsterOnly \? '绕竖直轴旋转（朝向）'/);
  assert.match(VIEW3D, /tfCaps\.monsterOnly \? `朝向 \$\{fmt\(angle, 1\)\}°`/);
  assert.match(VIEW3D, /monsterOnly: Boolean\(raw\.monsterOnly\)/);
});

test('旋转落数据：每只怪物绕自己的竖轴改 facing，多选不移动位置', () => {
  assert.match(MAIN, /edit\.items = units\.map\(\(unit\) => \{[\s\S]{0,160}kind: 'monster', id: unit\.id, facing: markerFacingOf\(marker\) \|\| 0/);
  assert.match(MAIN, /if \(gizmoEdit\.monsterOnly\) \{[\s\S]{0,360}setMarkerRotation\(marker, \(Number\(item\.facing\) \|\| 0\) \+ angle\)/);
  assert.match(MAIN, /const next = setMarkerRotation\(marker, \(Number\(item\.facing\) \|\| 0\) \+ angle\);/);
});

test('外观：怪物模型与地面白色朝向箭头都按 facing 转向', () => {
  assert.match(VIEW3D, /if \(isMonster\) group\.rotation\.y = \(markerFacingOf\(marker\) \|\| 0\) \* Math\.PI \/ 180;/);
  assert.match(VIEW3D, /const facing = markerFacingOf\(marker\);\s*if \(facing != null\) addFacingArrow\(marker/);
});
