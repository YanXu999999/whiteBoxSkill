// O3（2026-12-20）：三套状态共有且只有一份中文词表（shared/status-labels.js）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import { WORK_STATUS_LABELS, workStatusLabel } from '../src/shared/status-labels.js';
import { DEV_CHECK_STATUSES } from '../src/shared/devcheck.js';
import { GUIDE_DEV_STATUSES } from '../src/shared/guides.js';
import { STAGE_CHECK_STATUSES } from '../src/shared/stagecheck.js';

test('状态词表唯一来源：三套状态的中文名都等于 WORK_STATUS_LABELS', () => {
  for (const row of [...DEV_CHECK_STATUSES, ...GUIDE_DEV_STATUSES, ...STAGE_CHECK_STATUSES]) {
    assert.equal(row.label, WORK_STATUS_LABELS[row.value], row.value);
  }
  assert.deepEqual(DEV_CHECK_STATUSES.map((r) => r.value), ['not_started', 'waiting', 'in_progress', 'done']);
  assert.deepEqual(GUIDE_DEV_STATUSES.map((r) => r.value), ['not_started', 'waiting', 'in_progress', 'done']);
  assert.deepEqual(STAGE_CHECK_STATUSES.map((r) => r.value), ['not_started', 'in_progress', 'todo', 'done', 'na']);
  assert.equal(workStatusLabel('in_progress'), '进行中');
  assert.equal(WORK_STATUS_LABELS.todo, '待补');
  assert.equal(WORK_STATUS_LABELS.na, '不适用（豁免）');
});

test('三套状态不再各自硬写中文名（旧「制作中」一词已统一成「进行中」）', () => {
  const here = path.dirname(fileURLToPath(import.meta.url));
  const src = path.resolve(here, '../src');
  const files = [];
  for (const dir of ['shared', 'renderer']) {
    for (const name of readdirSync(path.join(src, dir))) {
      if (name.endsWith('.js') && name !== 'bundle.js') files.push(path.join(src, dir, name));
    }
  }
  for (const file of files) {
    const text = readFileSync(file, 'utf8');
    assert.ok(!text.includes('制作中'), `${path.basename(file)} 还在用旧状态词「制作中」`);
  }
  const dev = readFileSync(path.join(src, 'shared', 'devcheck.js'), 'utf8');
  const guide = readFileSync(path.join(src, 'shared', 'guides.js'), 'utf8');
  const stage = readFileSync(path.join(src, 'shared', 'stagecheck.js'), 'utf8');
  for (const text of [dev, guide, stage]) assert.match(text, /status-labels\.js/);
});
