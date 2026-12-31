const canvas = document.getElementById("view");
const ctx = canvas.getContext("2d");
const bodies = [];
const objectScale = 0.36;
const windowScale = 1.1;
const nestTextPad = 15;
const nestMarkPad = 5;
let objects = [];
let lastTime = 0;
let pond = null;

function worldSize() {
  return { width: window.innerWidth * windowScale, height: window.innerHeight * windowScale };
}

function worldOffset() {
  const world = worldSize();
  return {
    x: (canvas.clientWidth - world.width) / 2,
    y: (canvas.clientHeight - world.height) / 2,
  };
}

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(window.innerWidth * dpr);
  canvas.height = Math.round(window.innerHeight * dpr);
}

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  return {
    x: (event.clientX - rect.left) * canvas.clientWidth / rect.width,
    y: (event.clientY - rect.top) * canvas.clientHeight / rect.height,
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

function rebuildBodies() {
  const world = worldSize();
  const poses = nestPondObjects(objects, world.width, world.height, objectScale, nestTextOccupancy());
  bodies.length = 0;
  objects.forEach((object, i) => {
    if (!poses[i]) return;
    bodies.push(makeBody(object, { ...poses[i], color: POND_COLORS[i % POND_COLORS.length] }));
  });
  
}

function draw() {
  const world = worldSize();
  const offset = worldOffset();
  const dpr = window.devicePixelRatio || 1;
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = "#0c0c0e";
  ctx.fillRect(0, 0, canvas.clientWidth, canvas.clientHeight);
  ctx.save();
  ctx.translate(offset.x, offset.y);
  ctx.fillStyle = "#0c0c0e";
  ctx.fillRect(0, 0, world.width, world.height);
  for (const body of bodies) drawPondObject(ctx, body.object, body);
  ctx.restore();
}

function frame(time) {
  if (!lastTime) lastTime = time;
  const dt = Math.min(0.033, (time - lastTime) / 1000);
  lastTime = time;
  const world = worldSize();
  stepWorld(bodies, world.width, world.height, dt || 1 / 60, true);
  draw();
  requestAnimationFrame(frame);
}

window.addEventListener("resize", resizeCanvas);
resizeCanvas();
pond = bindPond(canvas, bodies, document.getElementById("tip"), screenToWorld);

// const selected_objects = (window.OSU_OBJECTS || []).filter((object) => object.selected);
// const unselected_objects = (window.OSU_OBJECTS || []).filter((object) => !object.selected);

objects = (window.OSU_OBJECTS || []);

rebuildBodies();
requestAnimationFrame(frame);
