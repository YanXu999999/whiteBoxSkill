import assert from 'node:assert/strict';
import fs from 'node:fs';
import test from 'node:test';
import * as THREE from 'three';
import {
  createMonsterModel, createTriggerSummonModel, MONSTER_MODEL_MATERIAL_SLOTS,
} from '../src/renderer/monster-models.js';

const TIERS = ['weak', 'normal', 'strong', 'elite', 'boss', 'core_boss'];

function meshNames(group) {
  const names = [];
  group.traverse((object) => { if (object.isMesh && object.name) names.push(object.name); });
  return names;
}

test('六档模型：全高统一 1.8 米，识别件按确认稿存在', () => {
  const required = {
    weak: ['凝胶身体', '大眼白', '小嘴', '短触手'],
    normal: ['大尖耳', '鼻梁', '鼻尖', '木棒柄', '木棒头', '破腰布'],
    strong: ['宽方躯干', '下獠牙', '铁肩甲', '大锤头'],
    elite: ['长披风', '红眼', '头盔单角', '长刀刀身'],
    boss: ['独眼眼白', '双角', '巨斧双刃'],
    core_boss: ['翼膜', '长尾', '胸口核心', '龙角', '前肢', '后肢'],
  };
  for (const tier of TIERS) {
    const group = createMonsterModel(tier);
    assert.ok(group, tier + ' 应有标准模型');
    group.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(group);
    assert.ok(Math.abs((box.max.y - box.min.y) - 1.8) < 0.002, tier + ' 标准全高应为 1.8m');
    const names = meshNames(group);
    for (const name of required[tier]) {
      assert.ok(names.some((item) => item.includes(name)), tier + ' 缺少已确认识别件：' + name);
    }
  }
  assert.equal(createMonsterModel('unknown'), null);
  assert.deepEqual(MONSTER_MODEL_MATERIAL_SLOTS, ['Body', 'Cloth', 'Metal', 'Eye', 'Core']);
});

test('触发召唤点：贴地石盘 + 双三角六芒星 + 中心晶核', () => {
  const group = createTriggerSummonModel();
  assert.ok(group);
  group.updateMatrixWorld(true);
  const box = new THREE.Box3().setFromObject(group);
  const size = box.getSize(new THREE.Vector3());
  assert.ok(Math.abs(size.x - 1.21) < 0.03 && Math.abs(size.z - 1.21) < 0.03, '石盘外径约 1.2m');
  assert.ok(size.y > 0.3 && size.y < 0.55, '晶核最高点约 0.4m，不能做得过高');
  const names = meshNames(group);
  assert.ok(names.includes('石盘面'));
  assert.ok(names.includes('中心晶核'));
  assert.equal(names.filter((name) => name === '六芒星金线').length, 6, '六芒星是两枚三角形，共 6 条金线');
  let lights = 0;
  group.traverse((object) => { if (object.isLight) lights += 1; });
  assert.equal(lights, 0, '模型不额外带场景照明灯');
});

test('3D 状态标签使用独立胶囊纹理，不改引导文字牌', () => {
  const source = fs.readFileSync(new URL('../src/renderer/view3d.js', import.meta.url), 'utf8');
  assert.match(source, /function monsterStatusTexture\(text, summoned\)/);
  assert.match(source, /function monsterStatusSprite\(text, summoned, scale = 1\)/);
  assert.match(source, /monsterStatusSprite\(label, marker\.summoned, Math\.max\(0\.8, Math\.min\(4\.2, h \* 0\.24\)\)\)/);
  assert.match(source, /ctx\.strokeStyle = border/);
  assert.match(source, /ctx\.fillStyle = part === '召' && summoned \? gold : fg/);
  assert.match(source, /const gold = ink\('summon'\) \|\| ink\('accent'\) \|\| ink\('fg'\) \|\| ''/);
});
