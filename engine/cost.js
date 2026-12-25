// What a scene costs to draw, what in it costs most, and what to do about it: for the genie, after a test.
import { geometryBytes, textureBytes } from './profile.js';

/** About what a mid-range phone draws at a steady 30 frames a second and what a page may keep in its memory. */
export const PHONE = { draws: 250, triangles: 450_000, pictures: 128 * 2 ** 20, bodies: 12, lamps: 4 };
const ENGINE = new Set(['terrain', 'outline', 'BufferGeometry']); // made by the kit for the most part: only their number is the game's choice
const TOGETHER = 6; // so many equal things are drawn in one go (flock.js)
const round = { SphereGeometry: 'fewer segments, such as 16 by 12', IcosahedronGeometry: 'detail 1 or 2', TorusGeometry: 'fewer segments', TorusKnotGeometry: 'fewer segments', CylinderGeometry: '12 segments around', CapsuleGeometry: 'fewer segments', LatheGeometry: 'fewer segments', PlaneGeometry: 'fewer segments', TubeGeometry: 'fewer segments' };

const nameOf = (o) => { for (let p = o; p && !p.isScene; p = p.parent) if (p.name) return p.name; return o.geometry?.type ?? o.type; };
const shown = (o) => { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; };

export function sceneCost(THREE, scene) {
  const kinds = new Map(), pictures = new Map(), total = { draws: 0, triangles: 0, pictures: 0, shapes: 0, bodies: 0, lamps: 0 }, shapes = new Set();
  scene.traverse((o) => {
    if (o.isLight && o.castShadow && !o.isDirectionalLight && shown(o)) total.lamps++;
    if (!(o.isMesh || o.isPoints || o.isLine) || !o.geometry?.attributes?.position || !shown(o)) return;
    const g = o.geometry, many = o.isInstancedMesh ? o.count : 1, corners = Math.min(g.drawRange.count, (g.index ?? g.attributes.position).count);
    const triangles = o.isMesh ? Math.round(corners / 3) * many : 0, name = String(nameOf(o)).replace(/[^\w :.#-]/g, '').slice(0, 40) || 'thing';
    const parts = Array.isArray(o.material) ? Math.max(1, g.groups.length) : 1, materials = [o.material].flat().filter(Boolean);
    const key = `${name}|${g.type}|${corners}|${materials.length}`, k = kinds.get(key) ?? kinds.set(key, { name, type: g.type, things: 0, copies: 0, triangles: 0, each: Math.round(corners / 3), clear: 0, bodies: 0, parts, looks: new Set() }).get(key);
    k.things++; k.copies += many; k.triangles += triangles; if (materials.some((m) => m.transparent)) k.clear++; if (o.isSkinnedMesh) { k.bodies++; total.bodies++; }
    for (const m of materials) k.looks.add(`${m.type} ${m.color?.getHex()} ${m.map?.id} ${m.roughness}`);
    if (!shapes.has(g)) { shapes.add(g); total.shapes += geometryBytes(g); }
    for (const m of materials) for (const slot in m) { const t = m[slot]; if (t?.isTexture && !t.isRenderTargetTexture && !pictures.has(t.source)) pictures.set(t.source, { name, bytes: textureBytes(THREE, t), side: Math.max(t.image?.width ?? 0, t.image?.height ?? 0) }); }
  });
  for (const k of kinds.values()) {
    // equal and solid things are drawn together; one group for each look
    k.draws = (k.clear || k.bodies || k.parts > 1 ? k.things : Math.min(k.things, k.things >= TOGETHER * k.looks.size ? k.looks.size : k.things)) * k.parts;
    total.draws += k.draws; total.triangles += k.triangles; k.looks = k.looks.size;
  }
  for (const p of pictures.values()) total.pictures += p.bytes;
  return { total, kinds: [...kinds.values()], pictures: [...pictures.values()].sort((a, b) => b.bytes - a.bytes) };
}

const few = (n) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)} million` : n >= 10_000 ? `${Math.round(n / 1000)},000` : String(Math.round(n)));
/** What a phone cannot take, the largest first, each with a way out. Empty: all is well. */
export function costAdvice({ total, kinds, pictures }, limit = PHONE) {
  const out = [], most = (by) => kinds.filter((k) => k[by] > 0).sort((a, b) => b[by] - a[by]);
  if (total.triangles > limit.triangles) for (const k of most('triangles').slice(0, 3)) {
    if (k.triangles < limit.triangles * 0.15) break;
    out.push({ over: total.triangles / limit.triangles, text: `${few(k.triangles)} triangles: ${k.copies} x "${k.name}" with ${few(k.each)} each. ${round[k.type] && k.each > 250 && !ENGINE.has(k.name) ? `Use ${round[k.type]}` : 'Use fewer of them'}.` });
  }
  if (total.draws > limit.draws) for (const k of most('draws').slice(0, 3)) {
    if (k.draws < limit.draws * 0.1) break;
    const why = k.clear ? 'see-through things are drawn one by one: make them solid, or use one InstancedMesh or world.fx.emitter' : k.bodies ? 'bodies with bones are drawn one by one: have fewer, or anim.crowd for many of one kind'
      : k.parts > 1 ? 'several materials on one mesh: use one' : k.looks > 1 ? 'share one material among those that look alike' : 'share one geometry and one material, or use an InstancedMesh';
    out.push({ over: total.draws / limit.draws, text: `${k.draws} separate draws: "${k.name}"; ${why}.` });
  }
  if (total.pictures > limit.pictures) for (const p of pictures.slice(0, 2)) out.push({ over: total.pictures / limit.pictures, text: `${Math.round(p.bytes / 2 ** 20)} MB for one picture of ${p.side} pixels on "${p.name}". Half the size is a quarter of the memory; share pictures.` });
  if (total.bodies > limit.bodies) out.push({ over: total.bodies / limit.bodies, text: `${total.bodies} moving bodies with bones. Have fewer at a time, or remove those far away.` });
  if (total.lamps > limit.lamps) out.push({ over: total.lamps / limit.lamps, text: `${total.lamps} lamps with shadows; each draws the scene again. Leave shadows to one or two.` });
  return out.sort((a, b) => b.over - a.over).slice(0, 6).map((x) => x.text);
}
/** One plain line of JSON for the test that asks. */
export function costReport(THREE, scene) { const c = sceneCost(THREE, scene); return JSON.stringify({ ...c.total, advice: costAdvice(c) }); }
