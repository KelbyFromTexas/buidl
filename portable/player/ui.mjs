// Engine-owned logical UI layout: no HTML, CSS, document, fonts or host event objects.
// A renderer is responsible for painting these boxes and mirroring accessibility nodes.
const box = (x, y, width, height) => ({ x, y, width: Math.max(0, width), height: Math.max(0, height) });
const bounded = (v, fallback = 0) => typeof v === 'number' && Number.isFinite(v) ? Math.min(32768, Math.max(0, Math.floor(v))) : fallback;
const positive = (v) => Math.max(0, v);
function intersection(a, b) {
  const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
  return box(x, y, Math.min(a.x + a.width, b.x + b.width) - x, Math.min(a.y + a.height, b.y + b.height) - y);
}
function padding(v) {
  if (typeof v === 'number') return { top: bounded(v), right: bounded(v), bottom: bounded(v), left: bounded(v) };
  return { top: bounded(v?.top), right: bounded(v?.right), bottom: bounded(v?.bottom), left: bounded(v?.left) };
}
function contains(b, x, y) { return x >= b.x && y >= b.y && x < b.x + b.width && y < b.y + b.height; }
const ROLES = ['group', 'text', 'heading', 'button', 'status', 'progressbar'];
function text(v, max = 200) { return typeof v === 'string' ? v.slice(0, max) : ''; }
/** Deterministic row/column box layout. Width and height are logical pixels;
 * omitted cross-size stretches, while grow divides remaining main-axis space.
 * All descendants are clipped by their parent's visible rectangle. */
export function layoutUi(tree, viewport) {
  const width = bounded(viewport?.width), height = bounded(viewport?.height);
  const boxes = [], ids = new Set();
  const visit = (node, rect, inherited, depth, parentId = null) => {
    if (!node || typeof node !== 'object' || typeof node.id !== 'string' || !node.id || ids.has(node.id)) throw new TypeError('UI nodes need unique IDs');
    if (depth > 32 || boxes.length >= 512) throw new RangeError('UI tree exceeds layout limits');
    ids.add(node.id);
    const clip = intersection(rect, inherited);
    const role = ROLES.includes(node.role) ? node.role : node.action ? 'button' : node.text ? 'text' : 'group';
    const label = text(node.label) || text(node.text);
    const action = typeof node.action === 'string' && node.action.length <= 96 ? node.action : null;
    const progress = role === 'progressbar' && [node.valueMin, node.valueNow, node.valueMax].every(Number.isFinite) &&
      node.valueMin <= node.valueNow && node.valueNow <= node.valueMax ? { valueMin: node.valueMin, valueNow: node.valueNow, valueMax: node.valueMax } : {};
    boxes.push({ id: node.id, parentId, ...rect, clip, role, label, text: text(node.text), action, disabled: node.disabled === true,
      style: typeof node.style === 'string' ? node.style.slice(0, 40) : '', ...progress });
    if (!Array.isArray(node.children) || !node.children.length) return;
    const p = padding(node.padding), gap = bounded(node.gap);
    const inner = box(rect.x + p.left, rect.y + p.top, rect.width - p.left - p.right, rect.height - p.top - p.bottom);
    const row = node.direction === 'row', span = row ? inner.width : inner.height;
    const children = node.children.filter((n) => n?.hidden !== true);
    const major = row ? 'width' : 'height', cross = row ? 'height' : 'width';
    const base = children.map((n) => bounded(n?.[major], n?.grow ? 0 : row ? 100 : n?.action ? 40 : n?.text ? 24 : 0));
    const weights = children.map((n) => bounded(n?.grow));
    const totalWeight = weights.reduce((a, b) => a + b, 0);
    const space = positive(span - gap * Math.max(0, children.length - 1) - base.reduce((a, b) => a + b, 0));
    let cursor = row ? inner.x : inner.y, consumed = 0, weighted = 0;
    for (let i = 0; i < children.length; i++) {
      // Cumulative rounding gives the final grow child the last remainder.
      weighted += weights[i];
      const given = totalWeight ? Math.floor(space * weighted / totalWeight) : 0;
      const length = base[i] + given - consumed; consumed = given;
      const crossRoom = row ? inner.height : inner.width;
      const crossSize = Math.min(crossRoom, bounded(children[i]?.[cross], crossRoom));
      const aligned = children[i]?.align ?? node.align;
      const offset = aligned === 'end' ? crossRoom - crossSize : aligned === 'center' ? Math.floor((crossRoom - crossSize) / 2) : 0;
      const next = row ? box(cursor, inner.y + offset, length, crossSize) : box(inner.x + offset, cursor, crossSize, length);
      visit(children[i], next, intersection(inner, clip), depth + 1, node.id);
      cursor += length + gap;
    }
  };
  const root = box(0, 0, width, height);
  visit(tree, root, root, 0);
  return { width, height, boxes };
}
/** Topmost visible, enabled action. No hit occurs on an overflowed/clipped child. */
export function hitTest(layout, x, y) {
  if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
  for (let i = layout.boxes.length - 1; i >= 0; i--) {
    const b = layout.boxes[i];
    if (b.action && !b.disabled && contains(b.clip, x, y)) return b;
  }
  return null;
}
/** Host bridges can expose this flat semantic tree using parentId, without copying game labels into markup. */
export function accessibleUi(layout) {
  return layout.boxes.filter((b) => b.clip.width > 0 && b.clip.height > 0).map(({ id, parentId, role, label, action, disabled, valueMin, valueNow, valueMax }) =>
    ({ id, parentId, role, label, action, disabled, ...(valueNow === undefined ? {} : { valueMin, valueNow, valueMax }) }));
}
export function beaconUi({ players = 2, beaconActive = false, charge = 0, max = 100, open = false } = {}) {
  const labels = Array.isArray(players) ? players.map((p, i) => typeof p === 'string' ? p : p?.name ?? p?.id ?? `Player ${i + 1}`) : [];
  const count = Array.isArray(players) ? players.length : bounded(players);
  const full = bounded(max, 100) || 1, filled = Math.min(full, bounded(charge));
  const active = open || beaconActive;
  return { id: 'beacon-hud', direction: 'column', padding: 12, gap: 8, children: [
    { id: 'beacon-title', role: 'heading', text: 'Beacon relay', height: 28 },
    { id: 'player-count', role: 'status', text: `${count} player${count === 1 ? '' : 's'}${labels.length ? ': ' + labels.join(', ') : ''}`, height: 24 },
    { id: 'beacon-status', role: 'status', text: open ? 'Gate open' : active ? 'Beacon active' : 'Beacon waiting', height: 24 },
    { id: 'beacon-charge', role: 'progressbar', label: `Charge ${filled} of ${full}`, text: `Charge ${filled}/${full}`, valueMin: 0, valueNow: filled, valueMax: full, height: 24 },
    { id: 'hud-space', grow: 1 },
    { id: 'beacon-interact', role: 'button', label: 'Interact with beacon', text: 'Interact', action: 'interact', height: 48, disabled: open },
  ] };
}
