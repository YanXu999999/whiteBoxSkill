// 六档怪物的白盒低模 + 触发召唤点的六芒星（2D / 3D 不依赖贴图）。
// 造型按 2026-12-28 确认的美术效果图实现；造型口径：
// - 六种标准模型统一 1.8m 高（pivot 在脚底），实际大小再由体型档等比缩放；
// - 只用基础几何体、纯色块；轮廓 / 识别件可区分；无贴图、不做正式美术资产；
// - 触发召唤点是贴地石盘 + 双三角金线六芒星 + 中心晶核。
// 这里只负责“看起来是什么”，不写任何战斗逻辑。
import * as THREE from 'three';

const BASE_HEIGHT = 1.8;
const PI = Math.PI;

function std(color, opts = {}) {
  return new THREE.MeshStandardMaterial({
    color: new THREE.Color(color),
    roughness: opts.roughness ?? 0.68,
    metalness: opts.metalness ?? 0.0,
    flatShading: opts.flat ?? true,
    emissive: new THREE.Color(opts.emissive || '#000000'),
    emissiveIntensity: opts.emissiveIntensity ?? 0,
    side: opts.side ?? THREE.FrontSide,
    transparent: opts.opacity != null && opts.opacity < 1,
    opacity: opts.opacity ?? 1,
    depthWrite: opts.opacity == null || opts.opacity >= 1,
  });
}

function grp(name) {
  const group = new THREE.Group();
  group.name = name;
  return group;
}

function put(parent, geometry, material, opts = {}) {
  const mesh = new THREE.Mesh(geometry, material);
  if (opts.p) mesh.position.set(...opts.p);
  if (opts.r) mesh.rotation.set(...opts.r);
  if (opts.s) mesh.scale.set(...(Array.isArray(opts.s) ? opts.s : [opts.s, opts.s, opts.s]));
  if (opts.name) mesh.name = opts.name;
  mesh.userData.monsterPart = true;
  parent.add(mesh);
  return mesh;
}

function ball(parent, radius, material, opts = {}) {
  return put(parent, new THREE.SphereGeometry(radius, opts.segs ?? 12, opts.rings ?? 8), material, opts);
}

function box(parent, size, material, opts = {}) {
  return put(parent, new THREE.BoxGeometry(size[0], size[1], size[2]), material, opts);
}

function limb(parent, a, b, r0, r1, material, segs = 7, opts = {}) {
  const start = new THREE.Vector3(...a);
  const end = new THREE.Vector3(...b);
  const delta = end.clone().sub(start);
  const length = delta.length();
  const mesh = new THREE.Mesh(new THREE.CylinderGeometry(r1, r0, length, segs, 1, false), material);
  mesh.position.copy(start).addScaledVector(delta, 0.5);
  mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), delta.clone().normalize());
  if (opts.name) mesh.name = opts.name;
  mesh.userData.monsterPart = true;
  parent.add(mesh);
  return mesh;
}

function extrudeGeo(points, depth, bevel = 0) {
  const shape = new THREE.Shape(points.map(([u, v]) => new THREE.Vector2(u, v)));
  const geometry = new THREE.ExtrudeGeometry(shape, {
    depth,
    bevelEnabled: bevel > 0,
    bevelSegments: 1,
    steps: 1,
    bevelSize: bevel,
    bevelThickness: bevel,
    curveSegments: 1,
  });
  geometry.translate(0, 0, -depth / 2);
  return geometry;
}

function normalizeHeight(group) {
  group.updateMatrixWorld(true);
  const bounds = new THREE.Box3().setFromObject(group);
  const height = Math.max(0.001, bounds.max.y - bounds.min.y);
  const scale = BASE_HEIGHT / height;
  group.scale.multiplyScalar(scale);
  group.position.y -= bounds.min.y * scale;
  group.userData.baseHeight = BASE_HEIGHT;
  group.traverse((object) => {
    if (!object.isMesh) return;
    object.castShadow = true;
    object.receiveShadow = false;
    object.frustumCulled = false;
  });
  return group;
}

// ---------------------------------------------------------------------------
// 弱敌：小史莱姆
// ---------------------------------------------------------------------------
function buildSlime() {
  const g = grp('weak_slime');
  const body = std('#9ED8A6', { roughness: 0.3, flat: false, emissive: '#1C3B24', emissiveIntensity: 0.16 });
  const bodyDark = std('#79BE8E', { roughness: 0.38, flat: false });
  const bodyLight = std('#B8EDC0', { roughness: 0.28, flat: false });
  const ink = std('#20372A', { roughness: 0.35, flat: false });
  const eyeWhite = std('#FFF9E8', { roughness: 0.18, flat: false, emissive: '#FFF1CC', emissiveIntensity: 0.12 });
  const cheek = std('#E3A6AD', { roughness: 0.45, flat: false, opacity: 0.72 });

  const profile = [
    [0.0, 0.02], [0.44, 0.02], [0.62, 0.10], [0.73, 0.27], [0.76, 0.46],
    [0.71, 0.65], [0.60, 0.80], [0.44, 0.92], [0.28, 1.01], [0.16, 1.09],
    [0.085, 1.17], [0.045, 1.24], [0.0, 1.31],
  ];
  const bodyGeo = new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0001), y)), 24);
  put(g, bodyGeo, body, { name: '凝胶身体' });

  // 底部三条短触手：从身体下沿向前露出，避免被凝胶主体完全盖住。
  for (const ang of [-0.56, 0, 0.56]) {
    const sx = Math.cos(ang) * 0.43;
    const sz = Math.sin(ang) * 0.43;
    const ex = Math.cos(ang) * 0.62;
    const ez = Math.sin(ang) * 0.62;
    limb(g, [sx, 0.028, sz], [ex, 0.16, ez], 0.08, 0.12, bodyDark, 9, { name: '短触手' });
    ball(g, 0.088, bodyDark, { p: [ex, 0.115, ez], s: [1.05, 0.72, 1.05], segs: 10, rings: 7, name: '触手尖' });
  }
  for (const side of [-1, 1]) {
    // 大眼白、瞳孔、高光
    const z = side * 0.245;
    ball(g, 0.158, eyeWhite, { p: [0.615, 0.70, z], s: [0.67, 1, 1], segs: 18, rings: 12, name: '大眼白' });
    ball(g, 0.076, ink, { p: [0.716, 0.695, z * 0.94], s: [0.45, 1, 1], segs: 14, rings: 9, name: '瞳孔' });
    ball(g, 0.023, eyeWhite, { p: [0.746, 0.732, z * 0.94 - 0.022], segs: 10, rings: 7 });
    // 腮红
    ball(g, 0.05, cheek, { p: [0.66, 0.52, side * 0.38], s: [0.28, 0.65, 1], segs: 12, rings: 8 });
  }
  // 小嘴：下弯的月牙形弧线
  put(g, new THREE.TorusGeometry(0.095, 0.019, 6, 16, PI), ink, {
    p: [0.746, 0.535, 0], r: [0, PI / 2, PI], s: [1, 0.8, 1], name: '小嘴',
  });
  return normalizeHeight(g);
}

// ---------------------------------------------------------------------------
// 普通：哥布林步兵
// ---------------------------------------------------------------------------
function buildGoblin() {
  const g = grp('normal_goblin');
  const skin = std('#6FA35A', { roughness: 0.62 });
  const skinDark = std('#4C7C46', { roughness: 0.64 });
  const skinLight = std('#84B86B', { roughness: 0.6 });
  const cloth = std('#8A6844', { roughness: 0.78 });
  const clothDark = std('#5F472F', { roughness: 0.82 });
  const wood = std('#8C633D', { roughness: 0.75 });
  const woodDark = std('#5E422A', { roughness: 0.8 });
  const eye = std('#F4DC51', { roughness: 0.25, emissive: '#F4DC51', emissiveIntensity: 0.18 });
  const ink = std('#142019', { roughness: 0.35 });
  const tooth = std('#EFE1B7', { roughness: 0.4 });

  // 短腿与脚
  for (const side of [-1, 1]) {
    const z = side * 0.22;
    limb(g, [-0.02, 0.64, z], [0.08, 0.36, z * 1.06], 0.115, 0.09, skin, 7, { name: '腿' });
    limb(g, [0.08, 0.36, z * 1.06], [0.13, 0.10, z * 1.08], 0.09, 0.078, skinDark, 7, { name: '小腿' });
    box(g, [0.30, 0.11, 0.21], skinDark, { p: [0.18, 0.06, z * 1.08], r: [0, 0, -0.03], name: '脚' });
  }
  // 破腰布
  const skirt = new THREE.CylinderGeometry(0.28, 0.40, 0.34, 8, 1, false);
  put(g, skirt, cloth, { p: [-0.015, 0.70, 0], s: [0.95, 1, 0.92], r: [0, 0.15, 0.02], name: '破腰布' });
  // 一条斜挂在腰间的暗色布带
  put(g, new THREE.TorusGeometry(0.325, 0.035, 5, 12), clothDark, { p: [-0.015, 0.84, 0], r: [PI / 2, 0, 0], s: [0.95, 1, 0.9], name: '腰带' });
  // 驼背躯干
  ball(g, 0.42, skin, { p: [-0.045, 0.99, 0], s: [0.78, 1.05, 0.83], r: [0, 0, -0.20], name: '驼背躯干' });
  // 胸腹浅色块
  ball(g, 0.27, skinLight, { p: [0.215, 0.91, 0], s: [0.55, 0.85, 0.8], r: [0, 0, -0.2], name: '腹部' });
  // 双臂
  limb(g, [0.02, 1.10, 0.32], [0.21, 0.91, 0.44], 0.10, 0.083, skin, 7, { name: '上臂' });
  limb(g, [0.21, 0.91, 0.44], [0.36, 0.77, 0.50], 0.083, 0.068, skinDark, 7, { name: '前臂' });
  ball(g, 0.085, skin, { p: [0.37, 0.76, 0.50], segs: 9, rings: 7, name: '握棒手' });
  limb(g, [-0.04, 1.09, -0.33], [0.01, 0.92, -0.45], 0.098, 0.08, skin, 7, { name: '上臂' });
  limb(g, [0.01, 0.92, -0.45], [0.17, 0.75, -0.47], 0.08, 0.065, skinDark, 7, { name: '前臂' });
  ball(g, 0.083, skin, { p: [0.18, 0.73, -0.47], segs: 9, rings: 7, name: '手' });
  // 木棒：柄 + 两节粗细变化的棒头
  limb(g, [0.37, 0.78, 0.50], [0.50, 1.38, 0.56], 0.045, 0.078, wood, 7, { name: '木棒柄' });
  limb(g, [0.49, 1.34, 0.555], [0.555, 1.55, 0.575], 0.078, 0.125, wood, 8, { name: '木棒头' });
  ball(g, 0.135, wood, { p: [0.56, 1.58, 0.578], s: [1.05, 0.9, 1.05], segs: 10, rings: 7, name: '木棒头' });
  put(g, new THREE.TorusGeometry(0.058, 0.017, 5, 10), woodDark, { p: [0.415, 0.98, 0.515], r: [0.1, 0.1, -0.32], name: '握把缠带' });
  // 球头
  ball(g, 0.35, skin, { p: [0.19, 1.40, 0], s: [0.94, 0.97, 0.96], segs: 16, rings: 11, name: '头' });
  // 大尖耳：外耳 + 内耳
  for (const side of [-1, 1]) {
    limb(g, [0.08, 1.46, side * 0.27], [-0.11, 1.75, side * 0.78], 0.135, 0.012, skin, 6, { name: '大尖耳' });
    limb(g, [0.155, 1.45, side * 0.31], [0.035, 1.66, side * 0.64], 0.067, 0.006, skinDark, 6, { name: '耳内' });
  }
  // 大鼻：两段向前突出
  limb(g, [0.43, 1.39, 0], [0.64, 1.32, 0], 0.12, 0.088, skinDark, 7, { name: '鼻梁' });
  limb(g, [0.64, 1.32, 0], [0.86, 1.265, 0], 0.088, 0.018, skin, 7, { name: '鼻尖' });
  // 眼睛 + 坏笑的压眉
  for (const side of [-1, 1]) {
    const z = side * 0.115;
    ball(g, 0.065, eye, { p: [0.466, 1.48, z], s: [0.8, 1, 1], segs: 12, rings: 8, name: '黄眼' });
    ball(g, 0.027, ink, { p: [0.512, 1.48, z], s: [0.55, 1, 1], segs: 10, rings: 7, name: '瞳孔' });
    limb(g, [0.395, 1.555, side * 0.20], [0.485, 1.515, side * 0.055], 0.049, 0.03, skinDark, 6, { name: '压眉' });
  }
  // 下颌与嘴
  ball(g, 0.15, skinLight, { p: [0.36, 1.255, 0], s: [0.62, 0.45, 0.86], segs: 10, rings: 7, name: '下颌' });
  put(g, new THREE.TorusGeometry(0.085, 0.014, 5, 12, PI), ink, { p: [0.456, 1.285, 0], r: [0, PI / 2, PI], s: [1, 0.7, 1], name: '嘴' });
  for (const side of [-1, 1]) {
    limb(g, [0.445, 1.30, side * 0.065], [0.47, 1.395, side * 0.075], 0.027, 0.004, tooth, 5, { name: '小牙' });
  }
  return normalizeHeight(g);
}

// ---------------------------------------------------------------------------
// 强敌：兽人重锤兵
// ---------------------------------------------------------------------------
function buildOrc() {
  const g = grp('strong_orc');
  const skin = std('#4F6B3A', { roughness: 0.66 });
  const skinLight = std('#64834B', { roughness: 0.64 });
  const skinDark = std('#344B2D', { roughness: 0.68 });
  const iron = std('#707984', { roughness: 0.36, metalness: 0.58 });
  const ironDark = std('#404852', { roughness: 0.42, metalness: 0.55 });
  const ironLight = std('#89929D', { roughness: 0.32, metalness: 0.62 });
  const leather = std('#4D3A2A', { roughness: 0.82 });
  const brass = std('#B89556', { roughness: 0.36, metalness: 0.7 });
  const wood = std('#785233', { roughness: 0.78 });
  const ivory = std('#E9DAB3', { roughness: 0.4 });
  const ink = std('#131813', { roughness: 0.3 });

  // 短粗腿
  for (const side of [-1, 1]) {
    const z = side * 0.28;
    limb(g, [-0.01, 0.64, z], [0.02, 0.34, z * 1.05], 0.205, 0.175, skin, 8, { name: '短粗腿' });
    limb(g, [0.02, 0.34, z * 1.05], [0.035, 0.12, z * 1.06], 0.175, 0.16, skinDark, 8, { name: '小腿' });
    box(g, [0.45, 0.16, 0.31], ironDark, { p: [0.075, 0.085, z * 1.06], r: [0, 0, -0.02], name: '铁靴' });
  }
  // 宽方躯干（上宽下窄的八边桶形）
  const torsoProfile = [
    [0.0, 0.58], [0.34, 0.58], [0.46, 0.68], [0.54, 0.9], [0.58, 1.15],
    [0.57, 1.34], [0.48, 1.45], [0.3, 1.52], [0.0, 1.52],
  ];
  const torsoGeo = new THREE.LatheGeometry(torsoProfile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0001), y)), 8);
  put(g, torsoGeo, skin, { s: [0.82, 1, 1.16], name: '宽方躯干' });
  // 胸腹浅色面，增加体积感
  ball(g, 0.30, skinLight, { p: [0.32, 1.13, 0], s: [0.65, 1.1, 1.14], segs: 10, rings: 8, name: '胸肌' });
  // 腰带与带扣
  put(g, new THREE.TorusGeometry(0.565, 0.075, 6, 16), leather, {
    p: [0, 0.79, 0], r: [PI / 2, 0, 0], s: [0.82, 1, 1.16], name: '腰带',
  });
  ball(g, 0.115, brass, { p: [0.485, 0.79, 0], s: [0.32, 1, 0.92], segs: 8, rings: 6, name: '带扣' });
  // 小头
  ball(g, 0.295, skin, { p: [0.20, 1.57, 0], s: [0.95, 1, 1.0], segs: 12, rings: 8, name: '小头' });
  for (const side of [-1, 1]) {
    const z = side * 0.12;
    ball(g, 0.038, ink, { p: [0.457, 1.625, z], s: [0.6, 1, 1], segs: 9, rings: 6, name: '眼' });
    // 沉重下压的眉骨
    limb(g, [0.36, 1.705, side * 0.22], [0.465, 1.655, side * 0.035], 0.07, 0.04, skinDark, 6, { name: '眉骨' });
    // 下獠牙
    limb(g, [0.395, 1.43, side * 0.155], [0.475, 1.62, side * 0.205], 0.075, 0.012, ivory, 6, { name: '下獠牙' });
    // 小尖耳
    limb(g, [0.17, 1.62, side * 0.27], [0.105, 1.70, side * 0.39], 0.085, 0.008, skinDark, 5, { name: '小尖耳' });
  }
  // 嘴与下颌
  ball(g, 0.2, skinDark, { p: [0.30, 1.47, 0], s: [0.72, 0.45, 0.88], segs: 10, rings: 7, name: '下颌' });
  box(g, [0.03, 0.03, 0.26], ink, { p: [0.465, 1.48, 0], r: [0, 0, -0.05], name: '嘴线' });
  // 铁肩甲：下层大圆顶 + 上层小圆顶
  for (const side of [-1, 1]) {
    const z = side * 0.665;
    ball(g, 0.355, ironDark, { p: [0.01, 1.45, z], s: [1.0, 0.62, 1.0], segs: 12, rings: 7, name: '铁肩甲' });
    ball(g, 0.29, iron, { p: [0.035, 1.545, z * 0.97], s: [0.93, 0.45, 0.93], segs: 10, rings: 6, name: '铁肩甲上层' });
    ball(g, 0.05, brass, { p: [0.105, 1.57, z * 1.04], s: [1, 1, 1], segs: 8, rings: 6, name: '铆钉' });
  }
  // 双臂：一条向下握柄，一条横过胸前握柄
  limb(g, [0.02, 1.38, 0.58], [0.21, 1.11, 0.67], 0.2, 0.18, skin, 8, { name: '粗臂' });
  limb(g, [0.21, 1.11, 0.67], [0.17, 0.99, 0.61], 0.18, 0.155, skinDark, 8, { name: '前臂' });
  ball(g, 0.175, skin, { p: [0.16, 0.965, 0.60], segs: 10, rings: 7, name: '握锤手' });
  limb(g, [0.02, 1.37, -0.57], [0.32, 1.16, -0.18], 0.195, 0.175, skin, 8, { name: '横臂' });
  limb(g, [0.32, 1.16, -0.18], [0.035, 1.235, 0.57], 0.175, 0.15, skinDark, 8, { name: '前臂' });
  ball(g, 0.17, skin, { p: [0.02, 1.24, 0.60], segs: 10, rings: 7, name: '握锤手' });
  // 铁腕带
  limb(g, [0.205, 1.08, 0.665], [0.185, 1.02, 0.63], 0.185, 0.175, ironDark, 8, { name: '铁腕带' });
  // 双手大锤：斜靠肩头，锤头横跨在肩后上方
  limb(g, [0.18, 0.56, 0.585], [-0.17, 1.69, 0.63], 0.062, 0.073, wood, 7, { name: '大锤柄' });
  for (const t of [0.28, 0.45]) {
    const x = 0.18 + (-0.17 - 0.18) * t;
    const y = 0.56 + (1.69 - 0.56) * t;
    const z = 0.585 + (0.63 - 0.585) * t;
    limb(g, [x + 0.021, y - 0.032, z], [x - 0.018, y + 0.03, z], 0.071, 0.074, leather, 7, { name: '缠带' });
  }
  // 锤头：削角的八角形铁块
  const c = 0.075;
  const hw = 0.24;
  const hh = 0.19;
  const octo = [
    [-hw + c, -hh], [hw - c, -hh], [hw, -hh + c], [hw, hh - c],
    [hw - c, hh], [-hw + c, hh], [-hw, hh - c], [-hw, -hh + c],
  ];
  const hammerHead = extrudeGeo(octo, 0.84, 0.025);
  put(g, hammerHead, iron, { p: [-0.17, 1.72, 0.63], r: [0, 0, -0.05], name: '大锤头' });
  for (const z of [-0.33, 0.33]) {
    const band = extrudeGeo([[-hw - 0.012, -hh - 0.008], [hw + 0.012, -hh - 0.008], [hw + 0.012, hh + 0.008], [-hw - 0.012, hh + 0.008]], 0.085, 0.016);
    put(g, band, ironDark, { p: [-0.17, 1.72, 0.63 + z], r: [0, 0, -0.05], name: '锤头铁箍' });
  }
  // 锤头中央的小方形饰块
  const diamond = extrudeGeo([[-0.08, 0], [0, -0.095], [0.08, 0], [0, 0.095]], 0.07, 0.01);
  put(g, diamond, brass, { p: [-0.17, 1.72, 0.63 + 0.43], r: [0, 0, -0.05], name: '锤头饰块' });
  return normalizeHeight(g);
}

// ---------------------------------------------------------------------------
// 精英：黑骑士
// ---------------------------------------------------------------------------
function buildKnight() {
  const g = grp('elite_knight');
  const armor = std('#2E2438', { roughness: 0.42, metalness: 0.45 });
  const armorLight = std('#473A58', { roughness: 0.4, metalness: 0.48 });
  const armorDark = std('#1E1729', { roughness: 0.48, metalness: 0.4 });
  const steel = std('#8D96A3', { roughness: 0.28, metalness: 0.66 });
  const steelDark = std('#5A556A', { roughness: 0.34, metalness: 0.6 });
  const cape = std('#A7333D', { roughness: 0.82, side: THREE.DoubleSide });
  const capeInner = std('#721E2A', { roughness: 0.86, side: THREE.DoubleSide });
  const leather = std('#2B1D23', { roughness: 0.82 });
  const redEye = std('#FF4D57', { roughness: 0.18, emissive: '#FF2F3D', emissiveIntensity: 2.4 });
  const horn = std('#7F748E', { roughness: 0.38, metalness: 0.4 });

  // 披风：外层亮红 + 内层暗红，背后垂下并向下展开，底边破碎
  const capeOutline = [
    [-0.29, 1.47], [0.29, 1.47], [0.44, 1.10], [0.55, 0.62], [0.64, 0.22],
    [0.45, 0.34], [0.35, 0.08], [0.18, 0.31], [0.015, 0.02], [-0.15, 0.30],
    [-0.32, 0.10], [-0.44, 0.36], [-0.62, 0.24], [-0.51, 0.66], [-0.40, 1.10],
  ];
  const capeGeo = extrudeGeo(capeOutline, 0.045, 0.012);
  put(g, capeGeo, capeInner, { p: [-0.43, 0, 0.015], r: [0, PI / 2, 0.035], name: '披风内层' });
  put(g, capeGeo, cape, { p: [-0.37, 0.015, 0], r: [0, PI / 2, 0.018], s: [0.94, 0.95, 1], name: '长披风' });
  // 披风扣
  for (const side of [-1, 1]) ball(g, 0.055, steel, { p: [0.03, 1.43, side * 0.265], s: [1, 1, 1], segs: 8, rings: 6, name: '披风扣' });

  // 高瘦板甲躯干
  const profile = [
    [0.0, 0.80], [0.19, 0.80], [0.23, 0.9], [0.29, 1.16], [0.30, 1.32],
    [0.24, 1.39], [0.0, 1.39],
  ];
  put(g, new THREE.LatheGeometry(profile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0001), y)), 8), armor, {
    s: [0.82, 1, 1], name: '高瘦躯干甲',
  });
  // 胸甲亮面：胸前一块略浅的板甲，做出体积。
  ball(g, 0.235, armorLight, { p: [0.165, 1.17, 0], s: [0.55, 1.1, 0.82], segs: 10, rings: 7, name: '胸甲亮面' });
  // 腰带与裙甲
  put(g, new THREE.TorusGeometry(0.225, 0.048, 5, 12), steelDark, { p: [0, 0.83, 0], r: [PI / 2, 0, 0], s: [0.85, 1, 1], name: '腰带' });
  for (const side of [-1, 1]) {
    box(g, [0.22, 0.34, 0.13], armorDark, { p: [0.09, 0.67, side * 0.16], r: [0.08, 0, -0.1], name: '裙甲' });
  }
  // 细长双腿 + 铁靴 + 膝甲
  for (const side of [-1, 1]) {
    const z = side * 0.165;
    limb(g, [0.0, 0.82, z], [0.055, 0.47, z * 1.08], 0.105, 0.085, armorDark, 7, { name: '腿甲' });
    limb(g, [0.055, 0.47, z * 1.08], [0.035, 0.12, z * 1.08], 0.085, 0.078, armor, 7, { name: '胫甲' });
    ball(g, 0.09, steelDark, { p: [0.09, 0.48, z * 1.09], s: [1.05, 0.9, 1], segs: 8, rings: 6, name: '膝甲' });
    box(g, [0.29, 0.12, 0.19], armorDark, { p: [0.11, 0.06, z * 1.08], name: '铁靴' });
    // 靴尖
    limb(g, [0.24, 0.075, z * 1.08], [0.33, 0.06, z * 1.08], 0.065, 0.02, steelDark, 6, { name: '靴尖' });
  }
  // 细长双臂
  limb(g, [0.01, 1.30, 0.355], [0.10, 1.05, 0.40], 0.09, 0.078, armor, 7, { name: '臂甲' });
  limb(g, [0.10, 1.05, 0.40], [0.21, 0.86, 0.42], 0.078, 0.07, armorDark, 7, { name: '臂甲' });
  ball(g, 0.095, armorLight, { p: [0.22, 0.84, 0.42], segs: 8, rings: 6, name: '持刀手甲' });
  limb(g, [-0.01, 1.30, -0.35], [0.03, 1.04, -0.42], 0.09, 0.078, armor, 7, { name: '臂甲' });
  limb(g, [0.03, 1.04, -0.42], [0.14, 0.82, -0.43], 0.078, 0.07, armorDark, 7, { name: '臂甲' });
  ball(g, 0.09, armorLight, { p: [0.15, 0.80, -0.43], segs: 8, rings: 6, name: '手甲' });
  // 肩甲尖刺
  for (const side of [-1, 1]) {
    const z = side * 0.36;
    ball(g, 0.215, armor, { p: [0.015, 1.355, z], s: [1.05, 0.72, 1.12], segs: 10, rings: 7, name: '肩甲' });
    ball(g, 0.17, armorLight, { p: [0.035, 1.415, z * 0.99], s: [0.9, 0.5, 0.95], segs: 9, rings: 6 });
    limb(g, [0.015, 1.46, z * 0.95], [-0.01, 1.76, z * 1.27], 0.073, 0.008, steelDark, 6, { name: '肩甲尖刺' });
    limb(g, [0.04, 1.43, z * 1.08], [0.11, 1.62, z * 1.28], 0.05, 0.006, steel, 6, { name: '肩甲小刺' });
  }
  // 头盔与面甲
  ball(g, 0.235, armor, { p: [0.06, 1.565, 0], s: [0.96, 1.04, 0.92], segs: 12, rings: 8, name: '头盔' });
  box(g, [0.115, 0.165, 0.335], armorDark, { p: [0.235, 1.555, 0], r: [0, 0, -0.05], name: '面甲' });
  for (const side of [-1, 1]) {
    ball(g, 0.036, redEye, { p: [0.296, 1.565, side * 0.083], s: [0.62, 1, 1], segs: 10, rings: 7, name: '红眼' });
    box(g, [0.025, 0.24, 0.025], steelDark, { p: [0.284, 1.47, side * 0.13], r: [0.25, 0, 0], name: '面甲栅条' });
  }
  // 单角：从头盔顶部向后上方弯起
  limb(g, [0.015, 1.76, 0], [-0.095, 1.95, 0], 0.075, 0.05, horn, 7, { name: '头盔单角' });
  limb(g, [-0.095, 1.95, 0], [0.005, 2.08, 0.015], 0.05, 0.006, steel, 7, { name: '头盔单角' });
  // 长刀：刀身、护手、握把、柄尾
  const sword = grp('elite_sword');
  sword.position.set(0.24, 0.89, 0.43);
  sword.rotation.set(0.19, 0.02, -0.15);
  const bladePts = [[-0.06, 0.0], [0.06, 0.0], [0.092, 0.92], [0.0, 1.16], [-0.092, 0.92]];
  put(sword, extrudeGeo(bladePts, 0.038, 0.01), steel, { name: '长刀刀身' });
  box(sword, [0.018, 0.96, 0.05], std('#B5BDCB', { roughness: 0.22, metalness: 0.68 }), { p: [0, 0.56, 0.025], name: '刀脊亮线' });
  box(sword, [0.36, 0.075, 0.095], steelDark, { p: [0, 0.0, 0], r: [0, 0, 0.02], name: '护手' });
  ball(sword, 0.06, steel, { p: [0, 0.0, 0], s: [1.4, 0.9, 1], segs: 8, rings: 6, name: '护手中心' });
  limb(sword, [0.003, -0.01, 0], [-0.008, -0.29, 0], 0.036, 0.038, leather, 7, { name: '刀柄' });
  ball(sword, 0.062, steel, { p: [-0.012, -0.34, 0], s: [1, 1.1, 1], segs: 8, rings: 6, name: '柄尾' });
  g.add(sword);
  return normalizeHeight(g);
}

// ---------------------------------------------------------------------------
// Boss：独眼巨人酋长
// ---------------------------------------------------------------------------
function buildCyclops() {
  const g = grp('boss_cyclops');
  const skin = std('#7B422F', { roughness: 0.7 });
  const skinLight = std('#995642', { roughness: 0.68 });
  const skinDark = std('#563024', { roughness: 0.74 });
  const iron = std('#343940', { roughness: 0.42, metalness: 0.52 });
  const ironLight = std('#545D67', { roughness: 0.37, metalness: 0.56 });
  const ironDark = std('#24282E', { roughness: 0.46, metalness: 0.5 });
  const axeMetal = std('#555C68', { roughness: 0.4, metalness: 0.58 });
  const leather = std('#3A261F', { roughness: 0.82 });
  const brass = std('#A9854B', { roughness: 0.38, metalness: 0.65 });
  const eyeWhite = std('#F6EDCF', { roughness: 0.22, flat: false, emissive: '#FFF6D8', emissiveIntensity: 0.1 });
  const iris = std('#F4D24B', { roughness: 0.2, flat: false, emissive: '#F4D24B', emissiveIntensity: 0.95 });
  const ink = std('#17110E', { roughness: 0.3, flat: false });
  const horn = std('#5D5A66', { roughness: 0.44, metalness: 0.42 });
  const wood = std('#67452F', { roughness: 0.78 });

  // 短粗腿
  for (const side of [-1, 1]) {
    const z = side * 0.30;
    limb(g, [0.0, 0.63, z], [0.02, 0.34, z * 1.05], 0.23, 0.2, skin, 8, { name: '粗腿' });
    limb(g, [0.02, 0.34, z * 1.05], [0.035, 0.12, z * 1.05], 0.2, 0.18, skinDark, 8, { name: '小腿' });
    box(g, [0.49, 0.16, 0.36], leather, { p: [0.075, 0.085, z * 1.05], name: '皮靴' });
    box(g, [0.15, 0.12, 0.38], ironDark, { p: [0.31, 0.10, z * 1.05], name: '靴头铁' });
  }
  // 巨桶躯干
  const torsoProfile = [
    [0.0, 0.46], [0.34, 0.46], [0.49, 0.54], [0.60, 0.76], [0.64, 1.0],
    [0.61, 1.23], [0.53, 1.39], [0.38, 1.48], [0.0, 1.48],
  ];
  put(g, new THREE.LatheGeometry(torsoProfile.map(([r, y]) => new THREE.Vector2(Math.max(r, 0.0001), y)), 12), skin, {
    s: [0.88, 1, 1.07], name: '巨桶躯干',
  });
  // 胸腹受光面
  ball(g, 0.35, skinLight, { p: [0.33, 1.10, 0.04], s: [0.62, 1.15, 1.18], segs: 10, rings: 7, name: '胸腹亮面' });
  // 宽腰带 + 中央带扣
  const beltGeo = new THREE.CylinderGeometry(0.615, 0.64, 0.14, 12, 1, true);
  put(g, beltGeo, leather, { p: [0, 0.8, 0], s: [0.9, 1, 1.08], name: '宽腰带' });
  ball(g, 0.135, brass, { p: [0.558, 0.8, 0], s: [0.34, 1.1, 1.05], segs: 10, rings: 7, name: '带扣' });
  // 人身前的垂布
  box(g, [0.055, 0.42, 0.32], skinDark, { p: [0.49, 0.56, 0.12], r: [0.03, 0.05, -0.08], name: '腰布' });
  box(g, [0.06, 0.36, 0.28], leather, { p: [0.50, 0.57, -0.14], r: [-0.03, -0.04, -0.07], name: '腰布' });
  // 大汗头
  ball(g, 0.39, skin, { p: [0.095, 1.63, 0], s: [0.98, 0.94, 1.03], segs: 14, rings: 10, name: '大头' });
  ball(g, 0.30, skinDark, { p: [0.29, 1.45, 0], s: [0.65, 0.42, 1.03], segs: 12, rings: 8, name: '下颌' });
  // 一只大独眼：眼窝 + 眼白 + 黄色虹膜 + 竖瞳 + 高光
  const eyeCenter = new THREE.Vector3(0.415, 1.69, 0);
  put(g, new THREE.TorusGeometry(0.243, 0.05, 7, 22), skinDark, { p: [0.355, 1.69, 0], r: [0, PI / 2, 0], s: [1, 1.02, 1], name: '眼窝' });
  ball(g, 0.225, eyeWhite, { p: [0.40, 1.69, 0], s: [0.72, 1, 1.04], segs: 20, rings: 13, name: '独眼眼白' });
  ball(g, 0.108, iris, { p: [0.558, 1.69, 0], s: [0.24, 1, 1], segs: 16, rings: 10, name: '黄色虹膜' });
  ball(g, 0.054, ink, { p: [0.584, 1.69, 0], s: [0.24, 1.2, 0.45], segs: 12, rings: 8, name: '竖瞳' });
  ball(g, 0.022, eyeWhite, { p: [0.592, 1.725, 0.03], segs: 9, rings: 6, name: '眼部高光' });
  // 压眉
  for (const side of [-1, 1]) {
    limb(g, [0.34, 1.88, side * 0.27], [0.455, 1.845, side * 0.055], 0.073, 0.047, skinDark, 7, { name: '压眉' });
  }
  // 宽鼻
  ball(g, 0.1, skinDark, { p: [0.49, 1.49, 0], s: [0.9, 0.7, 1.14], segs: 10, rings: 7, name: '鼻' });
  // 嘴：一条深色开口
  put(g, new THREE.TorusGeometry(0.15, 0.028, 6, 18, PI), ink, { p: [0.465, 1.39, 0], r: [0, PI / 2, 0], s: [1.0, 0.6, 1.3], name: '嘴' });
  // 双角：向外上方弯曲的两段角
  for (const side of [-1, 1]) {
    const z = side * 0.28;
    limb(g, [0.015, 1.9, z], [0.0, 2.06, side * 0.52], 0.115, 0.083, horn, 7, { name: '双角' });
    limb(g, [0.0, 2.06, side * 0.52], [-0.065, 2.03, side * 0.72], 0.083, 0.013, horn, 7, { name: '双角尖' });
  }
  // 铁肩甲与铆钉
  for (const side of [-1, 1]) {
    const z = side * 0.67;
    ball(g, 0.385, ironDark, { p: [0.01, 1.44, z], s: [1.03, 0.64, 1.0], segs: 12, rings: 8, name: '铁肩甲' });
    ball(g, 0.315, iron, { p: [0.04, 1.55, z * 0.97], s: [0.94, 0.46, 0.95], segs: 11, rings: 7, name: '铁肩甲上层' });
    for (const dz of [-0.16, 0.16]) ball(g, 0.043, brass, { p: [0.16, 1.57, z + dz], segs: 8, rings: 6, name: '铆钉' });
  }
  // 左臂自然垂落
  limb(g, [0.01, 1.37, -0.63], [0.10, 1.06, -0.76], 0.225, 0.195, skin, 9, { name: '粗臂' });
  limb(g, [0.10, 1.06, -0.76], [0.18, 0.77, -0.77], 0.195, 0.17, skinDark, 9, { name: '前臂' });
  limb(g, [0.155, 0.87, -0.77], [0.18, 0.78, -0.77], 0.19, 0.18, ironDark, 9, { name: '铁护腕' });
  ball(g, 0.18, skin, { p: [0.19, 0.68, -0.77], s: [1, 1.05, 0.92], segs: 10, rings: 7, name: '手' });
  // 右臂握斧
  limb(g, [0.01, 1.37, 0.63], [0.20, 1.10, 0.75], 0.225, 0.195, skin, 9, { name: '粗臂' });
  limb(g, [0.20, 1.10, 0.75], [0.285, 1.01, 0.82], 0.195, 0.17, skinDark, 9, { name: '前臂' });
  limb(g, [0.26, 1.06, 0.80], [0.285, 1.0, 0.82], 0.19, 0.18, ironDark, 9, { name: '铁护腕' });
  ball(g, 0.18, skin, { p: [0.305, 0.98, 0.83], s: [1, 1.05, 0.92], segs: 10, rings: 7, name: '握斧手' });
  // 巨斧：长柄立在身侧，双刃向两侧展开
  limb(g, [0.30, 0.34, 0.86], [0.30, 1.86, 0.86], 0.065, 0.077, wood, 7, { name: '巨斧长柄' });
  put(g, new THREE.ConeGeometry(0.10, 0.23, 6), iron, { p: [0.30, 0.30, 0.86], r: [PI, 0, 0], name: '柄尾' });
  for (const t of [0.16, 0.29, 0.45]) {
    const y = 0.34 + (1.86 - 0.34) * t;
    limb(g, [0.30, y - 0.035, 0.86], [0.30, y + 0.035, 0.86], 0.078, 0.078, leather, 8, { name: '握把缠带' });
  }
  const blade = [
    [0, 0.17], [0.13, 0.12], [0.30, 0.36], [0.44, 0.33], [0.54, 0.17],
    [0.575, 0.0], [0.54, -0.17], [0.44, -0.33], [0.30, -0.36], [0.13, -0.12],
    [0, -0.17], [-0.13, -0.12], [-0.30, -0.36], [-0.44, -0.33], [-0.54, -0.17],
    [-0.575, 0.0], [-0.54, 0.17], [-0.44, 0.33], [-0.30, 0.36], [-0.13, 0.12],
  ];
  put(g, extrudeGeo(blade, 0.105, 0.018), axeMetal, { p: [0.30, 1.64, 0.86], r: [0, PI / 2, 0], name: '巨斧双刃' });
  // 斧刃外缘的亮边，给出金属厚度
  for (const side of [-1, 1]) {
    const edge = [
      [0.30, 0.36], [0.50, 0.31], [0.60, 0.11], [0.60, -0.11], [0.50, -0.31], [0.30, -0.36],
      [0.41, -0.28], [0.49, -0.13], [0.49, 0.13], [0.41, 0.28],
    ].map(([u, v]) => [side * u, v]);
    put(g, extrudeGeo(edge, 0.115, 0.008), ironLight, { p: [0.30, 1.64, 0.86], r: [0, PI / 2, 0], name: '斧刃亮边' });
  }
  // 中心斧箍
  put(g, new THREE.CylinderGeometry(0.105, 0.115, 0.48, 8), ironDark, { p: [0.30, 1.64, 0.86], r: [0, 0, 0], name: '斧箍' });
  ball(g, 0.055, brass, { p: [0.30, 1.91, 0.86], s: [1, 1, 1], segs: 8, rings: 6, name: '斧顶饰' });
  return normalizeHeight(g);
}

// ---------------------------------------------------------------------------
// 核心 Boss：深渊魔龙·核心宿主
// ---------------------------------------------------------------------------
function wingGeometry(side) {
  // 蝙蝠翼轮廓：根 → 腕 → 翼尖 → 三根翼指形成的扇贝边 → 下根
  const outline = [
    [0.23, 1.26], [0.67, 1.94], [1.61, 1.77], [1.27, 1.52], [1.18, 1.38],
    [1.07, 1.30], [0.95, 1.14], [0.63, 1.18], [0.30, 1.02],
  ];
  const xAt = (u, y) => -0.02 - 0.31 * Math.max(0, u - 0.22) / 1.35 - 0.12 * Math.max(0, 1.55 - y) / 0.7;
  const contour = outline.map(([u, y]) => new THREE.Vector2(side * u, y));
  const tris = THREE.ShapeUtils.triangulateShape(contour, []);
  const positions = [];
  const indices = [];
  contour.forEach((point) => {
    positions.push(xAt(Math.abs(point.x), point.y), point.y, point.x);
  });
  tris.forEach((tri) => indices.push(tri[0], tri[1], tri[2]));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setIndex(indices);
  geo.computeVertexNormals();
  return geo;
}

function buildDragon() {
  const g = grp('core_boss_dragon');
  const scale = std('#352244', { roughness: 0.48, metalness: 0.18 });
  const scaleLight = std('#4A335F', { roughness: 0.46, metalness: 0.18 });
  const scaleDark = std('#24172F', { roughness: 0.52, metalness: 0.16 });
  const belly = std('#4B3A62', { roughness: 0.58 });
  const wing = std('#752A41', { roughness: 0.66, side: THREE.DoubleSide });
  const wingDark = std('#4E1C30', { roughness: 0.72, side: THREE.DoubleSide });
  const bone = std('#9C92A8', { roughness: 0.42, metalness: 0.25 });
  const armor = std('#473B56', { roughness: 0.38, metalness: 0.52 });
  const armorLight = std('#655773', { roughness: 0.34, metalness: 0.55 });
  const claw = std('#B0A7B8', { roughness: 0.34, metalness: 0.15 });
  const coreMat = std('#FF35AE', { roughness: 0.2, flat: false, emissive: '#FF168F', emissiveIntensity: 1.75 });
  const eyeMat = std('#FF55C0', { roughness: 0.15, flat: false, emissive: '#FF27AA', emissiveIntensity: 2.2 });
  const ink = std('#120B18', { roughness: 0.32 });
  const teeth = std('#E7D8C7', { roughness: 0.4 });

  // 身体与腹部浅面
  ball(g, 0.62, scale, { p: [-0.12, 0.98, 0], s: [1.2, 0.72, 0.8], segs: 16, rings: 11, name: '龙形身体' });
  ball(g, 0.48, belly, { p: [-0.02, 0.87, 0], s: [1.22, 0.54, 0.72], segs: 12, rings: 8, name: '腹部' });
  // 背脊骨刺
  for (let i = 0; i < 5; i += 1) {
    const x = -0.62 + i * 0.19;
    const y = 1.32 + Math.sin(i * 0.8) * 0.03;
    limb(g, [x, y, 0], [x - 0.035, y + 0.16 + (i === 2 ? 0.05 : 0), 0], 0.075, 0.008, scaleLight, 5, { name: '背刺' });
  }
  // 四肢：前肢与后肢，脚掌 + 爪
  for (const side of [-1, 1]) {
    const z = side * 0.38;
    // 前肢
    limb(g, [0.22, 0.90, z], [0.30, 0.57, z * 1.12], 0.17, 0.145, scale, 8, { name: '前肢' });
    limb(g, [0.30, 0.57, z * 1.12], [0.37, 0.29, z * 1.16], 0.145, 0.115, scaleDark, 8, { name: '前小腿' });
    box(g, [0.31, 0.12, 0.25], scaleDark, { p: [0.41, 0.085, z * 1.16], r: [0, 0, -0.03], name: '前爪掌' });
    for (const dz of [-0.085, 0, 0.085]) {
      limb(g, [0.51, 0.08, z * 1.16 + dz], [0.65, 0.045, z * 1.16 + dz * 1.15], 0.045, 0.006, claw, 5, { name: '前爪' });
    }
    // 后肢：反折的兽腿
    limb(g, [-0.39, 0.9, z * 0.95], [-0.53, 0.6, z * 1.12], 0.185, 0.16, scale, 8, { name: '后肢' });
    limb(g, [-0.53, 0.6, z * 1.12], [-0.45, 0.33, z * 1.16], 0.16, 0.13, scaleDark, 8, { name: '后小腿' });
    limb(g, [-0.45, 0.33, z * 1.16], [-0.37, 0.14, z * 1.16], 0.13, 0.11, scale, 8, { name: '后脚踝' });
    box(g, [0.3, 0.13, 0.25], scaleDark, { p: [-0.31, 0.09, z * 1.16], r: [0, 0, 0.04], name: '后爪掌' });
    for (const dz of [-0.085, 0, 0.085]) {
      limb(g, [-0.19, 0.085, z * 1.16 + dz], [-0.05, 0.045, z * 1.16 + dz * 1.15], 0.046, 0.006, claw, 5, { name: '后爪' });
    }
  }
  // 长尾：向后下方伸出，再上卷
  const tailPts = [
    [-0.68, 1.0], [-0.95, 0.86], [-1.22, 0.68], [-1.48, 0.53],
    [-1.74, 0.48], [-1.98, 0.56], [-2.14, 0.76],
  ];
  const tailR = [0.18, 0.158, 0.132, 0.105, 0.078, 0.05, 0.014];
  for (let i = 0; i < tailPts.length - 1; i += 1) {
    const a = tailPts[i];
    const b = tailPts[i + 1];
    const zA = i * 0.018;
    const zB = (i + 1) * 0.018;
    limb(g, [a[0], a[1], zA], [b[0], b[1], zB], tailR[i], tailR[i + 1], i < 3 ? scale : scaleDark, 8, { name: '长尾' });
    if (i < tailPts.length - 2) {
      limb(g, [b[0], b[1] + tailR[i + 1] * 0.7, zB], [b[0] - 0.06, b[1] + tailR[i + 1] + 0.11, zB], 0.045, 0.006, scaleLight, 5, { name: '尾刺' });
    }
  }
  // 双翼：暗红翼膜 + 深色翼骨
  for (const side of [-1, 1]) {
    put(g, wingGeometry(side), wing, { name: '翼膜' });
    const R = [-0.07, 1.26, side * 0.23];
    const W = [-0.12, 1.94, side * 0.67];
    const T = [-0.34, 1.77, side * 1.61];
    const F1 = [-0.27, 1.38, side * 1.18];
    const F2 = [-0.26, 1.14, side * 0.95];
    limb(g, R, W, 0.09, 0.06, scaleLight, 7, { name: '翼骨' });
    limb(g, W, T, 0.062, 0.025, scaleLight, 7, { name: '翼指' });
    limb(g, W, F1, 0.052, 0.022, scaleLight, 6, { name: '翼指' });
    limb(g, W, F2, 0.045, 0.018, scaleLight, 6, { name: '翼指' });
    // 腕部小爪
    limb(g, [W[0], W[1] + 0.02, W[2]], [W[0] + 0.10, W[1] + 0.18, W[2] * 1.03], 0.052, 0.006, bone, 5, { name: '翼爪' });
  }

  // 长颈：由粗到细分段，向头部上扬
  const neckPts = [
    [0.28, 1.15, 0], [0.42, 1.30, 0], [0.54, 1.44, 0], [0.63, 1.57, 0], [0.70, 1.67, 0],
  ];
  const neckR = [0.27, 0.235, 0.20, 0.18, 0.16];
  for (let i = 0; i < neckPts.length - 1; i += 1) {
    limb(g, neckPts[i], neckPts[i + 1], neckR[i], neckR[i + 1], i % 2 === 0 ? scale : scaleLight, 9, { name: '长颈' });
    limb(g, [neckPts[i][0] + 0.05, neckPts[i][1] + neckR[i] * 0.8, 0], [neckPts[i][0] - 0.01, neckPts[i][1] + neckR[i] * 0.8 + 0.13, 0], 0.055, 0.007, scaleLight, 5, { name: '颈刺' });
  }
  // 喉部浅色甲片
  for (let i = 0; i < 4; i += 1) {
    const x = 0.365 + i * 0.11;
    const y = 1.31 + i * 0.10;
    ball(g, 0.105, belly, { p: [x + 0.05, y - 0.04, 0], s: [0.55, 0.85, 0.85], segs: 8, rings: 6, name: '喉甲' });
  }
  // 龙头
  ball(g, 0.275, scale, { p: [0.775, 1.68, 0], s: [1.05, 0.88, 0.9], segs: 14, rings: 10, name: '龙头' });
  // 上吻部与鼻端
  const snout = new THREE.ConeGeometry(0.205, 0.48, 5, 1, false);
  put(g, snout, scaleLight, { p: [1.015, 1.625, 0], r: [0, 0, -PI / 2], s: [1, 0.72, 0.88], name: '上吻' });
  ball(g, 0.085, scale, { p: [1.25, 1.62, 0], s: [0.8, 0.65, 0.9], segs: 9, rings: 6, name: '鼻端' });
  // 下颌
  const jaw = new THREE.ConeGeometry(0.165, 0.41, 5, 1, false);
  put(g, jaw, scaleDark, { p: [0.94, 1.485, 0], r: [0, 0, -PI / 2 + 0.09], s: [1, 0.62, 0.84], name: '下颌' });
  // 牙齿：沿上颌两侧的小锥齿，前部两颗稍长
  for (const side of [-1, 1]) {
    const z = side * 0.11;
    for (let i = 0; i < 3; i += 1) {
      limb(g, [0.93 + i * 0.105, 1.545, z * (1 - i * 0.12)], [0.925 + i * 0.105, 1.465, z * (1 - i * 0.12)], 0.031 + (i === 0 ? 0.014 : 0), 0.003, teeth, 5, { name: '龙牙' });
    }
    // 龙眼与压眉
    ball(g, 0.043, eyeMat, { p: [0.943, 1.745, side * 0.135], s: [0.9, 0.72, 1], segs: 10, rings: 7, name: '龙眼' });
    limb(g, [0.84, 1.825, side * 0.21], [1.0, 1.775, side * 0.095], 0.064, 0.032, scaleDark, 6, { name: '龙眉骨' });
  }
  // 双角：从颅顶向后上方弯曲
  for (const side of [-1, 1]) {
    const z = side * 0.145;
    limb(g, [0.74, 1.855, z], [0.595, 2.035, side * 0.20], 0.09, 0.058, bone, 7, { name: '龙角' });
    limb(g, [0.595, 2.035, side * 0.20], [0.40, 2.135, side * 0.25], 0.058, 0.008, bone, 7, { name: '龙角尖' });
    // 颊侧小棘
    limb(g, [0.745, 1.60, side * 0.275], [0.655, 1.56, side * 0.44], 0.060, 0.009, bone, 5, { name: '颊棘' });
  }
  // 鼻孔
  for (const side of [-1, 1]) ball(g, 0.022, ink, { p: [1.295, 1.64, side * 0.05], s: [0.7, 1, 1], segs: 8, rings: 6, name: '鼻孔' });

  // 胸甲与胸口裂口核心
  // 胸甲：围绕胸口的厚金属领圈
  put(g, new THREE.TorusGeometry(0.245, 0.068, 8, 20), armor, { p: [0.475, 1.015, 0], r: [0, PI / 2, 0], s: [1.0, 1.03, 1], name: '胸甲领圈' });
  // 裂口两片：左右各一片，中间留出竖向裂缝
  for (const side of [-1, 1]) {
    const plate = extrudeGeo([
      [-0.135, 0.0], [0.135, 0.0], [0.17, 0.14], [0.095, 0.30], [-0.06, 0.28], [-0.16, 0.10],
    ], 0.09, 0.018);
    const mesh = put(g, plate, armor, { p: [0.515, 0.86, side * 0.155], r: [0, side * 0.26, side * -0.04], name: '胸甲裂片' });
    mesh.rotation.y = side * 0.26;
    // 裂片表面亮边
    box(g, [0.035, 0.25, 0.028], armorLight, { p: [0.585, 1.03, side * 0.245], r: [0, side * 0.28, side * -0.05], name: '胸甲亮边' });
  }
  // 胸口外露的品红核心球 + 发光核心框
  ball(g, 0.195, coreMat, { p: [0.59, 1.005, 0], s: [0.92, 1.02, 1.02], segs: 22, rings: 14, name: '胸口核心' });
  put(g, new THREE.TorusGeometry(0.205, 0.028, 7, 22), std('#FF8AD6', { flat: false, roughness: 0.2, emissive: '#FF3EB5', emissiveIntensity: 1.35 }), {
    p: [0.685, 1.005, 0], r: [0, PI / 2, 0], name: '核心光环',
  });
  // 裂口周围的小晶片
  for (const [dy, dz, s] of [[0.25, 0.08, 0.06], [0.24, -0.09, 0.05], [-0.25, 0.07, 0.05], [-0.23, -0.08, 0.055]]) {
    ball(g, 0.07, coreMat, { p: [0.59, 1.005 + dy, dz], s: [0.3, s / 0.07, s / 0.07], segs: 8, rings: 6, name: '核心碎片' });
  }
  return normalizeHeight(g);
}

const BUILDERS = {
  weak: buildSlime,
  normal: buildGoblin,
  strong: buildOrc,
  elite: buildKnight,
  boss: buildCyclops,
  core_boss: buildDragon,
};

const modelCache = new Map();

/** 六档怪物的 1.8m 标准模型（可 clone）；未知档位返回 null。 */
export function createMonsterModel(tier) {
  if (typeof tier !== 'string' || !BUILDERS[tier]) return null;
  if (!modelCache.has(tier)) modelCache.set(tier, BUILDERS[tier]());
  return modelCache.get(tier).clone(true);
}

// ---------------------------------------------------------------------------
// 触发召唤点：贴地六芒星（深色石盘 + 双三角金线 + 中心晶核）
// 按已确认效果图固定；与外层标记的占地尺度和世界单位对齐。
// ---------------------------------------------------------------------------
function buildSummonModel() {
  const g = grp('trigger_summon_hexagram');
  const stone = std('#252B38', { roughness: 0.72, metalness: 0.12 });
  const stoneDark = std('#171C27', { roughness: 0.8, metalness: 0.08 });
  const stoneLight = std('#394457', { roughness: 0.62, metalness: 0.18 });
  const gold = std('#F4B942', { roughness: 0.28, metalness: 0.55, emissive: '#E89A1E', emissiveIntensity: 0.55 });
  const goldBright = std('#FFD76A', { roughness: 0.2, metalness: 0.42, emissive: '#FFB62E', emissiveIntensity: 1.5 });
  const crystal = std('#FFB64A', { roughness: 0.14, flat: false, emissive: '#FF8A1E', emissiveIntensity: 2.4 });
  const glowCore = std('#FFE4A3', { roughness: 0.12, flat: false, emissive: '#FFD36B', emissiveIntensity: 2.8 });

  // 低矮的深色石盘，带台阶边
  put(g, new THREE.CylinderGeometry(0.98, 1.04, 0.10, 48), stoneDark, { p: [0, 0.05, 0], name: '石盘底' });
  put(g, new THREE.CylinderGeometry(0.88, 0.95, 0.09, 48), stone, { p: [0, 0.145, 0], name: '石盘面' });
  put(g, new THREE.TorusGeometry(0.90, 0.032, 8, 64), stoneLight, { p: [0, 0.19, 0], r: [PI / 2, 0, 0], name: '石盘沿' });

  // 金色外环 + 内环
  put(g, new THREE.TorusGeometry(0.80, 0.026, 8, 64), gold, { p: [0, 0.205, 0], r: [PI / 2, 0, 0], name: '外金环' });
  put(g, new THREE.TorusGeometry(0.755, 0.011, 6, 64), gold, { p: [0, 0.22, 0], r: [PI / 2, 0, 0], name: '细金环' });

  // 圆周刻度与节点
  for (let i = 0; i < 24; i += 1) {
    const a = (i / 24) * PI * 2;
    const r0 = i % 2 === 0 ? 0.715 : 0.742;
    const r1 = 0.76;
    const y = 0.224;
    limb(g, [Math.cos(a) * r0, y, Math.sin(a) * r0], [Math.cos(a) * r1, y, Math.sin(a) * r1], i % 6 === 0 ? 0.019 : 0.011, 0.006, gold, 5, { name: '环形刻度' });
    if (i % 6 === 0) ball(g, 0.04, goldBright, { p: [Math.cos(a) * 0.64, 0.24, Math.sin(a) * 0.64], s: [1, 0.55, 1], segs: 10, rings: 7, name: '星点' });
  }

  // 两个交叠的正三角形（经典六芒星）：一正一倒，金线发光
  const radius = 0.60;
  const yLine = 0.235;
  for (const flip of [1, -1]) {
    const pts = [];
    for (let i = 0; i < 3; i += 1) {
      const a = -PI / 2 + i * (PI * 2 / 3) + (flip < 0 ? PI / 3 : 0);
      pts.push([Math.cos(a) * radius, Math.sin(a) * radius]);
    }
    for (let i = 0; i < 3; i += 1) {
      const a = pts[i];
      const b = pts[(i + 1) % 3];
      // 金线 + 其下方稍宽一点的暗金阴影，让刻线显得嵌进石盘。
      limb(g, [a[0], yLine - 0.022, a[1]], [b[0], yLine - 0.022, b[1]], 0.031, 0.031, stoneDark, 6, { name: '刻线槽' });
      limb(g, [a[0], yLine, a[1]], [b[0], yLine, b[1]], 0.021, 0.021, gold, 6, { name: '六芒星金线' });
    }
  }
  // 两个三角形交错处的六角形角点
  for (let i = 0; i < 6; i += 1) {
    const a = -PI / 2 + PI / 6 + i * (PI / 3);
    ball(g, 0.041, goldBright, { p: [Math.cos(a) * 0.345, yLine + 0.006, Math.sin(a) * 0.345], s: [1, 0.55, 1], segs: 10, rings: 7, name: '交点金珠' });
  }
  // 中心小圆环 + 六边形基座
  put(g, new THREE.CylinderGeometry(0.18, 0.2, 0.09, 6), stoneLight, { p: [0, 0.245, 0], name: '中心基座' });
  put(g, new THREE.TorusGeometry(0.155, 0.025, 6, 24), gold, { p: [0, 0.30, 0], r: [PI / 2, 0, 0], name: '中心金环' });
  // 中心悬浮晶核：上下两个四棱锥拼成的八面体
  put(g, new THREE.OctahedronGeometry(0.145, 0), crystal, { p: [0, 0.48, 0], s: [0.86, 1.55, 0.86], name: '中心晶核' });
  ball(g, 0.065, glowCore, { p: [0, 0.52, 0], segs: 14, rings: 9, name: '晶核高光' });
  // 细小的金色螺旋/晶体碎屑，向外散开
  for (const [i, a, r, y, s] of [[0, 0.8, 0.3, 0.48, 0.028], [1, 2.4, 0.42, 0.36, 0.022], [2, 4.25, 0.33, 0.44, 0.025], [3, 5.3, 0.44, 0.30, 0.018]]) {
    put(g, new THREE.OctahedronGeometry(s, 0), goldBright, { p: [Math.cos(a) * r, y, Math.sin(a) * r], r: [0.4, i * 1.2, 0.7], s: [0.75, 1.35, 0.75], name: '金屑' });
  }
  g.traverse((object) => {
    if (!object.isMesh) return;
    object.castShadow = true;
    object.receiveShadow = true;
    object.frustumCulled = false;
  });
  return g;
}

const SUMMON_MODEL_SCALE = 0.58;
let summonTemplate = null;

/** 触发召唤点：贴地石盘六芒星（外盘直径约 1.2m），可 clone。 */
export function createTriggerSummonModel() {
  if (!summonTemplate) {
    summonTemplate = buildSummonModel();
    summonTemplate.scale.multiplyScalar(SUMMON_MODEL_SCALE);
  }
  return summonTemplate.clone(true);
}

export const MONSTER_MODEL_MATERIAL_SLOTS = Object.freeze(['Body', 'Cloth', 'Metal', 'Eye', 'Core']);
