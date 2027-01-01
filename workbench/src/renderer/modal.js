// 弹窗栈：冲突 / 覆盖确认 / 帮助统一 push / pop，关闭自动回退上一层。
// 纯字符串渲染，栈本身由调用方（main.js）持有；面板之间不互相硬编码跳转。

function esc(text) {
  return String(text == null ? '' : text)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function pushModal(stack, modal) {
  const next = Array.isArray(stack) ? stack.slice() : [];
  if (!modal || !modal.id) return next;
  // 同一个 id 只留一层：冲突弹窗重复弹不会叠成一摞。
  const rest = next.filter((item) => item.id !== modal.id);
  rest.push(modal);
  return rest;
}

export function popModal(stack, id) {
  const list = Array.isArray(stack) ? stack : [];
  if (!id) return list.slice(0, -1);
  return list.filter((item) => item.id !== id);
}

export function hasModal(stack, id) {
  return (Array.isArray(stack) ? stack : []).some((item) => item.id === id);
}

export function topModal(stack) {
  const list = Array.isArray(stack) ? stack : [];
  return list.length ? list[list.length - 1] : null;
}

/** 动作按钮：primary / danger / ghost，默认 ghost。 */
function actionsHtml(modal) {
  const actions = Array.isArray(modal.actions) ? modal.actions : [{ choice: 'close', label: '关闭' }];
  return actions.map((action) => {
    const kind = action.kind === 'primary' ? 'primary' : action.kind === 'danger' ? 'danger' : 'ghost';
    return `<button class="btn ${kind}" data-action="modal-run" data-modal="${esc(modal.id)}" data-choice="${esc(action.choice)}">${esc(action.label)}</button>`;
  }).join('');
}

/** 弹窗内联错误行（小号红字）：消息为空时什么都不渲染。
 *  调用方可在 body 里放 MODAL_ERROR_SLOT 当插槽（错误行就地出现在那里），没放就接在 body 末尾。 */
export const MODAL_ERROR_SLOT = '<div data-modal-error-slot></div>';

export function modalErrorHtml(message) {
  return message ? `<div class="modal-error" role="alert">${esc(message)}</div>` : '';
}

function bodyWithErrorHtml(modal) {
  const body = String(modal.body || '');
  const error = modalErrorHtml(modal.error);
  if (body.includes(MODAL_ERROR_SLOT)) {
    return body.replace(MODAL_ERROR_SLOT, `<div data-modal-error-slot>${error}</div>`);
  }
  return `${body}${error}`;
}

/** 栈 → HTML。最上层带 .top，Esc 只关最上层。body 由调用方拼好并自行转义。 */
export function modalStackHtml(stack) {
  const list = Array.isArray(stack) ? stack : [];
  if (!list.length) return '';
  return list.map((modal, index) => {
    const top = index === list.length - 1;
    return `<div class="modal-layer${top ? ' top' : ''}" data-modal-layer="${esc(modal.id)}">
      <div class="modal-backdrop"></div>
      <div class="modal-card${modal.tone === 'danger' ? ' danger' : ''}${modal.size === 'wide' ? ' wide' : ''}" role="dialog" aria-modal="true">
        <h3 class="modal-title">${esc(modal.title)}</h3>
        <div class="modal-body">${bodyWithErrorHtml(modal)}</div>
        <div class="modal-actions">${actionsHtml(modal)}</div>
      </div>
    </div>`;
  }).join('');
}
