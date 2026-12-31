const GAME_CONFIG = {
  fixedStep: 1 / 60,
  gravity: 1800,
  engineAccel: 560,
  engineGroundBoost: 260,
  reverseAccel: 340,
  brakeFactor: 5.4,
  airTiltTorque: 2.7,
  leanTorque: 3.4,
  maxSpeed: 640,
  maxFallSpeed: 2200,
  wheelBase: 138,
  wheelRadius: 28,
  crashAngle: 1.62,
  worldLength: 6900,
  cameraLerp: 0.085,
};

const canvas = document.getElementById("gameCanvas");
const ctx = canvas.getContext("2d");

const modeLabel = document.getElementById("modeLabel");
const timeLabel = document.getElementById("timeLabel");
const distanceLabel = document.getElementById("distanceLabel");
const hintLabel = document.getElementById("hintLabel");
const touchControlsEl = document.getElementById("touchControls");
const muteButton = document.getElementById("muteButton");

const input = {
  throttle: false,
  brake: false,
  leanLeft: false,
  leanRight: false,
  startPressed: false,
  restartPressed: false,
};

const engineAudio = new Audio("assets/audio/motor_loop.mp3");
engineAudio.loop = true;
engineAudio.preload = "auto";
engineAudio.volume = 0;

const state = {
  mode: "menu",
  modeLabel: "MENU",
  elapsedMs: 0,
  startTimestamp: 0,
  finishTimestamp: 0,
  bestTimeMs: null,
  audioUnlocked: false,
  muted: false,
  terrain: null,
  finishX: GAME_CONFIG.worldLength - 280,
  cameraX: 0,
  cameraY: 0,
  bike: null,
  contacts: { rear: false, front: false },
  decor: [],
  assets: {},
  manualStepping: false,
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function normalizeAngle(radians) {
  let angle = radians;
  while (angle > Math.PI) angle -= Math.PI * 2;
  while (angle < -Math.PI) angle += Math.PI * 2;
  return angle;
}

function formatTime(ms) {
  const minutes = Math.floor(ms / 60000);
  const seconds = Math.floor((ms % 60000) / 1000);
  const millis = Math.floor(ms % 1000);
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}.${String(millis).padStart(3, "0")}`;
}

function mulberry32(seed) {
  let t = seed;
  return function rand() {
    t += 0x6d2b79f5;
    let v = Math.imul(t ^ (t >>> 15), 1 | t);
    v ^= v + Math.imul(v ^ (v >>> 7), 61 | v);
    return ((v ^ (v >>> 14)) >>> 0) / 4294967296;
  };
}

function createTerrain() {
  const points = [];
  const rand = mulberry32(0x5eeda11);
  const step = 120;

  let y = 510;
  points.push({ x: 0, y });

  for (let x = step; x <= GAME_CONFIG.worldLength; x += step) {
    const progress = x / GAME_CONFIG.worldLength;
    const amp = progress < 0.2 ? 26 : progress < 0.7 ? 68 : 46;
    y += (rand() - 0.5) * amp * 1.85;
    y = clamp(y, 270, 620);

    const wave = Math.sin(x * 0.0025) * 26 + Math.sin(x * 0.0058) * 12;
    points.push({ x, y: clamp(y + wave, 245, 625) });
  }

  for (let i = 2; i < points.length - 2; i += 1) {
    points[i].y = (points[i - 2].y + points[i - 1].y + points[i].y * 2 + points[i + 1].y + points[i + 2].y) / 6;
  }

  for (let i = 0; i < 5; i += 1) {
    points[i].y = 510 - i * 3;
  }

  for (let i = points.length - 6; i < points.length; i += 1) {
    points[i].y = 470;
  }

  return points;
}

function sampleTerrain(x) {
  const points = state.terrain;
  const last = points[points.length - 1];
  const xClamped = clamp(x, points[0].x, last.x);

  let low = 0;
  let high = points.length - 2;

  while (low <= high) {
    const mid = (low + high) >> 1;
    const p0 = points[mid];
    const p1 = points[mid + 1];
    if (xClamped < p0.x) {
      high = mid - 1;
    } else if (xClamped > p1.x) {
      low = mid + 1;
    } else {
      const t = (xClamped - p0.x) / (p1.x - p0.x || 1);
      const y = lerp(p0.y, p1.y, t);
      const slope = (p1.y - p0.y) / (p1.x - p0.x || 1);
      return { y, slope };
    }
  }

  return { y: last.y, slope: 0 };
}

function createDecor() {
  const rand = mulberry32(0xabc123);
  const decor = [];
  const treeStart = 760;
  for (let x = treeStart; x < GAME_CONFIG.worldLength - 420; x += 280 + Math.floor(rand() * 160)) {
    const ground = sampleTerrain(x).y;
    const typeRoll = rand();
    const kind = typeRoll > 0.62 ? "tree" : typeRoll > 0.3 ? "mushroom" : "crate";
    const scale = kind === "tree" ? 1.1 + rand() * 0.45 : 0.85 + rand() * 0.35;
    decor.push({ x, y: ground, kind, scale });
  }
  return decor;
}

function createBike() {
  const spawnX = 220;
  const ground = sampleTerrain(spawnX);
  return {
    x: spawnX,
    y: ground.y - GAME_CONFIG.wheelRadius - 2,
    vx: 0,
    vy: 0,
    angle: -0.02,
    angVel: 0,
    wheelBase: GAME_CONFIG.wheelBase,
    wheelRadius: GAME_CONFIG.wheelRadius,
  };
}

function wheelPositions(bike) {
  const half = bike.wheelBase * 0.5;
  const cs = Math.cos(bike.angle);
  const sn = Math.sin(bike.angle);

  return {
    rear: { x: bike.x - cs * half, y: bike.y - sn * half },
    front: { x: bike.x + cs * half, y: bike.y + sn * half },
  };
}

function resolveWheelCollision(wheel) {
  const sample = sampleTerrain(wheel.x);
  const penetration = wheel.y + GAME_CONFIG.wheelRadius - sample.y;

  let contact = false;
  let nx = 0;
  let ny = -1;

  if (penetration > 0) {
    const tx = 1;
    const ty = sample.slope;
    const length = Math.hypot(-ty, tx) || 1;
    nx = -ty / length;
    ny = tx / length;

    wheel.x -= nx * penetration;
    wheel.y -= ny * penetration;
    contact = true;
  }

  return { contact, normalX: nx, normalY: ny, slope: sample.slope };
}

function resetBike(toMenu = false) {
  state.bike = createBike();
  state.contacts.rear = false;
  state.contacts.front = false;
  state.cameraX = 0;
  state.cameraY = 0;
  if (toMenu) {
    state.mode = "menu";
    state.modeLabel = "MENU";
    state.elapsedMs = 0;
    state.startTimestamp = 0;
    state.finishTimestamp = 0;
  }
}

function startRace(nowMs) {
  resetBike(false);
  state.mode = "race";
  state.modeLabel = "RACE";
  state.elapsedMs = 0;
  state.startTimestamp = nowMs;
  state.finishTimestamp = 0;
}

function crashRace() {
  if (state.mode !== "race") return;
  state.mode = "crash";
  state.modeLabel = "CRASH";
}

function finishRace(nowMs) {
  if (state.mode !== "race") return;
  state.mode = "finish";
  state.modeLabel = "FINISH";
  state.finishTimestamp = nowMs;
  state.elapsedMs = nowMs - state.startTimestamp;
  if (state.bestTimeMs === null || state.elapsedMs < state.bestTimeMs) {
    state.bestTimeMs = state.elapsedMs;
  }
}

function updateControlsActions(nowMs) {
  if (input.startPressed) {
    if (state.mode === "menu") {
      startRace(nowMs);
    } else if (state.mode === "finish") {
      startRace(nowMs);
    }
    input.startPressed = false;
  }

  if (input.restartPressed) {
    if (state.mode === "race" || state.mode === "crash" || state.mode === "finish") {
      startRace(nowMs);
    } else {
      resetBike(true);
    }
    input.restartPressed = false;
  }
}

function updateBikePhysics(dt) {
  const bike = state.bike;
  const prevX = bike.x;
  const prevY = bike.y;
  const prevAngle = bike.angle;

  bike.vx *= 0.997;
  bike.vy *= 0.997;
  bike.angVel *= 0.992;

  bike.vy += GAME_CONFIG.gravity * dt;

  if (input.leanLeft) bike.angVel -= GAME_CONFIG.leanTorque * dt;
  if (input.leanRight) bike.angVel += GAME_CONFIG.leanTorque * dt;

  bike.vx += (input.throttle ? GAME_CONFIG.engineAccel : 0) * dt;
  bike.vx -= (input.brake ? GAME_CONFIG.reverseAccel : 0) * dt * (bike.vx < 35 ? 1 : 0.35);

  bike.vx *= 1 - (input.brake ? GAME_CONFIG.brakeFactor * dt : 0);

  bike.vx = clamp(bike.vx, -240, GAME_CONFIG.maxSpeed);
  bike.vy = clamp(bike.vy, -1200, GAME_CONFIG.maxFallSpeed);
  bike.angVel = clamp(bike.angVel, -5.4, 5.4);

  bike.x += bike.vx * dt;
  bike.y += bike.vy * dt;
  bike.angle += bike.angVel * dt;
  bike.angle = clamp(bike.angle, -2.2, 2.2);

  const wheels = wheelPositions(bike);
  const rearInfo = resolveWheelCollision(wheels.rear);
  const frontInfo = resolveWheelCollision(wheels.front);

  state.contacts.rear = rearInfo.contact;
  state.contacts.front = frontInfo.contact;

  const grounded = rearInfo.contact || frontInfo.contact;

  if (grounded) {
    bike.x = (wheels.rear.x + wheels.front.x) * 0.5;
    bike.y = (wheels.rear.y + wheels.front.y) * 0.5;

    const groundAngle = Math.atan2(wheels.front.y - wheels.rear.y, wheels.front.x - wheels.rear.x);
    const settle = normalizeAngle(groundAngle - bike.angle);

    bike.angle += settle * 0.5;
    bike.angVel += settle * 7 * dt;

    if (bike.vy > 0) bike.vy *= 0.24;

    if (input.throttle) bike.vx += GAME_CONFIG.engineGroundBoost * dt;

    if (!input.throttle && !input.brake) {
      bike.vx *= 0.994;
    }

    if (Math.abs(settle) > 0.24) {
      bike.vx *= 0.992;
    }
  } else {
    if (input.throttle) bike.angVel -= GAME_CONFIG.airTiltTorque * dt;
    if (input.brake) bike.angVel += GAME_CONFIG.airTiltTorque * dt;
  }

  bike.vx = clamp(bike.vx, -280, GAME_CONFIG.maxSpeed);
  bike.vy = clamp(bike.vy, -1200, GAME_CONFIG.maxFallSpeed);

  if (bike.x < 0) {
    bike.x = 0;
    bike.vx = 0;
  }

  if (bike.x > GAME_CONFIG.worldLength - 10) {
    bike.x = GAME_CONFIG.worldLength - 10;
    bike.vx *= 0.4;
  }

  const centerGround = sampleTerrain(bike.x).y;

  if (Math.abs(bike.angle) > GAME_CONFIG.crashAngle && grounded) {
    crashRace();
  }

  if (bike.y > centerGround + 170) {
    crashRace();
  }

  if (bike.y < 80) {
    bike.y = 80;
    bike.vy = Math.max(80, bike.vy * 0.2);
  }

  if (state.mode === "race" && bike.x >= state.finishX) {
    finishRace(performance.now());
  }

  if (state.mode === "crash") {
    bike.vx *= 0.98;
  }

  if (!Number.isFinite(bike.x) || !Number.isFinite(bike.y) || !Number.isFinite(bike.angle)) {
    bike.x = prevX;
    bike.y = prevY;
    bike.angle = prevAngle;
    bike.vx = 0;
    bike.vy = 0;
    bike.angVel = 0;
  }
}

function updateCamera() {
  const bike = state.bike;
  const targetX = bike.x - canvas.width / devicePixelRatio * 0.33;
  const targetY = bike.y - canvas.height / devicePixelRatio * 0.58;

  state.cameraX = lerp(state.cameraX, targetX, GAME_CONFIG.cameraLerp);
  state.cameraY = lerp(state.cameraY, targetY, GAME_CONFIG.cameraLerp);

  const maxX = GAME_CONFIG.worldLength - canvas.width / devicePixelRatio;
  state.cameraX = clamp(state.cameraX, 0, Math.max(0, maxX));
  state.cameraY = clamp(state.cameraY, 120, 520);
}

function worldToScreenX(x) {
  return x - state.cameraX;
}

function worldToScreenY(y) {
  return y - state.cameraY;
}

function drawParallax() {
  const img = state.assets.background;
  if (!img?.complete || img.naturalWidth === 0) {
    const grad = ctx.createLinearGradient(0, 0, 0, canvas.height);
    grad.addColorStop(0, "#7bc9ff");
    grad.addColorStop(1, "#f6b06e");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    return;
  }

  const screenW = canvas.width / devicePixelRatio;
  const screenH = canvas.height / devicePixelRatio;
  const drawH = screenH * 0.95;
  const drawW = img.naturalWidth * (drawH / img.naturalHeight);
  const parallax = state.cameraX * 0.26;
  const baseY = -50 - state.cameraY * 0.08;

  const offset = -((parallax % drawW) + drawW);
  for (let i = 0; i < 4; i += 1) {
    const x = offset + i * drawW;
    ctx.drawImage(img, x, baseY, drawW, drawH);
  }
}

function drawTerrain() {
  const points = state.terrain;
  const screenH = canvas.height / devicePixelRatio;

  const patternImage = state.assets.grassTile;
  let fillStyle = "#5d9649";
  if (patternImage?.complete && patternImage.naturalWidth > 0) {
    const pattern = ctx.createPattern(patternImage, "repeat");
    if (pattern) fillStyle = pattern;
  }

  ctx.beginPath();
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    const sx = worldToScreenX(p.x);
    const sy = worldToScreenY(p.y);
    if (i === 0) {
      ctx.moveTo(sx, sy);
    } else {
      ctx.lineTo(sx, sy);
    }
  }

  ctx.lineTo(worldToScreenX(points[points.length - 1].x), screenH + 240);
  ctx.lineTo(worldToScreenX(points[0].x), screenH + 240);
  ctx.closePath();

  ctx.fillStyle = fillStyle;
  ctx.fill();

  ctx.beginPath();
  for (let i = 0; i < points.length; i += 1) {
    const p = points[i];
    const sx = worldToScreenX(p.x);
    const sy = worldToScreenY(p.y);
    if (i === 0) ctx.moveTo(sx, sy);
    else ctx.lineTo(sx, sy);
  }
  ctx.strokeStyle = "#e8ffd5";
  ctx.lineWidth = 4;
  ctx.stroke();
}

function drawDecor() {
  const screenW = canvas.width / devicePixelRatio;

  for (const item of state.decor) {
    const sx = worldToScreenX(item.x);
    if (sx < -180 || sx > screenW + 180) continue;

    const sy = worldToScreenY(item.y);
    let img = null;

    if (item.kind === "tree") img = state.assets.tree;
    else if (item.kind === "mushroom") img = state.assets.mushroom;
    else img = state.assets.crate;

    if (!img?.complete || img.naturalWidth === 0) {
      ctx.fillStyle = item.kind === "tree" ? "#356c2d" : "#72573a";
      ctx.fillRect(sx - 14, sy - 28, 28, 28);
      continue;
    }

    const w = img.naturalWidth * item.scale;
    const h = img.naturalHeight * item.scale;
    ctx.drawImage(img, sx - w * 0.5, sy - h, w, h);
  }
}

function drawFinish() {
  const x = worldToScreenX(state.finishX);
  const ground = sampleTerrain(state.finishX).y;
  const y = worldToScreenY(ground);

  ctx.save();
  ctx.translate(x, y);

  ctx.strokeStyle = "#1d2b45";
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(0, -150);
  ctx.stroke();

  ctx.fillStyle = "#fff";
  ctx.fillRect(0, -145, 80, 36);

  ctx.fillStyle = "#141414";
  for (let i = 0; i < 8; i += 1) {
    if (i % 2 === 0) {
      ctx.fillRect(i * 10, -145, 10, 18);
      ctx.fillRect(i * 10, -127, 10, 18);
    }
  }

  const sign = state.assets.sign;
  if (sign?.complete && sign.naturalWidth > 0) {
    const w = sign.naturalWidth * 0.85;
    const h = sign.naturalHeight * 0.85;
    ctx.drawImage(sign, -w * 0.5, -h - 8, w, h);
  }

  ctx.restore();
}

function drawBike() {
  const bike = state.bike;
  const wheels = wheelPositions(bike);
  const wheelR = bike.wheelRadius;

  const rearX = worldToScreenX(wheels.rear.x);
  const rearY = worldToScreenY(wheels.rear.y);
  const frontX = worldToScreenX(wheels.front.x);
  const frontY = worldToScreenY(wheels.front.y);

  ctx.strokeStyle = "#23344f";
  ctx.lineWidth = 8;
  ctx.beginPath();
  ctx.moveTo(rearX, rearY);
  ctx.lineTo(frontX, frontY);
  ctx.stroke();

  ctx.fillStyle = "#111827";
  ctx.strokeStyle = "#f8f5dd";
  ctx.lineWidth = 3;

  ctx.beginPath();
  ctx.arc(rearX, rearY, wheelR, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.beginPath();
  ctx.arc(frontX, frontY, wheelR, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  const img = state.assets.bike;
  if (img?.complete && img.naturalWidth > 0) {
    const centerX = worldToScreenX(bike.x);
    const centerY = worldToScreenY(bike.y);
    const scale = 0.62;
    const width = img.naturalWidth * scale;
    const height = img.naturalHeight * scale;

    ctx.save();
    ctx.translate(centerX, centerY - 10);
    ctx.rotate(bike.angle);
    ctx.drawImage(img, -width * 0.52, -height * 0.62, width, height);
    ctx.restore();
  }
}

function drawProgressBar() {
  const screenW = canvas.width / devicePixelRatio;
  const progress = clamp(state.bike.x / state.finishX, 0, 1);
  const x = 20;
  const y = 112;
  const w = Math.min(320, screenW - 40);
  const h = 12;

  ctx.fillStyle = "rgba(10, 20, 38, 0.45)";
  ctx.fillRect(x, y, w, h);
  ctx.fillStyle = "#5ff59d";
  ctx.fillRect(x, y, w * progress, h);
  ctx.strokeStyle = "rgba(255,255,255,0.65)";
  ctx.strokeRect(x, y, w, h);
}

function progressPercent() {
  return Math.round(clamp(state.bike.x / state.finishX, 0, 1) * 100);
}

function updateHud(nowMs) {
  modeLabel.textContent = state.modeLabel;

  if (state.mode === "race") {
    state.elapsedMs = nowMs - state.startTimestamp;
  }

  timeLabel.textContent = formatTime(state.elapsedMs);
  if (distanceLabel) distanceLabel.textContent = `${progressPercent()}%`;

  if (state.mode === "menu") {
    hintLabel.textContent = "Enter/тап старт, ↑/↓ или W/S газ-тормоз, ←/→ или A/D баланс, Space рестарт, F fullscreen";
  } else if (state.mode === "race") {
    hintLabel.textContent = "Доезжай до финиша без переворота";
  } else if (state.mode === "crash") {
    hintLabel.textContent = "Падение! Нажми Space или тапни экран, чтобы рестартовать";
  } else {
    const best = state.bestTimeMs ? ` Лучшее: ${formatTime(state.bestTimeMs)}.` : "";
    hintLabel.textContent = `Финиш: ${formatTime(state.elapsedMs)}.${best} Enter/тап для нового заезда`;
  }
}

function updateAudio() {
  if (!state.audioUnlocked || state.muted) {
    engineAudio.volume = 0;
    return;
  }

  if (state.mode === "race") {
    const target = input.throttle
      ? clamp(0.06 + Math.abs(state.bike.vx) / 900, 0.06, 0.42)
      : 0.03;
    engineAudio.volume = lerp(engineAudio.volume, target, 0.18);
    if (engineAudio.paused) {
      engineAudio.play().catch(() => {});
    }
  } else {
    engineAudio.volume = lerp(engineAudio.volume, 0, 0.2);
  }
}

function render() {
  const dpr = devicePixelRatio;
  const screenW = canvas.width / dpr;
  const screenH = canvas.height / dpr;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, screenW, screenH);

  drawParallax();
  drawTerrain();
  drawDecor();
  drawFinish();
  drawBike();
  drawProgressBar();
}

function fixedUpdate(nowMs) {
  updateControlsActions(nowMs);

  if (state.mode === "race") {
    updateBikePhysics(GAME_CONFIG.fixedStep);
  }

  updateCamera();
  updateAudio();
  updateHud(nowMs);
}

function resizeCanvas() {
  const dpr = window.devicePixelRatio || 1;
  const width = Math.floor(window.innerWidth * dpr);
  const height = Math.floor(window.innerHeight * dpr);

  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
}

function setTouchAction(action, value, button) {
  if (!(action in input)) return;
  input[action] = value;
  if (button) button.classList.toggle("active", value);
}

function toggleFullscreen() {
  if (!document.fullscreenElement) {
    document.documentElement.requestFullscreen?.().catch(() => {});
  } else {
    document.exitFullscreen?.().catch(() => {});
  }
}

function installInputHandlers() {
  window.addEventListener("keydown", (event) => {
    if (event.key === "ArrowUp" || event.key === "w" || event.key === "W") {
      input.throttle = true;
      event.preventDefault();
    } else if (event.key === "ArrowDown" || event.key === "s" || event.key === "S") {
      input.brake = true;
      event.preventDefault();
    } else if (event.key === "ArrowLeft" || event.key === "a" || event.key === "A") {
      input.leanLeft = true;
      event.preventDefault();
    } else if (event.key === "ArrowRight" || event.key === "d" || event.key === "D") {
      input.leanRight = true;
      event.preventDefault();
    } else if (event.code === "Space") {
      if (!event.repeat) input.restartPressed = true;
      event.preventDefault();
    } else if (event.key === "Enter") {
      if (!event.repeat) input.startPressed = true;
      event.preventDefault();
    } else if (event.key === "f" || event.key === "F") {
      if (!event.repeat) toggleFullscreen();
      event.preventDefault();
    }
  });

  window.addEventListener("keyup", (event) => {
    if (event.key === "ArrowUp" || event.key === "w" || event.key === "W") {
      input.throttle = false;
    } else if (event.key === "ArrowDown" || event.key === "s" || event.key === "S") {
      input.brake = false;
    } else if (event.key === "ArrowLeft" || event.key === "a" || event.key === "A") {
      input.leanLeft = false;
    } else if (event.key === "ArrowRight" || event.key === "d" || event.key === "D") {
      input.leanRight = false;
    }
  });

  const pointerMap = new Map();

  touchControlsEl.querySelectorAll("[data-action]").forEach((button) => {
    const action = button.getAttribute("data-action");

    button.addEventListener("pointerdown", (event) => {
      event.preventDefault();
      button.setPointerCapture(event.pointerId);
      pointerMap.set(event.pointerId, { action, button });
      setTouchAction(action, true, button);
      if (state.mode === "menu") input.startPressed = true;
      unlockAudio();
    });

    const release = (event) => {
      const mapped = pointerMap.get(event.pointerId);
      if (!mapped) return;
      pointerMap.delete(event.pointerId);
      setTouchAction(mapped.action, false, mapped.button);
    };

    button.addEventListener("pointerup", release);
    button.addEventListener("pointercancel", release);
    button.addEventListener("lostpointercapture", release);
  });

  canvas.addEventListener("pointerdown", () => {
    if (state.mode === "menu" || state.mode === "finish") {
      input.startPressed = true;
    } else if (state.mode === "crash") {
      input.restartPressed = true;
    }
    unlockAudio();
  });

  window.addEventListener(
    "pointerdown",
    () => {
      unlockAudio();
    },
    { once: true }
  );

  muteButton.addEventListener("click", () => {
    state.muted = !state.muted;
    muteButton.textContent = state.muted ? "SFX: OFF" : "SFX: ON";
    if (state.muted) {
      engineAudio.volume = 0;
    }
  });
}

function unlockAudio() {
  if (state.audioUnlocked) return;
  state.audioUnlocked = true;
  engineAudio.volume = 0;
  engineAudio.play().catch(() => {});
}

function loadImage(path) {
  return new Promise((resolve) => {
    const img = new Image();
    img.src = path;
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
  });
}

async function loadAssets() {
  const [
    background,
    bike,
    grassTile,
    tree,
    mushroom,
    crate,
    sign,
  ] = await Promise.all([
    loadImage("assets/images/mountain_background.png"),
    loadImage("assets/images/bike_sprite.png"),
    loadImage("assets/kenney/platformer_pack_redux/PNG/Ground/Grass/grassMid.png"),
    loadImage("assets/kenney/free_tileset/png/Object/Tree_1.png"),
    loadImage("assets/kenney/free_tileset/png/Object/Mushroom_1.png"),
    loadImage("assets/kenney/free_tileset/png/Object/Crate.png"),
    loadImage("assets/kenney/free_tileset/png/Object/Sign_1.png"),
  ]);

  state.assets = {
    background,
    bike,
    grassTile,
    tree,
    mushroom,
    crate,
    sign,
  };
}

let accumulator = 0;
let lastTs = performance.now();

function runFixedSteps(stepCount, nowMs) {
  for (let i = 0; i < stepCount; i += 1) {
    fixedUpdate(nowMs);
  }
}

function frame(ts) {
  resizeCanvas();

  if (!state.manualStepping) {
    let delta = (ts - lastTs) / 1000;
    if (!Number.isFinite(delta) || delta <= 0) delta = GAME_CONFIG.fixedStep;
    delta = Math.min(delta, 0.05);
    lastTs = ts;

    accumulator += delta;
    while (accumulator >= GAME_CONFIG.fixedStep) {
      fixedUpdate(ts);
      accumulator -= GAME_CONFIG.fixedStep;
    }
  }

  render();
  requestAnimationFrame(frame);
}

async function bootstrap() {
  state.terrain = createTerrain();
  state.bike = createBike();
  state.decor = createDecor();
  await loadAssets();

  installInputHandlers();
  resizeCanvas();
  updateHud(performance.now());

  requestAnimationFrame(frame);
}

bootstrap();

window.GAME_CONFIG = GAME_CONFIG;
window.advanceTime = async (ms) => {
  state.manualStepping = true;
  const steps = Math.max(1, Math.round(ms / (1000 * GAME_CONFIG.fixedStep)));
  runFixedSteps(steps, performance.now());
  render();
};
window.render_game_to_text = () => {
  const bike = state.bike || { x: 0, y: 0, vx: 0, vy: 0, angle: 0, angVel: 0 };
  const payload = {
    mode: state.mode,
    modeLabel: state.modeLabel,
    controls: {
      throttle: input.throttle,
      brake: input.brake,
      leanLeft: input.leanLeft,
      leanRight: input.leanRight,
    },
    coordSystem: { origin: "top-left", x: "right+", y: "down+" },
    player: {
      x: Number(bike.x.toFixed(2)),
      y: Number(bike.y.toFixed(2)),
      vx: Number(bike.vx.toFixed(2)),
      vy: Number(bike.vy.toFixed(2)),
      angleRad: Number(bike.angle.toFixed(3)),
      angularVel: Number(bike.angVel.toFixed(3)),
      contacts: { ...state.contacts },
    },
    race: {
      elapsedMs: Math.max(0, Math.floor(state.elapsedMs)),
      progressPercent: progressPercent(),
      finishX: state.finishX,
      worldLength: GAME_CONFIG.worldLength,
      bestTimeMs: state.bestTimeMs,
    },
    camera: {
      x: Number(state.cameraX.toFixed(2)),
      y: Number(state.cameraY.toFixed(2)),
    },
  };
  return JSON.stringify(payload);
};
