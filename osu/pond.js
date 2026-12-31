const canvas = document.getElementById("view");
const ctx = canvas.getContext("2d");
const bodies = [];
const objectScale = 0.36;
const windowScale = 1.1;
const nestTextPad = 15;
const nestMarkPad = 10;
const fadeDelay = 90;
const fadeMs = 580;
const fadeStagger = 26;
const pondCacheKey = "pond-cache";
let objects = [];
let lastTime = 0;
let pond = null;
let pondLive = false;
let pondSettled = false;
let lastFadeStart = 0;

function viewport() {
  const view = window.visualViewport;
  if (!view) return { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
  return { left: view.offsetLeft, top: view.offsetTop, width: view.width, height: view.height };
}

function worldSize() {
  const view = viewport();
  return { width: view.width * windowScale, height: view.height * windowScale };
}

function worldOffset() {
  const view = viewport();
  const world = worldSize();
  return {
    x: (view.width - world.width) / 2,
    y: (view.height - world.height) / 2,
  };
}

function resizeCanvas() {
  const view = viewport();
  const dpr = window.devicePixelRatio || 1;
  canvas.style.left = view.left + "px";
  canvas.style.top = view.top + "px";
  canvas.style.width = view.width + "px";
  canvas.style.height = view.height + "px";
  canvas.width = Math.round(view.width * dpr);
  canvas.height = Math.round(view.height * dpr);
}

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  const view = viewport();
  return {
    x: (event.clientX - rect.left) * view.width / rect.width,
    y: (event.clientY - rect.top) * view.height / rect.height,
  };
}

function clientToWorld(clientX, clientY) {
  const point = canvasPoint({ clientX, clientY });
  const offset = worldOffset();
  return {
    x: point.x - offset.x,
    y: point.y - offset.y,
  };
}

function screenToWorld(event) {
  return clientToWorld(event.clientX, event.clientY);
}

function unionClientRects(rects) {
  const valid = [...rects].filter((rect) => rect.width && rect.height);
  if (!valid.length) return null;
  const left = Math.min(...valid.map((rect) => rect.left));
  const top = Math.min(...valid.map((rect) => rect.top));
  const right = Math.max(...valid.map((rect) => rect.right));
  const bottom = Math.max(...valid.map((rect) => rect.bottom));
  return { left, top, right, bottom, width: right - left, height: bottom - top };
}

function markOccupancyRect(element) {
  const svg = element.matches("svg") ? element : element.querySelector("svg");
  if (!svg) return element.getBoundingClientRect();
  return unionClientRects(
    [...svg.querySelectorAll("path, circle, line, polyline, polygon, rect, ellipse")].map((node) => node.getBoundingClientRect())
  ) || svg.getBoundingClientRect();
}

function occupancyPad(element) {
  return element.matches("h1, svg, .mark") ? nestMarkPad : nestTextPad;
}

function occupancyRect(element) {
  if (element.matches("h1, svg, .mark")) return markOccupancyRect(element);
  if (element.matches("a")) return element.getBoundingClientRect();
  const range = document.createRange();
  range.selectNodeContents(element);
  const rect = range.getBoundingClientRect();
  if (rect.width && rect.height) return rect;
  return element.getBoundingClientRect();
}

function nestTextOccupancy() {
  const boxes = [];
  for (const selector of ["main h1", "main h2", "main p", "main a", "main nav", "main svg", "main .mark"]) {
    for (const element of document.querySelectorAll(selector)) {
      const rect = occupancyRect(element);
      if (!rect.width || !rect.height) continue;
      const pad = occupancyPad(element);
      const topLeft = clientToWorld(rect.left - pad, rect.top - pad);
      const bottomRight = clientToWorld(rect.right + pad, rect.bottom + pad);
      boxes.push({
        minX: Math.min(topLeft.x, bottomRight.x),
        minY: Math.min(topLeft.y, bottomRight.y),
        maxX: Math.max(topLeft.x, bottomRight.x),
        maxY: Math.max(topLeft.y, bottomRight.y),
      });
    }
  }
  return boxes;
}

function fadeAlpha(body, now) {
  if (body.fadeStart == null) return 1;
  if (!Number.isFinite(body.fadeStart)) return 0;
  const t = (now - body.fadeStart) / fadeMs;
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
}

function addPlacedBody(object, pose, colorIndex) {
  const body = makeBody(object, { ...pose, color: POND_COLORS[colorIndex % POND_COLORS.length] });
  body.alpha = 0;
  body.fadeStart = Infinity;
  bodies.push(body);
}

function cacheSizeFits(cache) {
  const view = viewport();
  const tolW = Math.max(12, view.width * 0.02);
  const tolH = Math.max(12, view.height * 0.02);
  return Math.abs(cache.viewW - view.width) <= tolW && Math.abs(cache.viewH - view.height) <= tolH;
}

function readPondCache() {
  try {
    const cache = JSON.parse(sessionStorage.getItem(pondCacheKey) || "null");
    if (!cache || cache.v !== 1 || !Array.isArray(cache.bodies) || !cache.bodies.length) return null;
    return cache;
  } catch (error) {
    return null;
  }
}

function savePondCache() {
  if (!pondSettled || !bodies.length) return;
  const view = viewport();
  const world = worldSize();
  const cache = {
    v: 1,
    viewW: view.width,
    viewH: view.height,
    worldW: world.width,
    worldH: world.height,
    bodies: bodies.map((body) => ({
      id: body.object.id,
      x: body.x,
      y: body.y,
      angle: body.angle,
      vx: body.vx,
      vy: body.vy,
      omega: body.omega,
      color: body.color,
      scale: body.scale,
    })),
  };
  try {
    sessionStorage.setItem(pondCacheKey, JSON.stringify(cache));
  } catch (error) {}
}

function restorePondCache(cache) {
  const byId = new Map(objects.map((object) => [object.id, object]));
  const restored = [];
  for (const item of cache.bodies) {
    const object = byId.get(item.id);
    if (!object) return false;
    const body = makeBody(object, {
      x: item.x,
      y: item.y,
      angle: item.angle,
      scale: item.scale || objectScale,
      color: item.color,
    });
    body.vx = item.vx || 0;
    body.vy = item.vy || 0;
    body.omega = item.omega || 0;
    body.alpha = 1;
    body.fadeStart = null;
    restored.push(body);
  }
  bodies.length = 0;
  for (const body of restored) bodies.push(body);
  pondSettled = true;
  return true;
}

function restBodies() {
  for (const body of bodies) {
    body.vx = 0;
    body.vy = 0;
    body.omega = 0;
  }
}

function settleBodies() {
  const world = worldSize();
  for (let step = 0; step < 20; step++) {
    const before = bodies.map((body) => ({ x: body.x, y: body.y, angle: body.angle }));
    restBodies();
    stepWorld(bodies, world.width, world.height, 1 / 60, true);
    restBodies();
    let moved = 0;
    for (let i = 0; i < bodies.length; i++) {
      moved = Math.max(
        moved,
        Math.hypot(bodies[i].x - before[i].x, bodies[i].y - before[i].y),
        Math.abs(bodies[i].angle - before[i].angle) * 24
      );
    }
    if (moved < 0.04) break;
  }
}

function startFades() {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (reduce) {
    for (const body of bodies) {
      body.alpha = 1;
      body.fadeStart = null;
    }
    return;
  }
  lastFadeStart = Math.max(performance.now(), fadeDelay) - fadeStagger;
  for (const body of bodies) {
    lastFadeStart = Math.max(performance.now(), lastFadeStart + fadeStagger);
    body.fadeStart = lastFadeStart;
    body.alpha = 0;
  }
}

async function rebuildBodies() {
  const world = worldSize();
  bodies.length = 0;
  lastFadeStart = 0;
  pondSettled = false;
  await nestPondObjects(objects, world.width, world.height, objectScale, nestTextOccupancy(), (index, pose) => {
    addPlacedBody(objects[index], pose, index);
  });
  settleBodies();
  pondSettled = true;
  savePondCache();
  startFades();
}

function draw() {
  const view = viewport();
  const world = worldSize();
  const offset = worldOffset();
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#0c0c0e";
  ctx.fillRect(0, 0, view.width, view.height);
  ctx.save();
  ctx.translate(offset.x, offset.y);
  ctx.fillStyle = "#0c0c0e";
  ctx.fillRect(0, 0, world.width, world.height);
  const now = performance.now();
  for (const body of bodies) {
    body.alpha = fadeAlpha(body, now);
    if (body.alpha <= 0) continue;
    drawPondObject(ctx, body.object, body);
  }
  ctx.restore();
}

function frame(time) {
  if (!lastTime) lastTime = time;
  const dt = Math.min(0.033, (time - lastTime) / 1000);
  lastTime = time;
  const world = worldSize();
  if (pondLive) stepWorld(bodies, world.width, world.height, dt || 1 / 60, true);
  draw();
  requestAnimationFrame(frame);
}

function loadObjects() {
  if (window.OSU_OBJECTS) return Promise.resolve(window.OSU_OBJECTS);
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "osu/objects.js";
    script.onload = () => resolve(window.OSU_OBJECTS || []);
    script.onerror = reject;
    document.head.appendChild(script);
  });
}

function wait(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function finishIntro() {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  if (!reduce && bodies.length) {
    const last = bodies[bodies.length - 1];
    const remain = (last.fadeStart || 0) + fadeMs - performance.now();
    if (remain > 0) await wait(remain);
  }
  pondLive = true;
  canvas.classList.add("pond-ready");
  savePondCache();
}

function showRestoredPond() {
  pondLive = true;
  canvas.classList.add("pond-ready");
  document.documentElement.classList.add("pond-restored");
}

async function startPond() {
  resizeCanvas();
  pond = bindPond(canvas, bodies, document.getElementById("tip"), screenToWorld);
  requestAnimationFrame(frame);
  const objectsReady = loadObjects();
  await new Promise((resolve) => requestAnimationFrame(resolve));
  objects = await objectsReady;
  const cache = readPondCache();
  if (cache && cacheSizeFits(cache) && restorePondCache(cache)) {
    showRestoredPond();
    return;
  }
  document.documentElement.classList.remove("pond-restored");
  await rebuildBodies();
  await finishIntro();
}

window.addEventListener("resize", resizeCanvas);
window.addEventListener("pagehide", savePondCache);
if (window.visualViewport) {
  window.visualViewport.addEventListener("resize", resizeCanvas);
  window.visualViewport.addEventListener("scroll", resizeCanvas);
}
startPond().catch((error) => {
  console.error(error);
});
