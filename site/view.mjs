import { SECTOR_WAVES } from "./course.mjs";
import { CHAIN_GOAL, CHAIN_TIME, effectIncrement, gateAtCap, GATE_LANES, gateResult, gateSide } from "./engine.mjs";

const W = 480;
const H = 760;
const CX = W / 2;
const ROAD = 200;
const HORIZON = 148;
const FRONT = 625;
const mint = "#67ffdc";
const lilac = "#cbb8ff";
const coral = "#ff907e";
const amber = "#ffce75";
const mono = 'ui-monospace, "Cascadia Code", monospace';
const sans = "system-ui, sans-serif";

export const statNames = { units: "隊員", power: "火力", rate: "連射", range: "射程" };
export const num = (value) => Number(value.toFixed(2)).toString();

export function compact(value) {
  for (const [divisor, suffix] of [[1e12, "兆"], [1e8, "億"], [1e4, "万"]]) {
    if (value < divisor) continue;
    const scaled = value / divisor;
    const precision = scaled < 10 ? 100 : scaled < 100 ? 10 : 1;
    return `${Math.floor(scaled * precision) / precision}${suffix}`;
  }
  return num(value);
}

export function gateMark({ op, value }) {
  if (op === "divide") return `÷${num(value)}`;
  if (op === "multiply") return `×${num(value)}`;
  return value < 0 ? `−${compact(-value)}` : `+${compact(value)}`;
}

function project(x, z) {
  const depth = Math.max(0, 1 - z / 1.24);
  const scale = 0.26 + 0.74 * depth ** 1.07;
  return [CX + x * ROAD * scale, HORIZON + (FRONT - HORIZON) * depth ** 1.6, scale];
}

// Lane under a pointer at the front row, where gates are decided.
export function pointerLane(clientX, left, width) {
  return ((clientX - left) / width * W - CX) / ROAD;
}

export function frontRowX(lane, left, width) {
  return left + project(lane, 0)[0] / W * width;
}

const SELECTION_RANGE = 0.62;

function path(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(...points[0]);
  for (const point of points.slice(1)) ctx.lineTo(...point);
}

function poly(ctx, points, fill, stroke, weight = 1) {
  path(ctx, points);
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
  if (!stroke) return;
  ctx.strokeStyle = stroke;
  ctx.lineWidth = weight;
  ctx.stroke();
}

function line(ctx, points, stroke, weight = 1) {
  path(ctx, points);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = weight;
  ctx.stroke();
}

const districts = [
  ["#ff718c", "#ffdf91", "#55dcff"],
  ["#9653ff", "#ffc5ff", "#bc99ff"],
  ["#fc633f", "#fff59d", "#ffb474"],
  ["#1698b6", "#dcfff5", "#66dfb9"],
];

function skyline(ctx, [dusk, dawn, neon]) {
  const sky = ctx.createLinearGradient(0, 0, 0, H);
  sky.addColorStop(0, "#080e29");
  sky.addColorStop(0.11, "#382361");
  sky.addColorStop(0.19, dusk);
  sky.addColorStop(0.33, "#211b48");
  sky.addColorStop(0.75, "#070e21");
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, W, H);
  for (let i = 1; i < 90; i++) {
    ctx.fillStyle = i % 4 ? "#ffffff60" : "#ffffffbb";
    ctx.fillRect(i * 137 % W, (i * i * 13 + i * 7) % 103, i % 4 ? 1 : 2, 1.5);
  }
  const glow = ctx.createRadialGradient(CX, 111, 25, CX, 111, 150);
  glow.addColorStop(0, dusk);
  glow.addColorStop(1, `${dusk}00`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, 260);
  ctx.save();
  ctx.beginPath();
  ctx.arc(CX, 103, 60, 0, Math.PI * 2);
  ctx.clip();
  const sun = ctx.createLinearGradient(0, 43, 0, 150);
  sun.addColorStop(0, dawn);
  sun.addColorStop(1, dusk);
  ctx.fillStyle = sun;
  ctx.fillRect(180, 42, 120, 45);
  for (let i = 0; i < 6; i++) ctx.fillRect(180, 89 + i * 11, 120, 9 - i);
  ctx.restore();
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(CX, HORIZON);
    ctx.scale(side, 1);
    for (let i = 0; i < 22; i++) {
      const x = 18 + i * 11;
      const h = 7 + x * ((i * 13 + side * 3 + 19) % 19) / 42;
      ctx.fillStyle = "#302458bb";
      ctx.fillRect(x, -h, 14, h);
    }
    for (let i = 0; i < 11; i++) {
      const x = 57 + i * 18;
      const h = 11 + x * ((i * 7 + side + 11) % 11) / 22;
      ctx.fillStyle = "#0d1531";
      ctx.fillRect(x, -h, 21, h + 10);
      ctx.fillRect(x + 5, -h - 6, 10, 7);
      ctx.fillStyle = i % 3 ? neon : dusk;
      ctx.fillRect(x, -h, 2, h * 0.56);
      for (let j = 6; j < h; j += 7) {
        ctx.fillStyle = j % 3 ? `${neon}66` : `${dawn}bb`;
        ctx.fillRect(x + 6, j - h, j % 2 ? 3 : 8, 2);
      }
    }
    for (let i = 0; i < 19; i++) {
      const x = 55 + i * 11;
      ctx.fillStyle = i % 2 ? "#0d1531" : "#111938";
      ctx.fillRect(x, 9, 11, 88 + i * 15);
      ctx.fillStyle = `${neon}44`;
      ctx.fillRect(x, 10, 2, 23 + (i * 41 % 107));
    }
    ctx.restore();
  }
  line(ctx, [[0, HORIZON], [W, HORIZON]], neon, 2);
}

function track(ctx, time, neon) {
  const farLeft = project(-1, 1.24);
  const farRight = project(1, 1.24);
  const nearLeft = project(-1, -0.29);
  const nearRight = project(1, -0.29);
  const roadFade = ctx.createLinearGradient(0, HORIZON, 0, H);
  roadFade.addColorStop(0, "#53417c");
  roadFade.addColorStop(0.35, "#1a2750");
  roadFade.addColorStop(1, "#0c142f");
  poly(ctx, [farLeft.slice(0, 2), farRight.slice(0, 2), nearRight.slice(0, 2), nearLeft.slice(0, 2)], roadFade);

  for (const x of [-1.17, -1.055, -1, -0.5, 0.5, 1, 1.055, 1.17]) {
    const rail = [project(x, 1.24), project(x, -0.29)];
    if (Math.abs(x) === 1) line(ctx, rail, `${neon}33`, 10);
    line(ctx, rail, Math.abs(x) === 1 ? neon : `${neon}40`, Math.abs(x) === 1 ? 2 : 1);
  }

  const flow = (time * 0.19) % 0.155;
  for (let i = 0; i < 11; i++) {
    const z = 1.24 - i * 0.155 - flow;
    const [, , s] = project(0, z);
    line(ctx, [project(-0.99, z), project(0.99, z)], `${neon}38`, Math.max(0.8, 1.55 * s));
    line(ctx, [project(0, z), project(0, z - 0.055)], "#a2bed677", 2 * s);
    for (const side of [-1, 1]) {
      line(ctx, [project(side * 1.055, z), project(side * 1.16, z)], neon, 3 * s);
      line(ctx, [project(side * 1.025, z), project(side * 1.025, z - 0.024)], i % 3 === 0 ? mint : "#65a2ca", 2.8 * s);
    }
  }
  line(ctx, [project(-0.99, 0), project(0.99, 0)], "#73e7e344", 2);
}

function drawGate(ctx, gate, player) {
  const targeted = gate.chosen ?? (gate.z < SELECTION_RANGE ? gateSide(player.x) : null);
  for (const [side, effect] of gate.options.entries()) {
    const [x, y, s] = project(GATE_LANES[side], gate.z);
    const charged = effect.chargeLimit !== undefined;
    const risky = effect.op === "divide" || effect.value < 0;
    const color = risky ? coral : effect.stat === "units" ? mint : lilac;
    const edge = 94;
    const selected = targeted === side;
    ctx.save();
    if (selected && gate.chosen === null) {
      const outer = side ? 1 : -1;
      const beam = ctx.createLinearGradient(0, y, 0, FRONT);
      beam.addColorStop(0, `${color}48`);
      beam.addColorStop(1, `${color}08`);
      poly(ctx, [project(0, gate.z), project(outer, gate.z), project(outer, 0), project(0, 0)], beam);
    }
    ctx.globalAlpha = gate.chosen === null ? (targeted === null || selected ? 1 : 0.86) :
      (selected ? 0.9 : 0.08) * Math.min(1, 1 + gate.z / 0.2);
    ctx.translate(x, y);
    ctx.scale(s, s);

    ctx.fillStyle = `${color}2f`;
    ctx.fillRect(-edge, -2, edge * 2, 9);
    const gateGlow = ctx.createLinearGradient(0, -117, 0, 0);
    gateGlow.addColorStop(0, `${color}85`);
    gateGlow.addColorStop(1, `${color}08`);
    poly(ctx, [[-edge, 0], [-edge, -105], [-edge + 12, -117], [edge - 12, -117], [edge, -105], [edge, 0]], gateGlow, `${color}b0`, 1.6);
    for (let yLine = -100; yLine < -3; yLine += 10) {
      line(ctx, [[-edge + 3, yLine], [edge - 3, yLine]], `${color}22`);
    }
    line(ctx, [[-edge, 0], [-edge, -40]], color, 5);
    line(ctx, [[edge, 0], [edge, -40]], color, 5);
    line(ctx, [[-edge + 10, -117], [edge - 10, -117]], color, 3);
    if (selected) {
      ctx.strokeStyle = "#ffffff";
      ctx.lineWidth = 3.5;
      ctx.strokeRect(-edge - 4, -121, edge * 2 + 8, 123);
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(-36, 8, 72, 24);
      ctx.font = `800 16px ${sans}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = "#0b1626";
      ctx.fillText(gate.chosen === null ? "▼ 通過" : "決定", 0, 20);
    }

    ctx.fillStyle = "#101a2ee8";
    ctx.fillRect(-77, -108, 154, 80);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `800 41px ${mono}`;
    ctx.fillStyle = color;
    ctx.fillText(gateAtCap(player, effect) ? "上限" : gateMark(effect), 0, -78, 123);
    ctx.font = `750 21px ${sans}`;
    ctx.fillStyle = "#f4f8ff";
    const result = gateResult(player, effect);
    const label = gate.chosen === null ? `${statNames[effect.stat]} → ${compact(result)}` : statNames[effect.stat];
    ctx.fillText(label, 0, -45, 150);
    if (charged) {
      ctx.fillStyle = "#1c2032";
      ctx.fillRect(-53, -29, 106, 23);
      ctx.font = `800 16px ${sans}`;
      ctx.fillStyle = amber;
      ctx.fillText(effect.value >= effect.chargeLimit ? "強化済み" : `撃つと +${compact(effectIncrement(effect))}`, 0, -17, 100);
    }
    ctx.restore();
  }
}

function shadow(ctx, radius) {
  ctx.fillStyle = "#050b17aa";
  ctx.beginPath();
  ctx.ellipse(0, 4, radius, radius * 0.31, 0, 0, Math.PI * 2);
  ctx.fill();
}

function meter(ctx, fraction, width, y, color) {
  ctx.fillStyle = "#09101f";
  ctx.fillRect(-width / 2, y, width, 6);
  ctx.fillStyle = color;
  ctx.fillRect(-width / 2 + 1, y + 1, (width - 2) * fraction, 4);
}

function drawEnemy(ctx, enemy) {
  const [x, y, scale] = project(enemy.x, enemy.z);
  const large = enemy.kind === "warden";
  const shell = enemy.kind === "shell";
  const dart = enemy.kind === "dart" || enemy.kind === "rush";
  const weaver = enemy.kind === "weaver";
  const rush = enemy.kind === "rush";
  const color = enemy.shield > 0 ? lilac : enemy.hit > 0 ? "#fff3ba" : shell ? amber :
    weaver ? lilac : rush ? "#ffae6f" : coral;
  const width = large ? 63 : shell ? 29 : dart ? 20 : 22;
  const top = large ? -77 : shell ? -50 : dart ? -45 : -40;

  ctx.save();
  ctx.translate(x, y);
  ctx.scale(scale, scale);
  shadow(ctx, width * 1.12);
  for (const side of [-1, 1]) {
    poly(ctx, [[side * width, -14], [side * width * 1.18, top - 6], [side * width * 0.46, top + 9]], "#702f55", color, 1.7);
  }
  if (large || shell || rush || weaver) {
    for (const side of [-1, 1]) {
      poly(ctx, [[side * width, 0], [side * (width + 12), -14], [side * (width - 5), top + 8], [side * (width - 18), -18]], "#312538", color, 2);
    }
  }
  poly(ctx, [[-width, -17], [-width * 0.7, top + 7], [0, top], [width * 0.7, top + 7], [width, -17], [width * 0.63, -4], [-width * 0.63, -4]], enemy.hit > 0 ? "#613447" : "#38263c", color, large ? 3 : 2);
  poly(ctx, [[-width * 0.56, -23], [0, top + 10], [width * 0.56, -23], [0, -13]], "#5d3846", `${color}99`);
  if (large) poly(ctx, [[-17, -35], [0, -52], [17, -35], [0, -18]], "#ffe2a6", color, 3);
  else {
    line(ctx, [[-width * 0.57, -23], [0, -17], [width * 0.57, -23]], color, 5);
    ctx.fillStyle = "#fff9e8";
    ctx.fillRect(-3, -21, 6, 6);
  }
  if (rush && enemy.z < 0.53) line(ctx, [[0, 3], [0, 21]], "#ffbb7655", 5);
  if (large || enemy.hp < enemy.maxHp) meter(ctx, enemy.hp / enemy.maxHp, large ? 139 : 39, top - 15, color);
  ctx.restore();
}

function drawCrate(ctx, crate) {
  const [x, y, s] = project(crate.x, crate.z);
  const color = crate.hit > 0 ? "#fff2cc" : amber;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(s, s);
  shadow(ctx, 32);
  poly(ctx, [[-31, -36], [-22, -45], [22, -45], [31, -36], [31, -3], [-31, -3]], "#483923", color, 2.3);
  line(ctx, [[-21, -37], [-21, -11], [21, -11], [21, -37]], "#a2784d", 2);
  poly(ctx, [[-5, -35], [12, -35], [2, -24], [11, -24], [-8, -8], [-3, -21], [-12, -21]], color);
  meter(ctx, crate.hp / crate.maxHp, 56, -57, color);
  ctx.restore();
}

function drawSquad(ctx, player, elapsed, preview, gate) {
  const z = preview ? 0.38 : 0;
  const visible = Math.min(35, player.units);
  const rows = Math.ceil(visible / 7);
  const reserves = player.units > visible;
  if (gate && !preview && player.units > 0) {
    line(ctx, [project(player.x, 0.012), project(player.x, Math.max(0.02, gate.z))], "#ffffffaa", 1.6);
    line(ctx, [project(0, 0.02), project(0, Math.min(SELECTION_RANGE, gate.z + 0.08))], "#ffffff44", 2);
  }
  if (reserves) {
    const [x, y] = project(player.x, z - 0.09);
    const density = Math.min(6, Math.floor(Math.log10(player.units)));
    const aura = 49 + density * 6;
    const glow = ctx.createRadialGradient(x, y, 0, x, y, aura);
    glow.addColorStop(0, "#56f3c85e");
    glow.addColorStop(1, "#56f3c800");
    ctx.fillStyle = glow;
    ctx.fillRect(x - aura, y - aura, aura * 2, aura * 2);
    for (let rank = 0; rank < density; rank++) {
      const stride = z - 0.025 - rank * 0.036;
      const left = Math.max(-1, player.x - 0.24 - rank * 0.022);
      const right = Math.min(1, player.x + 0.24 + rank * 0.022);
      line(ctx, [project(left, stride), project(right, stride)], "#65f8d337", 2);
    }
  }
  const spacing = Math.min(0.075, (0.99 - Math.abs(player.x)) / 3);
  for (let row = rows - 1; row >= 0; row--) {
    const count = Math.min(7, visible - row * 7);
    for (let i = 0; i < count; i++) {
      const offset = (i - (count - 1) / 2) * spacing;
      const [x, y, s] = project(player.x + offset, z - row * 0.026);
      const bob = Math.sin(elapsed * 8 + row + i * 0.7) * 1.4;
      const accent = reserves && row % 3 === 2 ? lilac : player.weapon ? amber : mint;
      ctx.save();
      ctx.translate(x, y + bob);
      ctx.scale(s, s);
      shadow(ctx, 11);
      poly(ctx, [[-5, -6], [0, 15 + bob * 3], [5, -6]], `${accent}88`);
      poly(ctx, [[-10, -3], [-8, -17], [0, -31], [8, -17], [10, -3], [0, -9]], "#16445c", accent, 1.8);
      poly(ctx, [[-4, -16], [0, -22], [4, -16], [0, -12]], "#e6fff6");
      line(ctx, [[-7, -5], [-7, -1]], accent, 2);
      line(ctx, [[7, -5], [7, -1]], accent, 2);
      ctx.restore();
    }
  }
  if (preview || player.units === 0) return;
  if (player.modules.escort) {
    for (const side of [-1, 1]) {
      const lateral = Math.max(-1, Math.min(1, player.x + 0.33 * side));
      const [dx, dy] = project(lateral, z + 0.056);
      poly(ctx, [[dx - 13, dy - 7], [dx, dy - 23], [dx + 13, dy - 7], [dx, dy - 2]], "#3b3264", lilac, 2);
    }
  }
  const [x, y] = project(player.x, z - rows * 0.026);
  line(ctx, [[x - 10, y + 9], [x, y + 13], [x + 10, y + 9]], "#bffff099", 2);
}

function drawShot(ctx, shot) {
  for (let i = 0; i < shot.beams; i++) {
    const x = shot.x + (shot.beams === 1 ? 0 : (2 * i / (shot.beams - 1) - 1) * shot.spread * 0.8);
    const [px, py, s] = project(x, shot.z);
    const [tx, ty] = project(x, Math.max(0.03, shot.z - 0.061));
    line(ctx, [[tx, ty], [px, py]], shot.enhanced ? "#ffbd6433" : "#69ffdc33", 11 * s);
    line(ctx, [[tx, ty], [px, py]], shot.enhanced ? "#ffbd6487" : "#69ffdc7f", 5 * s);
    line(ctx, [[tx, ty], [px, py]], shot.enhanced ? "#fff1bd" : "#e0fff3", 2.3 * s);
  }
}

export function createView(canvas) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Canvas 2D is not available.");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const backdrop = document.createElement("canvas");
  let palette;
  let particles = [];
  let message = null;
  let flash = 0;
  let flashColor = mint;
  let chainGoalUntil = 0;

  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    palette = null;
  }

  function clear() {
    particles = [];
    message = null;
    flash = 0;
    chainGoalUntil = 0;
  }

  function events(list, time) {
    for (const event of list) {
      const { kind } = event;
      if (kind === "wave") {
        message = { text: `WAVE ${String(event.wave).padStart(2, "0")}`, color: mint, end: time + 1.35 };
        continue;
      }
      if (kind === "warden" || kind === "warden-shift") {
        message = { text: kind === "warden" ? "監視機の中心を狙え" : "監視機を追え", color: coral, end: time + 2.8 };
        continue;
      }
      if (kind === "warden-down") {
        message = { text: "監視機を撃破！", color: mint, end: time + 2.5 };
        continue;
      }
      if (kind === "supply") {
        message = { text: "金の補給箱を撃て", color: amber, end: time + 2.8 };
        continue;
      }
      if (kind === "shot") continue;
      if (kind === "burst" && event.chain === CHAIN_GOAL) chainGoalUntil = time + 1.65;
      const color = kind === "damage" ? coral : kind === "weapon" || kind === "charge" ? amber : kind === "armor" ? lilac : mint;
      if (kind === "gate" || kind === "weapon" || kind === "damage") {
        flash = time + 0.16;
        flashColor = kind === "gate" && event.change < 0 ? coral : color;
      }
      if (kind === "gate") {
        const { effect, change } = event;
        const text = change === 0 ? `${statNames[effect.stat]} ${effect.value === 0 ? "変化なし" : "上限"}` :
          `${statNames[effect.stat]} ${change > 0 ? "+" : "−"}${compact(Math.abs(change))}`;
        message = { text, color: flashColor, end: time + 1.5 };
      }
      if (kind === "damage") message = { text: `隊員 −${compact(-event.change)}`, color, end: time + 0.85 };
      if (kind === "weapon") message = { text: "拡散砲を装備", color, end: time + 1.8 };
      const [x, y, s] = project(event.x, event.z);
      const count = reducedMotion.matches ? 0 : kind === "hit" || kind === "armor" ? 3 : kind === "burst" || kind === "weapon" ? 13 : 7;
      for (let i = 0; i < count; i++) {
        const angle = 2 * Math.PI * i / count;
        const velocity = 34 * s + Math.random() * 85;
        particles.push({ x, y: y - 22 * s, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity - 44, time, color });
      }
    }
  }

  function draw(run, preview = false) {
    const time = run.elapsed;
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);
    const district = districts[Math.floor((run.wave - 1) / SECTOR_WAVES) % districts.length];
    if (palette !== district) {
      backdrop.width = canvas.width;
      backdrop.height = canvas.height;
      const sky = backdrop.getContext("2d");
      sky.scale(canvas.width / W, canvas.height / H);
      skyline(sky, district);
      palette = district;
    }
    ctx.drawImage(backdrop, 0, 0, W, H);
    track(ctx, reducedMotion.matches ? 0 : time, district[2]);
    for (const shot of run.shots) drawShot(ctx, shot);
    const scenery = [
      ...run.gates.map((item) => [item, drawGate]),
      ...run.crates.map((item) => [item, drawCrate]),
      ...run.enemies.map((item) => [item, drawEnemy]),
    ];
    scenery.sort(([a], [b]) => b.z - a.z);
    for (const [item, paint] of scenery) paint(ctx, item, run.player);
    const approaching = run.gates.find(({ chosen, z }) => chosen === null && z > 0 && z < SELECTION_RANGE);
    drawSquad(ctx, run.player, reducedMotion.matches ? 0 : time, preview, approaching);

    particles = particles.filter((p) => time - p.time < 0.38);
    for (const p of particles) {
      const age = time - p.time;
      ctx.globalAlpha = 1 - age / 0.38;
      const x = p.x + p.vx * age;
      const y = p.y + p.vy * age + age * age * 130;
      line(ctx, [[x, y], [x + p.vx * 0.065, y + p.vy * 0.065]], p.color, 3);
    }
    ctx.globalAlpha = 1;
    if (run.chain > 0) {
      const celebrated = time < chainGoalUntil;
      ctx.fillStyle = celebrated ? amber : "#0b1129ef";
      ctx.fillRect(319, 13, 145, celebrated ? 59 : 38);
      ctx.fillStyle = celebrated ? "#1e1724" : amber;
      ctx.font = `800 20px ${mono}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`CHAIN ×${run.chain}`, 391, 31, 136);
      ctx.fillRect(319, 48, 145 * (run.chainUntil - time) / CHAIN_TIME, 3);
      if (celebrated) {
        ctx.font = `800 16px ${sans}`;
        ctx.fillText("目標達成！", 391, 62, 136);
      }
    }
    if (!reducedMotion.matches && flash > time) {
      ctx.strokeStyle = flashColor;
      ctx.globalAlpha = (flash - time) * 2.7;
      ctx.lineWidth = 9;
      ctx.strokeRect(4, 4, W - 8, H - 8);
      ctx.globalAlpha = 1;
    }
    if (message && time < message.end) {
      ctx.fillStyle = "#0e1a2eeb";
      ctx.fillRect(CX - 106, 62, 212, 39);
      line(ctx, [[CX - 106, 100], [CX + 106, 100]], message.color, 2);
      ctx.font = `800 22px ${sans}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillStyle = message.color;
      ctx.fillText(message.text, CX, 81, 200);
    }
  }
  return { resize, clear, events, draw };
}
