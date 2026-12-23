// Browser-only adapter. The player runtime above it is host-neutral.
import { DEFAULT_BINDINGS, stickControls } from '../input.mjs';
/** Supply a Window or dedicated input surface. Free text entry must keep focus. */
export function bindKeyboard(target, input, bindings = DEFAULT_BINDINGS) {
  const keys = new Set(Object.values(bindings).flat());
  const editing = (event) => event.target?.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(event.target?.tagName);
  const down = (event) => {
    if (!keys.has(event.code) || editing(event) || event.ctrlKey || event.metaKey || event.altKey) return;
    event.preventDefault();
    input.setKey(event.code, true);
  };
  const up = (event) => {
    if (!keys.has(event.code)) return;
    if (!editing(event)) event.preventDefault();
    input.setKey(event.code, false);
  };
  const blur = () => input.clear();
  target.addEventListener('keydown', down); target.addEventListener('keyup', up); target.addEventListener('blur', blur);
  return () => { target.removeEventListener('keydown', down); target.removeEventListener('keyup', up); target.removeEventListener('blur', blur); input.clear(); };
}
/** Touch and pointer surfaces are supplied by the host; set touch-action:none in host CSS. */
export function bindTouch(stick, button, input) {
  let moving = null;
  const actions = new Set();
  const listen = [];
  const on = (node, event, fn) => { node.addEventListener(event, fn); listen.push(() => node.removeEventListener(event, fn)); };
  const move = (event) => {
    if (moving !== event.pointerId) return;
    event.preventDefault();
    const r = stick.getBoundingClientRect();
    const radius = Math.max(1, Math.min(r.width, r.height) / 2);
    input.setTouch(event.pointerId, stickControls((event.clientX - r.left - r.width / 2) / radius, (event.clientY - r.top - r.height / 2) / radius));
  };
  on(stick, 'pointerdown', (event) => {
    if (moving !== null) return;
    moving = event.pointerId; stick.setPointerCapture?.(event.pointerId); move(event);
  });
  on(stick, 'pointermove', move);
  const endMove = (e) => { if (moving === e.pointerId) { input.clearTouch(e.pointerId); moving = null; } };
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) on(stick, event, endMove);
  on(button, 'pointerdown', (e) => {
    e.preventDefault(); actions.add(e.pointerId); button.setPointerCapture?.(e.pointerId);
    input.setSource(`touch-action:${e.pointerId}`, { interact: true });
  });
  const endAction = (e) => { actions.delete(e.pointerId); input.clearSource(`touch-action:${e.pointerId}`); };
  for (const event of ['pointerup', 'pointercancel', 'lostpointercapture']) on(button, event, endAction);
  return () => {
    listen.forEach((off) => off());
    if (moving !== null) input.clearTouch(moving);
    for (const id of actions) input.clearSource(`touch-action:${id}`);
    moving = null; actions.clear();
  };
}
