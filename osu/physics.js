const RADIUS_SCALE = 0.9;
const pondSettings = {
  friction: 1.5,
  dropImpulse: 1,
  thickness: 0.5,
};

const SOLVER_ITERS = 3;
const HOLD_ITERS = 12;
const CORRECT_ITERS = 3;
const RESTITUTION = 0.08;
const WALL_BOUNCE = 0.72;
const SLOP = 0.35;
const CORRECT_PERCENT = 0.8;
const SIMPLIFY_RADIUS = 0.08;
const PAIR_MARGIN = 12;
const MAX_DRAG_SPEED = 16000;

function dist2(ax, ay, bx, by) {
  const dx = bx - ax;
  const dy = by - ay;
  return dx * dx + dy * dy;
}

function dist(ax, ay, bx, by) {
  return Math.sqrt(dist2(ax, ay, bx, by));
}

function objectRadius(object) {
  return object.radius * RADIUS_SCALE * pondSettings.thickness;
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function closestPointOnSegment(ax, ay, bx, by, px, py) {
  const abx = bx - ax;
  const aby = by - ay;
  const ab2 = abx * abx + aby * aby;
  if (ab2 < 1e-12) return [ax, ay];
  const t = clamp(((px - ax) * abx + (py - ay) * aby) / ab2, 0, 1);
  return [ax + abx * t, ay + aby * t];
}

function closestSegmentPoints(a0x, a0y, a1x, a1y, b0x, b0y, b1x, b1y) {
  const d1x = a1x - a0x;
  const d1y = a1y - a0y;
  const d2x = b1x - b0x;
  const d2y = b1y - b0y;
  const rx = a0x - b0x;
  const ry = a0y - b0y;
  const a = d1x * d1x + d1y * d1y;
  const e = d2x * d2x + d2y * d2y;
  const f = d2x * rx + d2y * ry;
  let s = 0;
  let t = 0;
  if (a < 1e-12 && e < 1e-12) {
    return [a0x, a0y, b0x, b0y];
  }
  if (a < 1e-12) {
    t = clamp(f / e, 0, 1);
  } else {
    const c = d1x * rx + d1y * ry;
    if (e < 1e-12) {
      s = clamp(-c / a, 0, 1);
    } else {
      const b = d1x * d2x + d1y * d2y;
      const denom = a * e - b * b;
      s = denom !== 0 ? clamp((b * f - c * e) / denom, 0, 1) : 0;
      t = (b * s + f) / e;
      if (t < 0) {
        t = 0;
        s = clamp(-c / a, 0, 1);
      } else if (t > 1) {
        t = 1;
        s = clamp((b - c) / a, 0, 1);
      }
    }
  }
  return [a0x + d1x * s, a0y + d1y * s, b0x + d2x * t, b0y + d2y * t];
}

function chainsFromCapsules(capsules) {
  const chains = [];
  let current = null;
  for (const capsule of capsules) {
    const start = [capsule[0], capsule[1]];
    const end = [capsule[2], capsule[3]];
    if (!current || dist2(current[current.length - 1][0], current[current.length - 1][1], start[0], start[1]) > 0.0025) {
      current = [start, end];
      chains.push(current);
    } else {
      current.push(end);
    }
  }
  return chains;
}

function simplifyChain(chain, epsilon) {
  if (chain.length <= 2) return chain;
  const keep = new Array(chain.length).fill(false);
  keep[0] = true;
  keep[chain.length - 1] = true;
  const stack = [[0, chain.length - 1]];
  while (stack.length) {
    const [start, end] = stack.pop();
    const ax = chain[start][0];
    const ay = chain[start][1];
    const bx = chain[end][0];
    const by = chain[end][1];
    let best = 0;
    let bestI = -1;
    for (let i = start + 1; i < end; i++) {
      const q = closestPointOnSegment(ax, ay, bx, by, chain[i][0], chain[i][1]);
      const d = dist(chain[i][0], chain[i][1], q[0], q[1]);
      if (d > best) {
        best = d;
        bestI = i;
      }
    }
    if (best > epsilon && bestI >= 0) {
      keep[bestI] = true;
      stack.push([start, bestI], [bestI, end]);
    }
  }
  return chain.filter((_, i) => keep[i]);
}

function buildColliders(object) {
  const radius = objectRadius(object);
  const colliders = [];
  for (const circle of object.circles) {
    colliders.push({ kind: "circle", x: circle[0], y: -circle[1], r: radius });
  }
  const epsilon = Math.max(0.7, radius * SIMPLIFY_RADIUS);
  for (const chain of chainsFromCapsules(object.capsules)) {
    const flipped = chain.map((point) => [point[0], -point[1]]);
    const simple = simplifyChain(flipped, epsilon);
    for (let i = 0; i < simple.length - 1; i++) {
      colliders.push({
        kind: "capsule",
        x1: simple[i][0],
        y1: simple[i][1],
        x2: simple[i + 1][0],
        y2: simple[i + 1][1],
        r: radius,
      });
    }
  }
  return colliders;
}

function colliderArea(collider) {
  if (collider.kind === "circle") return Math.PI * collider.r * collider.r;
  if (collider.kind === "poly") return Math.abs(polyArea(collider.verts));
  const length = dist(collider.x1, collider.y1, collider.x2, collider.y2);
  return 2 * collider.r * length + Math.PI * collider.r * collider.r;
}

function makeWorldCollider(local) {
  if (local.kind === "circle") {
    return { kind: "circle", x: 0, y: 0, r: local.r, minX: 0, minY: 0, maxX: 0, maxY: 0 };
  }
  if (local.kind === "poly") {
    return {
      kind: "poly",
      verts: local.verts.map((point) => [point[0], point[1]]),
      r: 0,
      minX: 0,
      minY: 0,
      maxX: 0,
      maxY: 0,
    };
  }
  return {
    kind: "capsule",
    x1: 0,
    y1: 0,
    x2: 0,
    y2: 0,
    r: local.r,
    minX: 0,
    minY: 0,
    maxX: 0,
    maxY: 0,
  };
}

function pondBodyGeometry(object, scale) {
  if (object._pondGeometry && object._pondGeometry.scale === scale) return object._pondGeometry;
  const pickColliders = buildColliders(object).map((collider) => {
    if (collider.kind === "circle") {
      return { kind: "circle", x: collider.x * scale, y: collider.y * scale, r: collider.r * scale };
    }
    return {
      kind: "capsule",
      x1: collider.x1 * scale,
      y1: collider.y1 * scale,
      x2: collider.x2 * scale,
      y2: collider.y2 * scale,
      r: collider.r * scale,
    };
  });
  const samples = hullSamples(pickColliders);
  const hull = concaveHull(samples, Math.max(18, (pickColliders[0] ? pickColliders[0].r : 16) * 1.6));
  const convex = limitHull(convexHull(samples), 10);
  const colliders = hull.length >= 3
    ? [{ kind: "poly", verts: hull.map((point) => [point[0], point[1]]), r: 0 }]
    : pickColliders;
  let mass = 0;
  let inertia = 0;
  for (const collider of pickColliders) {
    const area = colliderArea(collider);
    mass += area;
    if (collider.kind === "circle") {
      const local = collider.x * collider.x + collider.y * collider.y;
      inertia += area * (0.5 * collider.r * collider.r + local);
    } else {
      const mx = (collider.x1 + collider.x2) / 2;
      const my = (collider.y1 + collider.y2) / 2;
      const length = dist(collider.x1, collider.y1, collider.x2, collider.y2);
      inertia += area * ((length * length) / 12 + collider.r * collider.r + mx * mx + my * my);
    }
  }
  const geometry = {
    scale,
    pickColliders,
    hull,
    convex,
    colliders,
    mass: Math.max(mass, 1),
    inertia: Math.max(inertia, 1),
  };
  object._pondGeometry = geometry;
  return geometry;
}

function makeBody(object, pose) {
  const scale = pose.scale;
  const geometry = pondBodyGeometry(object, scale);
  const pickColliders = geometry.pickColliders;
  const hull = geometry.hull;
  const convex = geometry.convex;
  const colliders = geometry.colliders;
  const mass = geometry.mass;
  const inertia = geometry.inertia;
  const body = {
    object,
    color: pose.color,
    scale,
    x: pose.x,
    y: pose.y,
    angle: pose.angle || 0,
    vx: 0,
    vy: 0,
    omega: 0,
    mass,
    invMass: 1 / mass,
    inertia,
    invInertia: 1 / inertia,
    colliders,
    world: colliders.map(makeWorldCollider),
    pickColliders,
    pickWorld: pickColliders.map(makeWorldCollider),
    hull,
    convex,
    worldHull: [],
    worldConvex: [],
    hullBox: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    boundR: 0,
    aabb: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
    pickSyncX: NaN,
    pickSyncY: NaN,
    pickSyncAngle: NaN,
    held: false,
    dragTargetX: pose.x,
    dragTargetY: pose.y,
    dragVx: 0,
    dragVy: 0,
    syncX: NaN,
    syncY: NaN,
    syncAngle: NaN,
  };
  syncBody(body);
  return body;
}

function syncBody(body) {
  if (body.syncX === body.x && body.syncY === body.y && body.syncAngle === body.angle) return;
  const c = Math.cos(body.angle);
  const s = Math.sin(body.angle);
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < body.colliders.length; i++) {
    const local = body.colliders[i];
    const world = body.world[i];
    if (local.kind === "circle") {
      const x = body.x + c * local.x - s * local.y;
      const y = body.y + s * local.x + c * local.y;
      world.x = x;
      world.y = y;
      world.minX = x - local.r;
      world.minY = y - local.r;
      world.maxX = x + local.r;
      world.maxY = y + local.r;
    } else if (local.kind === "poly") {
      let pMinX = Infinity;
      let pMinY = Infinity;
      let pMaxX = -Infinity;
      let pMaxY = -Infinity;
      for (let v = 0; v < local.verts.length; v++) {
        const x = body.x + c * local.verts[v][0] - s * local.verts[v][1];
        const y = body.y + s * local.verts[v][0] + c * local.verts[v][1];
        world.verts[v][0] = x;
        world.verts[v][1] = y;
        if (x < pMinX) pMinX = x;
        if (y < pMinY) pMinY = y;
        if (x > pMaxX) pMaxX = x;
        if (y > pMaxY) pMaxY = y;
      }
      world.minX = pMinX;
      world.minY = pMinY;
      world.maxX = pMaxX;
      world.maxY = pMaxY;
    } else {
      const x1 = body.x + c * local.x1 - s * local.y1;
      const y1 = body.y + s * local.x1 + c * local.y1;
      const x2 = body.x + c * local.x2 - s * local.y2;
      const y2 = body.y + s * local.x2 + c * local.y2;
      world.x1 = x1;
      world.y1 = y1;
      world.x2 = x2;
      world.y2 = y2;
      world.minX = Math.min(x1, x2) - local.r;
      world.minY = Math.min(y1, y2) - local.r;
      world.maxX = Math.max(x1, x2) + local.r;
      world.maxY = Math.max(y1, y2) + local.r;
    }
    if (world.minX < minX) minX = world.minX;
    if (world.minY < minY) minY = world.minY;
    if (world.maxX > maxX) maxX = world.maxX;
    if (world.maxY > maxY) maxY = world.maxY;
  }
  body.aabb.minX = minX;
  body.aabb.minY = minY;
  body.aabb.maxX = maxX;
  body.aabb.maxY = maxY;
  body.boundR = Math.hypot(Math.max(Math.abs(minX - body.x), Math.abs(maxX - body.x)), Math.max(Math.abs(minY - body.y), Math.abs(maxY - body.y)));
  if (body.worldHull.length !== body.hull.length) {
    body.worldHull = body.hull.map((point) => [point[0], point[1]]);
  }
  if (body.worldConvex.length !== body.convex.length) {
    body.worldConvex = body.convex.map((point) => [point[0], point[1]]);
  }
  let hMinX = Infinity;
  let hMinY = Infinity;
  let hMaxX = -Infinity;
  let hMaxY = -Infinity;
  for (let i = 0; i < body.hull.length; i++) {
    const x = body.x + c * body.hull[i][0] - s * body.hull[i][1];
    const y = body.y + s * body.hull[i][0] + c * body.hull[i][1];
    body.worldHull[i][0] = x;
    body.worldHull[i][1] = y;
    if (x < hMinX) hMinX = x;
    if (y < hMinY) hMinY = y;
    if (x > hMaxX) hMaxX = x;
    if (y > hMaxY) hMaxY = y;
  }
  if (body.hull.length >= 3) {
    body.hullBox.minX = hMinX;
    body.hullBox.minY = hMinY;
    body.hullBox.maxX = hMaxX;
    body.hullBox.maxY = hMaxY;
  } else {
    body.hullBox.minX = minX;
    body.hullBox.minY = minY;
    body.hullBox.maxX = maxX;
    body.hullBox.maxY = maxY;
  }
  for (let i = 0; i < body.convex.length; i++) {
    body.worldConvex[i][0] = body.x + c * body.convex[i][0] - s * body.convex[i][1];
    body.worldConvex[i][1] = body.y + s * body.convex[i][0] + c * body.convex[i][1];
  }
  body.syncX = body.x;
  body.syncY = body.y;
  body.syncAngle = body.angle;
}

function syncPick(body) {
  syncBody(body);
  if (body.pickSyncX === body.x && body.pickSyncY === body.y && body.pickSyncAngle === body.angle) return;
  const c = Math.cos(body.angle);
  const s = Math.sin(body.angle);
  for (let i = 0; i < body.pickColliders.length; i++) {
    const local = body.pickColliders[i];
    const world = body.pickWorld[i];
    if (local.kind === "circle") {
      world.x = body.x + c * local.x - s * local.y;
      world.y = body.y + s * local.x + c * local.y;
    } else {
      world.x1 = body.x + c * local.x1 - s * local.y1;
      world.y1 = body.y + s * local.x1 + c * local.y1;
      world.x2 = body.x + c * local.x2 - s * local.y2;
      world.y2 = body.y + s * local.x2 + c * local.y2;
    }
  }
  body.pickSyncX = body.x;
  body.pickSyncY = body.y;
  body.pickSyncAngle = body.angle;
}

function bodyAabb(body) {
  syncBody(body);
  return body.aabb;
}

function aabbOverlap(a, b, margin = 0) {
  return (
    a.minX <= b.maxX + margin &&
    a.maxX + margin >= b.minX &&
    a.minY <= b.maxY + margin &&
    a.maxY + margin >= b.minY
  );
}

function cross(ax, ay, bx, by, cx, cy) {
  return (bx - ax) * (cy - ay) - (by - ay) * (cx - ax);
}

function convexHull(points) {
  const pts = points
    .map((point) => [point[0], point[1]])
    .sort((a, b) => a[0] - b[0] || a[1] - b[1]);
  if (pts.length <= 2) return pts;
  const lower = [];
  for (const point of pts) {
    while (lower.length >= 2 && cross(lower[lower.length - 2][0], lower[lower.length - 2][1], lower[lower.length - 1][0], lower[lower.length - 1][1], point[0], point[1]) <= 0) {
      lower.pop();
    }
    lower.push(point);
  }
  const upper = [];
  for (let i = pts.length - 1; i >= 0; i--) {
    const point = pts[i];
    while (upper.length >= 2 && cross(upper[upper.length - 2][0], upper[upper.length - 2][1], upper[upper.length - 1][0], upper[upper.length - 1][1], point[0], point[1]) <= 0) {
      upper.pop();
    }
    upper.push(point);
  }
  lower.pop();
  upper.pop();
  return lower.concat(upper);
}

function concaveHull(points, maxEdge) {
  const hull = limitHull(convexHull(points), 14);
  if (hull.length < 3) return hull;
  const used = new Set(hull.map((point) => point[0] + "," + point[1]));
  let changed = true;
  while (changed && hull.length < 18) {
    changed = false;
    for (let i = 0; i < hull.length; i++) {
      const a = hull[i];
      const b = hull[(i + 1) % hull.length];
      const edge = dist(a[0], a[1], b[0], b[1]);
      if (edge <= maxEdge) continue;
      let best = null;
      let bestDist = edge * 0.45;
      for (const point of points) {
        const key = point[0] + "," + point[1];
        if (used.has(key)) continue;
        const q = closestPointOnSegment(a[0], a[1], b[0], b[1], point[0], point[1]);
        const d = dist(point[0], point[1], q[0], q[1]);
        if (d >= bestDist) continue;
        const side = cross(a[0], a[1], b[0], b[1], point[0], point[1]);
        if (side <= 0) continue;
        best = point;
        bestDist = d;
      }
      if (!best) continue;
      hull.splice(i + 1, 0, [best[0], best[1]]);
      used.add(best[0] + "," + best[1]);
      changed = true;
      break;
    }
  }
  return hull;
}

function hullSamples(colliders) {
  const points = [];
  for (const collider of colliders) {
    if (collider.kind === "circle") {
      for (let i = 0; i < 8; i++) {
        const angle = (i / 8) * Math.PI * 2;
        points.push([
          collider.x + Math.cos(angle) * collider.r,
          collider.y + Math.sin(angle) * collider.r,
        ]);
      }
      continue;
    }
    const dx = collider.x2 - collider.x1;
    const dy = collider.y2 - collider.y1;
    const length = Math.hypot(dx, dy) || 1;
    const nx = (-dy / length) * collider.r;
    const ny = (dx / length) * collider.r;
    points.push(
      [collider.x1 + nx, collider.y1 + ny],
      [collider.x1 - nx, collider.y1 - ny],
      [collider.x2 + nx, collider.y2 + ny],
      [collider.x2 - nx, collider.y2 - ny],
      [collider.x1 - (dx / length) * collider.r, collider.y1 - (dy / length) * collider.r],
      [collider.x2 + (dx / length) * collider.r, collider.y2 + (dy / length) * collider.r]
    );
  }
  return points;
}

function buildHull(colliders) {
  const radius = colliders.length ? colliders[0].r : 16;
  return concaveHull(hullSamples(colliders), Math.max(18, radius * 1.6));
}

function limitHull(hull, maxVerts) {
  if (hull.length <= maxVerts) return hull;
  const out = [];
  for (let i = 0; i < maxVerts; i++) {
    out.push(hull[Math.round((i * hull.length) / maxVerts) % hull.length]);
  }
  return out;
}

function polyArea(poly) {
  let area = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    area += a[0] * b[1] - b[0] * a[1];
  }
  return area * 0.5;
}

function ensureCCW(poly) {
  return polyArea(poly) < 0 ? poly.slice().reverse() : poly.map((point) => [point[0], point[1]]);
}

function pointInTriangle(px, py, a, b, c) {
  const c1 = cross(a[0], a[1], b[0], b[1], px, py);
  const c2 = cross(b[0], b[1], c[0], c[1], px, py);
  const c3 = cross(c[0], c[1], a[0], a[1], px, py);
  return c1 >= 0 && c2 >= 0 && c3 >= 0;
}

function earClip(poly) {
  const verts = ensureCCW(poly);
  const triangles = [];
  let guard = 0;
  while (verts.length > 3 && guard++ < 64) {
    let clipped = false;
    for (let i = 0; i < verts.length; i++) {
      const prev = verts[(i + verts.length - 1) % verts.length];
      const curr = verts[i];
      const next = verts[(i + 1) % verts.length];
      if (cross(prev[0], prev[1], curr[0], curr[1], next[0], next[1]) <= 0) continue;
      let blocked = false;
      for (let j = 0; j < verts.length; j++) {
        if (j === i || j === (i + verts.length - 1) % verts.length || j === (i + 1) % verts.length) continue;
        if (pointInTriangle(verts[j][0], verts[j][1], prev, curr, next)) {
          blocked = true;
          break;
        }
      }
      if (blocked) continue;
      triangles.push([prev, curr, next]);
      verts.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (verts.length === 3) triangles.push([verts[0], verts[1], verts[2]]);
  return triangles;
}

function isConvexPoly(poly) {
  if (poly.length < 3) return false;
  let sign = 0;
  for (let i = 0; i < poly.length; i++) {
    const z = cross(
      poly[i][0],
      poly[i][1],
      poly[(i + 1) % poly.length][0],
      poly[(i + 1) % poly.length][1],
      poly[(i + 2) % poly.length][0],
      poly[(i + 2) % poly.length][1]
    );
    if (Math.abs(z) < 1e-8) continue;
    if (!sign) sign = z > 0 ? 1 : -1;
    else if ((z > 0 ? 1 : -1) !== sign) return false;
  }
  return true;
}

function sharedEdge(a, b) {
  for (let i = 0; i < a.length; i++) {
    const a0 = a[i];
    const a1 = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j++) {
      const b0 = b[j];
      const b1 = b[(j + 1) % b.length];
      if (dist2(a0[0], a0[1], b1[0], b1[1]) < 1e-8 && dist2(a1[0], a1[1], b0[0], b0[1]) < 1e-8) {
        return [i, j];
      }
    }
  }
  return null;
}

function mergePolys(a, b, edge) {
  const out = [];
  for (let i = 0; i < a.length; i++) {
    out.push(a[(edge[0] + 1 + i) % a.length]);
    if (i === a.length - 1) break;
  }
  for (let i = 1; i < b.length - 1; i++) {
    out.push(b[(edge[1] + 1 + i) % b.length]);
  }
  return ensureCCW(out);
}

function convexPieces(hull) {
  if (hull.length < 3) return [];
  const pieces = earClip(hull);
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < pieces.length && !merged; i++) {
      for (let j = i + 1; j < pieces.length; j++) {
        const edge = sharedEdge(pieces[i], pieces[j]);
        if (!edge) continue;
        const combined = mergePolys(pieces[i], pieces[j], edge);
        if (!isConvexPoly(combined)) continue;
        pieces[i] = combined;
        pieces.splice(j, 1);
        merged = true;
        break;
      }
    }
  }
  return pieces;
}

function hullColliders(colliders) {
  const hull = buildHull(colliders);
  const pieces = convexPieces(hull);
  if (!pieces.length) return { hull, colliders };
  return {
    hull,
    colliders: pieces.map((verts) => ({ kind: "poly", verts, r: 0 })),
  };
}

function pointInPoly(poly, x, y) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i][0];
    const yi = poly[i][1];
    const xj = poly[j][0];
    const yj = poly[j][1];
    const hit = yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-16) + xi;
    if (hit) inside = !inside;
  }
  return inside;
}

function segmentsIntersect(a0x, a0y, a1x, a1y, b0x, b0y, b1x, b1y) {
  const d1 = cross(a0x, a0y, a1x, a1y, b0x, b0y);
  const d2 = cross(a0x, a0y, a1x, a1y, b1x, b1y);
  const d3 = cross(b0x, b0y, b1x, b1y, a0x, a0y);
  const d4 = cross(b0x, b0y, b1x, b1y, a1x, a1y);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

function polyDistance(a, b) {
  let best = Infinity;
  for (const point of a) {
    for (let i = 0; i < b.length; i++) {
      const q = closestPointOnSegment(b[i][0], b[i][1], b[(i + 1) % b.length][0], b[(i + 1) % b.length][1], point[0], point[1]);
      best = Math.min(best, dist2(point[0], point[1], q[0], q[1]));
    }
  }
  for (const point of b) {
    for (let i = 0; i < a.length; i++) {
      const q = closestPointOnSegment(a[i][0], a[i][1], a[(i + 1) % a.length][0], a[(i + 1) % a.length][1], point[0], point[1]);
      best = Math.min(best, dist2(point[0], point[1], q[0], q[1]));
    }
  }
  return Math.sqrt(best);
}

function hullOverlap(a, b, boxA, boxB) {
  if (a.length < 3 || b.length < 3) return true;
  if (boxA && boxB && !aabbOverlap(boxA, boxB, 0)) return false;
  for (let i = 0; i < a.length; i++) {
    const point = a[i];
    if (boxB && (point[0] < boxB.minX || point[0] > boxB.maxX || point[1] < boxB.minY || point[1] > boxB.maxY)) continue;
    if (pointInPoly(b, point[0], point[1])) return true;
  }
  for (let i = 0; i < b.length; i++) {
    const point = b[i];
    if (boxA && (point[0] < boxA.minX || point[0] > boxA.maxX || point[1] < boxA.minY || point[1] > boxA.maxY)) continue;
    if (pointInPoly(a, point[0], point[1])) return true;
  }
  for (let i = 0; i < a.length; i++) {
    const a0 = a[i];
    const a1 = a[(i + 1) % a.length];
    const aMinX = a0[0] < a1[0] ? a0[0] : a1[0];
    const aMaxX = a0[0] > a1[0] ? a0[0] : a1[0];
    const aMinY = a0[1] < a1[1] ? a0[1] : a1[1];
    const aMaxY = a0[1] > a1[1] ? a0[1] : a1[1];
    if (boxB && (aMaxX < boxB.minX || aMinX > boxB.maxX || aMaxY < boxB.minY || aMinY > boxB.maxY)) continue;
    for (let j = 0; j < b.length; j++) {
      const b0 = b[j];
      const b1 = b[(j + 1) % b.length];
      const bMinX = b0[0] < b1[0] ? b0[0] : b1[0];
      const bMaxX = b0[0] > b1[0] ? b0[0] : b1[0];
      const bMinY = b0[1] < b1[1] ? b0[1] : b1[1];
      const bMaxY = b0[1] > b1[1] ? b0[1] : b1[1];
      if (aMaxX < bMinX || aMinX > bMaxX || aMaxY < bMinY || aMinY > bMaxY) continue;
      if (segmentsIntersect(a0[0], a0[1], a1[0], a1[1], b0[0], b0[1], b1[0], b1[1])) return true;
    }
  }
  return false;
}

function circleContact(ax, ay, ar, bx, by, br) {
  const dx = bx - ax;
  const dy = by - ay;
  const distance2 = dx * dx + dy * dy;
  const radius = ar + br;
  if (distance2 >= radius * radius) return null;
  if (distance2 < 1e-16) {
    return { nx: 1, ny: 0, px: ax, py: ay, penetration: radius };
  }
  const distance = Math.sqrt(distance2);
  const nx = dx / distance;
  const ny = dy / distance;
  return {
    nx,
    ny,
    px: ax + nx * ar,
    py: ay + ny * ar,
    penetration: radius - distance,
  };
}

function closestPointOnPoly(poly, x, y) {
  let best = Infinity;
  let qx = poly[0][0];
  let qy = poly[0][1];
  let inside = pointInPoly(poly, x, y);
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const q = closestPointOnSegment(a[0], a[1], b[0], b[1], x, y);
    const d = dist2(x, y, q[0], q[1]);
    if (d < best) {
      best = d;
      qx = q[0];
      qy = q[1];
    }
  }
  return { x: qx, y: qy, inside, dist: Math.sqrt(best) };
}

function satPoly(a, b) {
  let minOverlap = Infinity;
  let nx = 0;
  let ny = 0;
  for (let p = 0; p < 2; p++) {
    const poly = p === 0 ? a : b;
    for (let i = 0; i < poly.length; i++) {
      const p0 = poly[i];
      const p1 = poly[(i + 1) % poly.length];
      let ax = p0[1] - p1[1];
      let ay = p1[0] - p0[0];
      const length = Math.sqrt(ax * ax + ay * ay) || 1;
      ax /= length;
      ay /= length;
      let minA = Infinity;
      let maxA = -Infinity;
      let minB = Infinity;
      let maxB = -Infinity;
      for (let k = 0; k < a.length; k++) {
        const d = a[k][0] * ax + a[k][1] * ay;
        if (d < minA) minA = d;
        if (d > maxA) maxA = d;
      }
      for (let k = 0; k < b.length; k++) {
        const d = b[k][0] * ax + b[k][1] * ay;
        if (d < minB) minB = d;
        if (d > maxB) maxB = d;
      }
      const overlap = Math.min(maxA, maxB) - Math.max(minA, minB);
      if (overlap <= 0) return null;
      if (overlap < minOverlap) {
        minOverlap = overlap;
        nx = ax;
        ny = ay;
      }
    }
  }
  let acx = 0;
  let acy = 0;
  let bcx = 0;
  let bcy = 0;
  for (let i = 0; i < a.length; i++) {
    acx += a[i][0];
    acy += a[i][1];
  }
  for (let i = 0; i < b.length; i++) {
    bcx += b[i][0];
    bcy += b[i][1];
  }
  acx /= a.length;
  acy /= a.length;
  bcx /= b.length;
  bcy /= b.length;
  if ((bcx - acx) * nx + (bcy - acy) * ny < 0) {
    nx = -nx;
    ny = -ny;
  }
  let best = -Infinity;
  let px = b[0][0];
  let py = b[0][1];
  for (let i = 0; i < b.length; i++) {
    const d = b[i][0] * nx + b[i][1] * ny;
    if (d > best) {
      best = d;
      px = b[i][0];
      py = b[i][1];
    }
  }
  return { nx, ny, px, py, penetration: minOverlap };
}

function collidePolyCircle(poly, circle) {
  const closest = closestPointOnPoly(poly.verts, circle.x, circle.y);
  if (!closest.inside && closest.dist >= circle.r) return null;
  if (closest.inside) {
    const nx = closest.x === circle.x && closest.y === circle.y ? 1 : (closest.x - circle.x) / (closest.dist || 1);
    const ny = closest.x === circle.x && closest.y === circle.y ? 0 : (closest.y - circle.y) / (closest.dist || 1);
    return {
      nx,
      ny,
      px: closest.x,
      py: closest.y,
      penetration: circle.r + closest.dist,
    };
  }
  return circleContact(closest.x, closest.y, 0, circle.x, circle.y, circle.r);
}

function collidePolyCapsule(poly, capsule) {
  const closestA = closestPointOnPoly(poly.verts, capsule.x1, capsule.y1);
  const closestB = closestPointOnPoly(poly.verts, capsule.x2, capsule.y2);
  let best = closestA.dist < closestB.dist ? closestA : closestB;
  let sx = closestA.dist < closestB.dist ? capsule.x1 : capsule.x2;
  let sy = closestA.dist < closestB.dist ? capsule.y1 : capsule.y2;
  for (let i = 0; i < poly.verts.length; i++) {
    const a = poly.verts[i];
    const b = poly.verts[(i + 1) % poly.verts.length];
    const pair = closestSegmentPoints(a[0], a[1], b[0], b[1], capsule.x1, capsule.y1, capsule.x2, capsule.y2);
    const d = dist(pair[0], pair[1], pair[2], pair[3]);
    if (d < best.dist) {
      best = { x: pair[0], y: pair[1], inside: false, dist: d };
      sx = pair[2];
      sy = pair[3];
    }
  }
  if (pointInPoly(poly.verts, (capsule.x1 + capsule.x2) / 2, (capsule.y1 + capsule.y2) / 2)) {
    best.inside = true;
  }
  if (!best.inside && best.dist >= capsule.r) return null;
  if (best.inside) {
    const distSafe = best.dist || 1;
    return {
      nx: (best.x - sx) / distSafe,
      ny: (best.y - sy) / distSafe,
      px: best.x,
      py: best.y,
      penetration: capsule.r + best.dist,
    };
  }
  return circleContact(best.x, best.y, 0, sx, sy, capsule.r);
}

function collideWorld(a, b) {
  if (a.kind === "poly" && b.kind === "poly") return satPoly(a.verts, b.verts);
  if (a.kind === "poly" && b.kind === "circle") return collidePolyCircle(a, b);
  if (a.kind === "circle" && b.kind === "poly") {
    const hit = collidePolyCircle(b, a);
    if (!hit) return null;
    return { nx: -hit.nx, ny: -hit.ny, px: hit.px, py: hit.py, penetration: hit.penetration };
  }
  if (a.kind === "poly" && b.kind === "capsule") return collidePolyCapsule(a, b);
  if (a.kind === "capsule" && b.kind === "poly") {
    const hit = collidePolyCapsule(b, a);
    if (!hit) return null;
    return { nx: -hit.nx, ny: -hit.ny, px: hit.px, py: hit.py, penetration: hit.penetration };
  }
  if (a.kind === "circle" && b.kind === "circle") {
    return circleContact(a.x, a.y, a.r, b.x, b.y, b.r);
  }
  if (a.kind === "circle" && b.kind === "capsule") {
    const q = closestPointOnSegment(b.x1, b.y1, b.x2, b.y2, a.x, a.y);
    return circleContact(a.x, a.y, a.r, q[0], q[1], b.r);
  }
  if (a.kind === "capsule" && b.kind === "circle") {
    const hit = collideWorld(b, a);
    if (!hit) return null;
    return { nx: -hit.nx, ny: -hit.ny, px: hit.px, py: hit.py, penetration: hit.penetration };
  }
  const closest = closestSegmentPoints(a.x1, a.y1, a.x2, a.y2, b.x1, b.y1, b.x2, b.y2);
  return circleContact(closest[0], closest[1], a.r, closest[2], closest[3], b.r);
}

function invMassOf(body) {
  return body.held ? body.invMass * 0.5 : body.invMass;
}

function invInertiaOf(body) {
  return body.held ? 0 : body.invInertia;
}

function velocityAt(body, px, py) {
  const rx = px - body.x;
  const ry = py - body.y;
  return [body.vx - body.omega * ry, body.vy + body.omega * rx];
}

function applyImpulse(body, ix, iy, px, py) {
  body.vx += ix * invMassOf(body);
  body.vy += iy * invMassOf(body);
  if (!body.held) {
    body.omega += ((px - body.x) * iy - (py - body.y) * ix) * body.invInertia;
  }
}

function resolveContact(bodyA, bodyB, contact) {
  const rax = contact.px - bodyA.x;
  const ray = contact.py - bodyA.y;
  const rbx = contact.px - bodyB.x;
  const rby = contact.py - bodyB.y;
  const va = velocityAt(bodyA, contact.px, contact.py);
  const vb = velocityAt(bodyB, contact.px, contact.py);
  const rvx = vb[0] - va[0];
  const rvy = vb[1] - va[1];
  const velAlongNormal = rvx * contact.nx + rvy * contact.ny;
  if (velAlongNormal > 0) return;

  const raCrossN = rax * contact.ny - ray * contact.nx;
  const rbCrossN = rbx * contact.ny - rby * contact.nx;
  const invMassA = invMassOf(bodyA);
  const invMassB = invMassOf(bodyB);
  const invInertiaA = invInertiaOf(bodyA);
  const invInertiaB = invInertiaOf(bodyB);
  const denom =
    invMassA + invMassB + raCrossN * raCrossN * invInertiaA + rbCrossN * rbCrossN * invInertiaB;
  if (denom <= 0) return;

  const impulse = (-(1 + RESTITUTION) * velAlongNormal) / denom;
  const ix = impulse * contact.nx;
  const iy = impulse * contact.ny;
  applyImpulse(bodyA, -ix, -iy, contact.px, contact.py);
  applyImpulse(bodyB, ix, iy, contact.px, contact.py);

  const tx = -contact.ny;
  const ty = contact.nx;
  const velAlongTangent = rvx * tx + rvy * ty;
  const raCrossT = rax * ty - ray * tx;
  const rbCrossT = rbx * ty - rby * tx;
  const denomT =
    invMassA + invMassB + raCrossT * raCrossT * invInertiaA + rbCrossT * rbCrossT * invInertiaB;
  if (denomT <= 0) return;
  let tangentImpulse = -velAlongTangent / denomT;
  const maxFriction = Math.abs(impulse) * pondSettings.friction;
  tangentImpulse = clamp(tangentImpulse, -maxFriction, maxFriction);
  applyImpulse(bodyA, -tangentImpulse * tx, -tangentImpulse * ty, contact.px, contact.py);
  applyImpulse(bodyB, tangentImpulse * tx, tangentImpulse * ty, contact.px, contact.py);
}

function positionalCorrection(bodyA, bodyB, contact) {
  const invMassA = invMassOf(bodyA);
  const invMassB = invMassOf(bodyB);
  const total = invMassA + invMassB;
  if (total <= 0) return;
  const correction = (Math.max(contact.penetration - SLOP, 0) * CORRECT_PERCENT) / total;
  const maxMove = 14;
  let moveA = correction * invMassA;
  let moveB = correction * invMassB;
  const farthest = Math.max(moveA, moveB);
  if (farthest > maxMove) {
    const scale = maxMove / farthest;
    moveA *= scale;
    moveB *= scale;
  }
  bodyA.x -= contact.nx * moveA;
  bodyA.y -= contact.ny * moveA;
  bodyB.x += contact.nx * moveB;
  bodyB.y += contact.ny * moveB;
}

const contactPool = [];
let contactCount = 0;
const pairPool = [];
let pairCount = 0;

function nextContact() {
  if (contactCount === contactPool.length) {
    contactPool.push({ a: null, b: null, nx: 0, ny: 0, px: 0, py: 0, penetration: 0 });
  }
  return contactPool[contactCount++];
}

function nextPair() {
  if (pairCount === pairPool.length) {
    pairPool.push({ a: null, b: null, ia: 0, ib: 0 });
  }
  return pairPool[pairCount++];
}

const HASH_CELL = 48;

function hashKey(cx, cy) {
  return cx * 73856093 ^ cy * 19349663;
}

function considerPair(bodyA, bodyB, i, j) {
  if (!aabbOverlap(bodyA.aabb, bodyB.aabb, PAIR_MARGIN)) return;
  const dx = bodyB.x - bodyA.x;
  const dy = bodyB.y - bodyA.y;
  const reach = bodyA.boundR + bodyB.boundR + PAIR_MARGIN;
  if (dx * dx + dy * dy > reach * reach) return;
  const pair = nextPair();
  pair.a = bodyA;
  pair.b = bodyB;
  pair.ia = i;
  pair.ib = j;
}

function gatherPairs(bodies, heldOnly = false) {
  pairCount = 0;
  for (let i = 0; i < bodies.length; i++) syncBody(bodies[i]);
  if (bodies.length < 18) {
    for (let i = 0; i < bodies.length; i++) {
      for (let j = i + 1; j < bodies.length; j++) {
        if (heldOnly && !bodies[i].held && !bodies[j].held) continue;
        considerPair(bodies[i], bodies[j], i, j);
      }
    }
    return;
  }
  const buckets = new Map();
  for (let i = 0; i < bodies.length; i++) {
    const box = bodies[i].aabb;
    const minCX = Math.floor((box.minX - PAIR_MARGIN) / HASH_CELL);
    const maxCX = Math.floor((box.maxX + PAIR_MARGIN) / HASH_CELL);
    const minCY = Math.floor((box.minY - PAIR_MARGIN) / HASH_CELL);
    const maxCY = Math.floor((box.maxY + PAIR_MARGIN) / HASH_CELL);
    for (let cy = minCY; cy <= maxCY; cy++) {
      for (let cx = minCX; cx <= maxCX; cx++) {
        const key = hashKey(cx, cy);
        let bucket = buckets.get(key);
        if (!bucket) {
          bucket = [];
          buckets.set(key, bucket);
        }
        bucket.push(i);
      }
    }
  }
  const seen = new Set();
  for (const bucket of buckets.values()) {
    for (let a = 0; a < bucket.length; a++) {
      for (let b = a + 1; b < bucket.length; b++) {
        const i = bucket[a] < bucket[b] ? bucket[a] : bucket[b];
        const j = bucket[a] < bucket[b] ? bucket[b] : bucket[a];
        if (heldOnly && !bodies[i].held && !bodies[j].held) continue;
        const id = i * bodies.length + j;
        if (seen.has(id)) continue;
        seen.add(id);
        considerPair(bodies[i], bodies[j], i, j);
      }
    }
  }
}

function collectContacts(bodies) {
  contactCount = 0;
  for (let i = 0; i < bodies.length; i++) syncBody(bodies[i]);
  for (let i = 0; i < pairCount; i++) {
    const pair = pairPool[i];
    const dx = pair.b.x - pair.a.x;
    const dy = pair.b.y - pair.a.y;
    const reach = pair.a.boundR + pair.b.boundR;
    if (dx * dx + dy * dy > reach * reach) continue;
    if (!aabbOverlap(pair.a.hullBox, pair.b.hullBox, 0)) continue;
    const hit = pair.a.worldConvex.length >= 3 && pair.b.worldConvex.length >= 3
      ? satPoly(pair.a.worldConvex, pair.b.worldConvex)
      : collideWorld(pair.a.world[0], pair.b.world[0]);
    if (!hit) continue;
    if (!hullOverlap(pair.a.worldHull, pair.b.worldHull, pair.a.hullBox, pair.b.hullBox)) continue;
    const contact = nextContact();
    contact.a = pair.a;
    contact.b = pair.b;
    contact.nx = hit.nx;
    contact.ny = hit.ny;
    contact.px = hit.px;
    contact.py = hit.py;
    contact.penetration = hit.penetration;
  }
}

function wallOverlap(body, width, height) {
  syncBody(body);
  let dx = 0;
  let dy = 0;
  if (body.aabb.minX < 0) dx = -body.aabb.minX;
  else if (body.aabb.maxX > width) dx = width - body.aabb.maxX;
  if (body.aabb.minY < 0) dy = -body.aabb.minY;
  else if (body.aabb.maxY > height) dy = height - body.aabb.maxY;
  return dx !== 0 || dy !== 0 ? { dx, dy } : null;
}

function collideWalls(body, width, height) {
  const hit = wallOverlap(body, width, height);
  if (!hit) return;
  body.x += hit.dx;
  body.y += hit.dy;
  if (body.held) {
    if (hit.dx !== 0) body.vx = 0;
    if (hit.dy !== 0) body.vy = 0;
    body.omega = 0;
    return;
  }
  if (hit.dx !== 0) body.vx = -body.vx * WALL_BOUNCE;
  if (hit.dy !== 0) body.vy = -body.vy * WALL_BOUNCE;
  body.omega *= 0.7;
}

function pullHeldVelocity(body, dt) {
  const step = Math.max(dt, 1 / 240);
  let vx = (body.dragTargetX - body.x) / step;
  let vy = (body.dragTargetY - body.y) / step;
  const speed = Math.hypot(vx, vy);
  if (speed > MAX_DRAG_SPEED) {
    const scale = MAX_DRAG_SPEED / speed;
    vx *= scale;
    vy *= scale;
  }
  body.vx = vx;
  body.vy = vy;
  body.omega = 0;
}

function correctWorld(bodies, width, height, walls, heldOnly = false) {
  gatherPairs(bodies, heldOnly);
  collectContacts(bodies);
  for (let i = 0; i < contactCount; i++) {
    const contact = contactPool[i];
    positionalCorrection(contact.a, contact.b, contact);
  }
  if (walls) {
    if (heldOnly) {
      for (const body of bodies) if (body.held) collideWalls(body, width, height);
    } else {
      for (const body of bodies) collideWalls(body, width, height);
    }
  }
}

function resolveHeld(bodies, held, width, height, walls) {
  const startX = held.x;
  const startY = held.y;
  const dx = held.dragTargetX - startX;
  const dy = held.dragTargetY - startY;
  const distance = Math.hypot(dx, dy);
  const radius = held.pickColliders.length ? held.pickColliders[0].r : 16;
  const maxStep = Math.max(4, radius * 0.35);
  const steps = Math.max(1, Math.min(HOLD_ITERS, Math.ceil(distance / maxStep) || 1));
  for (let iter = 1; iter <= steps; iter++) {
    const t = iter / steps;
    held.x = startX + dx * t;
    held.y = startY + dy * t;
    held.omega = 0;
    correctWorld(bodies, width, height, walls, true);
  }
  pullHeldVelocity(held, 1 / 60);
}

function integrate(body, dt) {
  if (body.held) pullHeldVelocity(body, dt);
  body.x += body.vx * dt;
  body.y += body.vy * dt;
  if (!body.held) body.angle += body.omega * dt;
  if (body.held) return;
  const damp = Math.exp(-1.8 * dt);
  const spinDamp = Math.exp(-2.2 * dt);
  body.vx *= damp;
  body.vy *= damp;
  body.omega *= spinDamp;
}

function stepWorld(bodies, width, height, dt, walls = true) {
  let held = null;
  for (const body of bodies) {
    integrate(body, dt);
    if (body.held) held = body;
  }
  gatherPairs(bodies);
  collectContacts(bodies);
  for (let iter = 0; iter < SOLVER_ITERS; iter++) {
    for (let i = 0; i < contactCount; i++) {
      const contact = contactPool[i];
      resolveContact(contact.a, contact.b, contact);
    }
  }
  for (let iter = 0; iter < CORRECT_ITERS; iter++) {
    correctWorld(bodies, width, height, walls);
  }
  if (held) resolveHeld(bodies, held, width, height, walls);
}

function beginDrag(body, x, y) {
  body.held = true;
  body.vx = 0;
  body.vy = 0;
  body.omega = 0;
  body.dragTargetX = body.x;
  body.dragTargetY = body.y;
  body.dragVx = 0;
  body.dragVy = 0;
  body.grabDX = body.x - x;
  body.grabDY = body.y - y;
}

function moveDrag(body, x, y, vx, vy) {
  body.dragTargetX = x + body.grabDX;
  body.dragTargetY = y + body.grabDY;
  body.dragVx = vx;
  body.dragVy = vy;
}

function endDrag(body) {
  if (!body.held) return;
  body.held = false;
  body.vx = body.dragVx * pondSettings.dropImpulse;
  body.vy = body.dragVy * pondSettings.dropImpulse;
}

function distanceToCollider(collider, x, y) {
  if (collider.kind === "circle") return dist(x, y, collider.x, collider.y) - collider.r;
  const q = closestPointOnSegment(collider.x1, collider.y1, collider.x2, collider.y2, x, y);
  return dist(x, y, q[0], q[1]) - collider.r;
}

function hitBody(body, x, y) {
  syncPick(body);
  const box = body.aabb;
  if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY) return false;
  for (const collider of body.pickWorld) {
    if (distanceToCollider(collider, x, y) <= 0) return true;
  }
  return false;
}

function nearestBodyDistance(body, x, y) {
  syncPick(body);
  let best = Infinity;
  for (const collider of body.pickWorld) {
    best = Math.min(best, distanceToCollider(collider, x, y));
  }
  return best;
}

window.RADIUS_SCALE = RADIUS_SCALE;
window.pondSettings = pondSettings;
window.objectRadius = objectRadius;
window.chainsFromCapsules = chainsFromCapsules;
window.makeBody = makeBody;
window.stepWorld = stepWorld;
window.hitBody = hitBody;
window.bodyAabb = bodyAabb;
window.nearestBodyDistance = nearestBodyDistance;
window.beginDrag = beginDrag;
window.moveDrag = moveDrag;
window.endDrag = endDrag;
