// 2026-12-20 O3：状态词典唯一来源。
// 内容投放「制作进度」、引导目的完成度、阶段查看五档都用这一份中文名；
// 各自只取自己需要的值，不再各写一套（以前 in_progress 有两处叫「进行中」）。
export const WORK_STATUS_LABELS = Object.freeze({
  not_started: '未开始',
  waiting: '等资源',
  in_progress: '进行中',
  todo: '待补',
  done: '已完成',
  na: '不适用（豁免）',
});

export function workStatusLabel(value) {
  return WORK_STATUS_LABELS[value] || String(value);
}
