const CLICK_MS = 300;
const CLICK_SLOP = 8;

function shadeColor(hex, index) {
  const value = hex.replace("#", "");
  const shift = ((index % 5) - 2) * 5;
  return (
    "#" +
    [0, 2, 4]
      .map((offset) => {
        const channel = parseInt(value.slice(offset, offset + 2), 16) + shift;
        return Math.max(36, Math.min(82, channel)).toString(16).padStart(2, "0");
      })
      .join("")
  );
}

function drawPondObject(ctx, object, pose) {
  const radius = objectRadius(object);
  ctx.save();
  ctx.translate(pose.x, pose.y);
  ctx.rotate(pose.angle || 0);
  ctx.scale(pose.scale || 1, -(pose.scale || 1));
  ctx.lineCap = "round";
  ctx.lineJoin = "round";
  ctx.lineWidth = radius * 2;
  const base = pose.color || window.POND_COLORS[0];
  let shade = 0;
  for (const chain of chainsFromCapsules(object.capsules)) {
    ctx.strokeStyle = shadeColor(base, shade++);
    ctx.beginPath();
    ctx.moveTo(chain[0][0], chain[0][1]);
    for (let i = 1; i < chain.length; i++) ctx.lineTo(chain[i][0], chain[i][1]);
    ctx.stroke();
  }
  for (const circle of object.circles) {
    ctx.fillStyle = shadeColor(base, shade++);
    ctx.beginPath();
    ctx.arc(circle[0], circle[1], radius, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();
}

function objectSize(object) {
  return {
    width: object.bounds.maxX - object.bounds.minX,
    height: object.bounds.maxY - object.bounds.minY,
  };
}

function shuffledIndices(count) {
  const order = Array.from({ length: count }, (_, i) => i);
  for (let i = count - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [order[i], order[j]] = [order[j], order[i]];
  }
  return order;
}

function makeBitGrid(cols, rows) {
  const words = Math.max(1, Math.ceil(cols / 32));
  return { cols, rows, words, bits: new Uint32Array(words * rows) };
}

function worldPoint(lx, ly, scale, angle) {
  const x = lx * scale;
  const y = -ly * scale;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  return [c * x - s * y, s * x + c * y];
}

function stampDisk(grid, minX, minY, cell, x, y, radius) {
  const minCX = Math.max(0, Math.floor((x - radius - minX) / cell));
  const maxCX = Math.min(grid.cols - 1, Math.floor((x + radius - minX) / cell));
  const minCY = Math.max(0, Math.floor((y - radius - minY) / cell));
  const maxCY = Math.min(grid.rows - 1, Math.floor((y + radius - minY) / cell));
  const r2 = radius * radius;
  for (let cy = minCY; cy <= maxCY; cy++) {
    for (let cx = minCX; cx <= maxCX; cx++) {
      const dx = minX + (cx + 0.5) * cell - x;
      const dy = minY + (cy + 0.5) * cell - y;
      if (dx * dx + dy * dy > r2) continue;
      grid.bits[cy * grid.words + (cx >> 5)] |= 1 << (cx & 31);
    }
  }
}

function shapeExtent(object) {
  let maxR = 0;
  for (const circle of object.circles) {
    maxR = Math.max(maxR, Math.hypot(circle[0], circle[1]));
  }
  for (const capsule of object.capsules) {
    maxR = Math.max(maxR, Math.hypot(capsule[0], capsule[1]), Math.hypot(capsule[2], capsule[3]));
  }
  return maxR;
}

function rasterizeShape(object, scale, angle, cell) {
  const nestPad = 8;
  const radius = objectRadius(object) * scale + cell * 0.6 + nestPad;
  const extent = shapeExtent(object) * scale + radius + cell;
  const grid = makeBitGrid(Math.ceil((extent * 2) / cell), Math.ceil((extent * 2) / cell));
  for (const circle of object.circles) {
    const point = worldPoint(circle[0], circle[1], scale, angle);
    stampDisk(grid, -extent, -extent, cell, point[0], point[1], radius);
  }
  for (const chain of chainsFromCapsules(object.capsules)) {
    for (let i = 0; i < chain.length - 1; i++) {
      const a = worldPoint(chain[i][0], chain[i][1], scale, angle);
      const b = worldPoint(chain[i + 1][0], chain[i + 1][1], scale, angle);
      const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / (cell * 0.5)));
      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        stampDisk(grid, -extent, -extent, cell, a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, radius);
      }
    }
  }
  return { grid, minX: -extent, minY: -extent, cols: grid.cols, rows: grid.rows };
}

function stampRect(grid, cell, minX, minY, maxX, maxY) {
  if (maxX < minX) {
    const swapX = minX;
    minX = maxX;
    maxX = swapX;
  }
  if (maxY < minY) {
    const swapY = minY;
    minY = maxY;
    maxY = swapY;
  }
  const minCX = Math.max(0, Math.floor(minX / cell));
  const maxCX = Math.min(grid.cols - 1, Math.floor(maxX / cell));
  const minCY = Math.max(0, Math.floor(minY / cell));
  const maxCY = Math.min(grid.rows - 1, Math.floor(maxY / cell));
  if (minCX > maxCX || minCY > maxCY) return;
  for (let cy = minCY; cy <= maxCY; cy++) {
    for (let cx = minCX; cx <= maxCX; cx++) {
      grid.bits[cy * grid.words + (cx >> 5)] |= 1 << (cx & 31);
    }
  }
}

function blitShape(pond, shape, destX, destY, write) {
  if (destX < 0 || destY < 0 || destX + shape.cols > pond.cols || destY + shape.rows > pond.rows) {
    return false;
  }
  const shift = destX & 31;
  const wordShift = destX >> 5;
  for (let y = 0; y < shape.rows; y++) {
    const pondRow = (destY + y) * pond.words;
    const shapeRow = y * shape.grid.words;
    for (let w = 0; w < shape.grid.words; w++) {
      const bits = shape.grid.bits[shapeRow + w];
      if (!bits) continue;
      const lo = bits << shift;
      const hi = shift === 0 ? 0 : bits >>> (32 - shift);
      const pondIndex = pondRow + wordShift + w;
      if (pondIndex >= pondRow + pond.words) return false;
      if (!write && pond.bits[pondIndex] & lo) return false;
      if (hi) {
        if (pondIndex + 1 >= pondRow + pond.words) return false;
        if (!write && pond.bits[pondIndex + 1] & hi) return false;
      }
      if (write) {
        pond.bits[pondIndex] |= lo;
        if (hi) pond.bits[pondIndex + 1] |= hi;
      }
    }
  }
  return true;
}

function tryNestPose(pond, shape, cell, x, y) {
  const destX = Math.round((x + shape.minX) / cell);
  const destY = Math.round((y + shape.minY) / cell);
  if (!blitShape(pond, shape, destX, destY, false)) return false;
  blitShape(pond, shape, destX, destY, true);
  return true;
}

function findCornerInwardPose(pond, shape, width, height, cell) {
  const maxInset = Math.ceil(Math.max(width, height) / 2) + cell;
  for (let inset = 0; inset <= maxInset; inset += cell) {
    const left = Math.min(inset, width / 2);
    const right = Math.max(width - inset, width / 2);
    const top = Math.min(inset, height / 2);
    const bottom = Math.max(height - inset, height / 2);

    if (tryNestPose(pond, shape, cell, left, top)) return { x: left, y: top };
    if (tryNestPose(pond, shape, cell, right, top)) return { x: right, y: top };
    if (tryNestPose(pond, shape, cell, left, bottom)) return { x: left, y: bottom };
    if (tryNestPose(pond, shape, cell, right, bottom)) return { x: right, y: bottom };

    const tryEdgeFromCorners = (ax, ay, bx, by) => {
      const dx = bx - ax;
      const dy = by - ay;
      const length = Math.hypot(dx, dy);
      if (length < cell) return null;
      const steps = Math.max(1, Math.round(length / cell));
      for (let step = 1; step <= Math.floor(steps / 2); step++) {
        const t = step / steps;
        const x0 = ax + dx * t;
        const y0 = ay + dy * t;
        if (tryNestPose(pond, shape, cell, x0, y0)) return { x: x0, y: y0 };
        if (step < steps - step) {
          const x1 = ax + dx * (1 - t);
          const y1 = ay + dy * (1 - t);
          if (tryNestPose(pond, shape, cell, x1, y1)) return { x: x1, y: y1 };
        }
      }
      return null;
    };

    let found = tryEdgeFromCorners(left, top, right, top);
    if (found) return found;
    found = tryEdgeFromCorners(right, top, right, bottom);
    if (found) return found;
    found = tryEdgeFromCorners(left, bottom, right, bottom);
    if (found) return found;
    found = tryEdgeFromCorners(left, top, left, bottom);
    if (found) return found;

    if (left >= width / 2 && top >= height / 2) break;
  }
  if (tryNestPose(pond, shape, cell, width / 2, height / 2)) {
    return { x: width / 2, y: height / 2 };
  }
  return null;
}

function nestPondObjects(objects, width, height, startScale, occupied) {
  if (!objects.length) return [];
  const cell = 6;
  let scale = startScale;
  if (scale == null) {
    const area = objects.reduce((sum, object) => {
      const size = objectSize(object);
      return sum + size.width * size.height;
    }, 0);
    scale = Math.min(1, Math.sqrt(((width - 36) * (height - 36) * 0.42) / Math.max(area, 1)));
  }

  let bestPoses = objects.map(() => null);
  let bestPlaced = 0;
  for (let retry = 0; retry < 3; retry++) {
    const pond = makeBitGrid(Math.ceil(width / cell), Math.ceil(height / cell));
    if (occupied) {
      for (const box of occupied) stampRect(pond, cell, box.minX, box.minY, box.maxX, box.maxY);
    }
    const poses = objects.map(() => null);
    const order = shuffledIndices(objects.length);
    let placed = 0;
    for (const index of order) {
      const angle = Math.random() * Math.PI * 2;
      const shape = rasterizeShape(objects[index], scale, angle, cell);
      const found = findCornerInwardPose(pond, shape, width, height, cell);
      if (!found) continue;
      poses[index] = { x: found.x, y: found.y, angle, scale };
      placed += 1;
    }
    if (placed === objects.length) return poses;
    if (placed > bestPlaced) {
      bestPlaced = placed;
      bestPoses = poses;
    }
  }

  return bestPoses;
}

function pickBody(bodies, x, y) {
  for (let i = bodies.length - 1; i >= 0; i--) {
    if (hitBody(bodies[i], x, y)) return bodies[i];
  }
  let best = null;
  let bestDistance = 18;
  for (const body of bodies) {
    const box = bodyAabb(body);
    if (x < box.minX || x > box.maxX || y < box.minY || y > box.maxY) continue;
    const distance = nearestBodyDistance(body, x, y);
    if (distance < bestDistance) {
      best = body;
      bestDistance = distance;
    }
  }
  return best;
}

function bindPond(canvas, bodies, tip, getPoint) {
  let drag = null;
  let press = null;

  function hideTip() {
    tip.hidden = true;
  }

  function showTip(event, body) {
    const object = body.object;
    tip.hidden = false;
    tip.replaceChildren();
    const title = document.createElement("strong");
    title.textContent = object.artist + " - " + object.title;
    const detail = document.createElement("span");
    detail.textContent = "[" + object.version + "] · " + object.stamp;
    tip.appendChild(title);
    tip.appendChild(detail);
    tip.style.left = Math.max(8, Math.min(event.clientX + 14, window.innerWidth - tip.offsetWidth - 8)) + "px";
    tip.style.top = Math.max(8, Math.min(event.clientY + 14, window.innerHeight - tip.offsetHeight - 8)) + "px";
  }

  canvas.addEventListener("pointerdown", (event) => {
    const point = getPoint(event);
    const body = pickBody(bodies, point.x, point.y);
    if (!body) return;
    canvas.setPointerCapture(event.pointerId);
    press = { body, x: point.x, y: point.y, screenX: event.clientX, screenY: event.clientY, t: performance.now() };
  });

  canvas.addEventListener("pointermove", (event) => {
    const point = getPoint(event);
    if (!press && !drag) {
      const body = pickBody(bodies, point.x, point.y);
      canvas.style.cursor = body ? "pointer" : "default";
      if (body) showTip(event, body);
      else hideTip();
      return;
    }
    hideTip();
    if (press && !drag) {
      if (Math.hypot(event.clientX - press.screenX, event.clientY - press.screenY) < CLICK_SLOP) return;
      canvas.classList.add("dragging");
      beginDrag(press.body, press.x, press.y);
      drag = { body: press.body, lastX: press.x, lastY: press.y, lastT: press.t, vx: 0, vy: 0 };
    }
    const now = performance.now();
    const dt = Math.max(0.008, (now - drag.lastT) / 1000);
    drag.vx = (point.x - drag.lastX) / dt;
    drag.vy = (point.y - drag.lastY) / dt;
    drag.lastX = point.x;
    drag.lastY = point.y;
    drag.lastT = now;
    moveDrag(drag.body, point.x, point.y, drag.vx, drag.vy);
  });

  function finish(openLink) {
    if (drag) {
      endDrag(drag.body);
      drag = null;
      canvas.classList.remove("dragging");
    } else if (openLink && press && performance.now() - press.t <= CLICK_MS && press.body.object.url) {
      window.open(press.body.object.url, "_blank", "noopener");
    }
    press = null;
  }

  canvas.addEventListener("pointerup", () => finish(true));
  canvas.addEventListener("pointercancel", () => finish(false));
  canvas.addEventListener("pointerleave", hideTip);

  return {
    replaceBody(previous, next) {
      if (drag && drag.body === previous) drag.body = next;
      if (press && press.body === previous) press.body = next;
    },
  };
}

window.drawPondObject = drawPondObject;
window.objectSize = objectSize;
window.shadeColor = shadeColor;
window.nestPondObjects = nestPondObjects;
window.pickBody = pickBody;
window.bindPond = bindPond;
