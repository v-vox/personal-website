const RADIUS_SCALE = 0.9;
const pondSettings = {
  friction: 1.5,
  dropImpulse: 1,
  thickness: 0.5,
};

const SOLVER_ITERS = 4;
const HOLD_ITERS = 12;
const CORRECT_ITERS = 3;
const RESTITUTION = 0.08;
const WALL_BOUNCE = 0.72;
const SLOP = 0.35;
const CORRECT_PERCENT = 0.8;
const SIMPLIFY_RADIUS = 0.28;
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
  const epsilon = Math.max(1.2, radius * SIMPLIFY_RADIUS);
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
  const length = dist(collider.x1, collider.y1, collider.x2, collider.y2);
  return 2 * collider.r * length + Math.PI * collider.r * collider.r;
}

function makeWorldCollider(local) {
  if (local.kind === "circle") {
    return { kind: "circle", x: 0, y: 0, r: local.r, minX: 0, minY: 0, maxX: 0, maxY: 0 };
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

function makeBody(object, pose) {
  const scale = pose.scale;
  const colliders = buildColliders(object).map((collider) => {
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
  let mass = 0;
  let inertia = 0;
  for (const collider of colliders) {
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
  mass = Math.max(mass, 1);
  inertia = Math.max(inertia, 1);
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
    aabb: { minX: 0, minY: 0, maxX: 0, maxY: 0 },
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
  body.syncX = body.x;
  body.syncY = body.y;
  body.syncAngle = body.angle;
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

function collideWorld(a, b) {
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

function gatherPairs(bodies) {
  pairCount = 0;
  for (let i = 0; i < bodies.length; i++) syncBody(bodies[i]);
  for (let i = 0; i < bodies.length; i++) {
    const bodyA = bodies[i];
    for (let j = i + 1; j < bodies.length; j++) {
      const bodyB = bodies[j];
      if (!aabbOverlap(bodyA.aabb, bodyB.aabb, PAIR_MARGIN)) continue;
      for (let ia = 0; ia < bodyA.world.length; ia++) {
        const colliderA = bodyA.world[ia];
        for (let ib = 0; ib < bodyB.world.length; ib++) {
          const colliderB = bodyB.world[ib];
          if (!aabbOverlap(colliderA, colliderB, PAIR_MARGIN)) continue;
          const pair = nextPair();
          pair.a = bodyA;
          pair.b = bodyB;
          pair.ia = ia;
          pair.ib = ib;
        }
      }
    }
  }
}

function collectContacts(bodies) {
  contactCount = 0;
  for (let i = 0; i < bodies.length; i++) syncBody(bodies[i]);
  for (let i = 0; i < pairCount; i++) {
    const pair = pairPool[i];
    const hit = collideWorld(pair.a.world[pair.ia], pair.b.world[pair.ib]);
    if (!hit) continue;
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

function correctWorld(bodies, width, height, walls) {
  gatherPairs(bodies);
  collectContacts(bodies);
  for (let i = 0; i < contactCount; i++) {
    const contact = contactPool[i];
    positionalCorrection(contact.a, contact.b, contact);
  }
  if (walls) {
    for (const body of bodies) collideWalls(body, width, height);
  }
}

function resolveHeld(bodies, held, width, height, walls) {
  const startX = held.x;
  const startY = held.y;
  const dx = held.dragTargetX - startX;
  const dy = held.dragTargetY - startY;
  const distance = Math.hypot(dx, dy);
  const radius = held.colliders.length ? held.colliders[0].r : 16;
  const maxStep = Math.max(4, radius * 0.35);
  const steps = Math.max(1, Math.min(HOLD_ITERS, Math.ceil(distance / maxStep) || 1));
  for (let iter = 1; iter <= steps; iter++) {
    const t = iter / steps;
    held.x = startX + dx * t;
    held.y = startY + dy * t;
    held.omega = 0;
    for (let pass = 0; pass < CORRECT_ITERS; pass++) {
      correctWorld(bodies, width, height, walls);
    }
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
  for (let iter = 0; iter < SOLVER_ITERS; iter++) {
    collectContacts(bodies);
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
  syncBody(body);
  const box = body.aabb;
  if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY) return false;
  for (const collider of body.world) {
    if (distanceToCollider(collider, x, y) <= 0) return true;
  }
  return false;
}

function nearestBodyDistance(body, x, y) {
  syncBody(body);
  let best = Infinity;
  for (const collider of body.world) {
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
