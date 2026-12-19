import { SECTOR_WAVES } from "./course.mjs";
import { CHAIN_GOAL, CHAIN_TIME, effectIncrement, gateAtCap, GATE_LANES, gateSide, upcoming } from "./engine.mjs";

const W = 480;
const H = 760;
const CX = W / 2;
const ROAD = 200;
const VP = 118;
const FRONT = 606;
// Viewing distance in field units. The engagement zone uses a true pinhole perspective;
// past FAR_FIELD the inbound approach is compressed towards the vanishing point.
const LENS = 0.56;
const FAR_FIELD = 1;
const LEAD = 2.6;
const SELECTION_RANGE = 0.62;
const RES = 3;
const DRONE_BUDGET = 96;
const mint = "#67ffdc";
const lilac = "#cbb8ff";
const coral = "#ff907e";
const amber = "#ffce75";
const azure = "#8fd8ff";
const gold = "#ffe9a0";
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

// What a gate shows: its formula, the stat it changes and how shooting charges it.
// The outcome is left for the player to work out.
export function gateCaption(player, effect) {
  return {
    formula: gateAtCap(player, effect) ? "上限" : gateMark(effect),
    stat: statNames[effect.stat],
    charge: effect.chargeLimit === undefined ? null :
      effect.value >= effect.chargeLimit ? "強化済み" : `撃つと +${compact(effectIncrement(effect))}`,
  };
}

// How the army is drawn. Up to 35 troops every drone is shown; after that each doubling adds
// drones up to a fixed budget, and from 1,000 troops each tenfold upgrades a third of the
// formation to a heavier frame, so the army keeps visibly changing all the way to one trillion.
export function formation(units) {
  if (units <= 0) return { drones: 0, columns: 7, rank: 0, tier: 0, share: 0 };
  const drones = units <= 35 ? units : Math.min(DRONE_BUDGET, Math.round(35 + 8.7 * Math.log2(units / 35)));
  const rank = Math.max(0, (Math.log10(units) - 3) / 3);
  const tier = Math.min(3, Math.floor(rank));
  return { drones, columns: drones <= 35 ? 7 : drones <= 63 ? 9 : 11, rank, tier, share: rank - tier };
}

const reach = (z) => z > FAR_FIELD ? z + 3 * (z - FAR_FIELD) ** 2 : z;
const haze = (z) => z <= 1.02 ? 1 : Math.max(0.1, 1 - (z - 1.02) / 0.85);

function at(x, distance, height = 0) {
  const s = LENS / (LENS + distance);
  return [CX + x * ROAD * s, VP + (FRONT - VP - height) * s, s];
}

function project(x, z, height = 0) {
  return at(x, reach(z), height);
}

// Lane under a pointer at the front row, where gates are decided.
export function pointerLane(clientX, left, width) {
  return ((clientX - left) / width * W - CX) / ROAD;
}

export function frontRowX(lane, left, width) {
  return left + project(lane, 0)[0] / W * width;
}

function path(ctx, points) {
  ctx.beginPath();
  ctx.moveTo(points[0][0], points[0][1]);
  for (let i = 1; i < points.length; i++) ctx.lineTo(points[i][0], points[i][1]);
}

function poly(ctx, points, fill, stroke, weight = 1) {
  path(ctx, points);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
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

function vertical(ctx, top, bottom, stops) {
  const gradient = ctx.createLinearGradient(0, top, 0, bottom);
  for (const [offset, color] of stops) gradient.addColorStop(offset, color);
  return gradient;
}

function bake(width, height, ox, oy, paint, tint, res = RES) {
  const canvas = document.createElement("canvas");
  canvas.width = Math.ceil(width * res);
  canvas.height = Math.ceil(height * res);
  const c = canvas.getContext("2d");
  c.scale(res, res);
  c.translate(ox, oy);
  paint(c);
  if (tint) {
    c.globalCompositeOperation = "source-atop";
    c.fillStyle = tint;
    c.fillRect(-ox, -oy, width, height);
  }
  return { canvas, width, height, ox, oy };
}

function stamp(ctx, sprite, x, y, s) {
  ctx.drawImage(sprite.canvas, x - sprite.ox * s, y - sprite.oy * s, sprite.width * s, sprite.height * s);
}

const enemyLooks = {
  scout: { color: coral, width: 22, top: -40 },
  dart: { color: coral, width: 20, top: -45 },
  rush: { color: "#ffae6f", width: 20, top: -45, armored: true },
  shell: { color: amber, width: 29, top: -50, armored: true },
  weaver: { color: lilac, width: 22, top: -40, armored: true },
  warden: { color: coral, width: 63, top: -77, armored: true },
};

function paintEnemy(c, kind, color) {
  const { width, top, armored } = enemyLooks[kind];
  const large = kind === "warden";
  const hull = [[-width, -17], [-width * 0.7, top + 7], [0, top], [width * 0.7, top + 7], [width, -17], [width * 0.63, -4], [-width * 0.63, -4]];
  for (const side of [-1, 1]) {
    const wing = [[side * width, -14], [side * width * 1.18, top - 6], [side * width * 0.46, top + 9]];
    c.save();
    c.translate(0, 5);
    poly(c, wing, "#12091a");
    c.restore();
    poly(c, wing, vertical(c, top - 6, -14, [[0, color], [0.35, "#8a3f63"], [1, "#2a1530"]]), color, 1.7);
  }
  if (armored) {
    for (const side of [-1, 1]) {
      const plate = [[side * width, 0], [side * (width + 12), -14], [side * (width - 5), top + 8], [side * (width - 18), -18]];
      poly(c, plate, vertical(c, top + 8, 0, [[0, "#5a4560"], [1, "#1b1424"]]), color, 2);
    }
  }
  c.save();
  c.translate(0, 7);
  poly(c, hull, "#100818");
  c.restore();
  poly(c, hull, vertical(c, top, 0, [[0, "#8c5a74"], [0.4, "#432944"], [1, "#160e20"]]), color, large ? 3 : 2);
  line(c, [[-width * 0.7, top + 7], [0, top], [width * 0.7, top + 7]], "#ffe8c8cc", large ? 2.4 : 1.4);
  poly(c, [[-width * 0.56, -23], [0, top + 10], [width * 0.56, -23], [0, -13]], vertical(c, top + 10, -13, [[0, `${color}dd`], [1, "#4a2a3e"]]));
  const core = c.createRadialGradient(0, large ? -36 : -20, 0, 0, large ? -36 : -20, width * 0.55);
  core.addColorStop(0, "#fffbe8");
  core.addColorStop(0.25, color);
  core.addColorStop(1, `${color}00`);
  c.fillStyle = core;
  c.fillRect(-width, top, width * 2, -top);
  if (large) poly(c, [[-17, -35], [0, -52], [17, -35], [0, -18]], "#ffe2a6", color, 3);
  else {
    line(c, [[-width * 0.57, -23], [0, -17], [width * 0.57, -23]], color, 4);
    c.fillStyle = "#fff9e8";
    c.fillRect(-3, -21, 6, 6);
  }
}

function paintDrone(c, tier, accent) {
  const hull = tier >= 2 ?
    [[-13, -2], [-11, -19], [-4, -27], [0, -36], [4, -27], [11, -19], [13, -2], [0, -9]] :
    [[-10, -3], [-8, -17], [0, -31], [8, -17], [10, -3], [0, -9]];
  const flame = c.createLinearGradient(0, -6, 0, 18);
  flame.addColorStop(0, "#ffffff");
  flame.addColorStop(0.3, accent);
  flame.addColorStop(1, `${accent}00`);
  for (const x of tier >= 2 ? [-6, 6] : [0]) poly(c, [[x - 5, -6], [x, 18], [x + 5, -6]], flame);
  if (tier >= 1) {
    for (const side of [-1, 1]) {
      const pod = [[side * 9, -2], [side * 17, -6], [side * 18, -17], [side * 11, -15]];
      poly(c, pod, vertical(c, -17, -2, [[0, tier >= 3 ? "#fff6d8" : "#4a3f7a"], [1, "#151a36"]]), tier >= 3 ? gold : lilac, 1.4);
    }
  }
  if (tier >= 3) {
    for (const side of [-1, 1]) {
      poly(c, [[side * 6, -20], [side * 26, -8], [side * 22, -3], [side * 8, -9]], vertical(c, -20, -3, [[0, "#fffef5"], [1, "#a98c43"]]), gold, 1.2);
    }
  }
  c.save();
  c.translate(0, 4);
  poly(c, hull, "#041620");
  c.restore();
  const body = tier >= 3 ? [[0, "#fffdf2"], [0.5, "#c9b16a"], [1, "#5b4418"]] :
    tier >= 2 ? [[0, "#ffe1a8"], [0.45, "#8a5a2a"], [1, "#2a1a10"]] :
      [[0, "#5fc4dd"], [0.45, "#1a5470"], [1, "#0b2230"]];
  poly(c, hull, vertical(c, tier >= 2 ? -36 : -31, 0, body), accent, 1.8);
  line(c, tier >= 2 ? [[-11, -19], [-4, -27], [0, -36], [4, -27], [11, -19]] : [[-8, -17], [0, -31], [8, -17]], "#ffffffaa", 1.1);
  poly(c, [[-4, -16], [0, -22], [4, -16], [0, -12]], "#e6fff6");
  if (tier >= 2) {
    line(c, [[-9, -12], [-9, -30]], accent, 2.2);
    line(c, [[9, -12], [9, -30]], accent, 2.2);
  }
  line(c, [[-7, -5], [-7, -1]], accent, 2);
  line(c, [[7, -5], [7, -1]], accent, 2);
  if (tier >= 3) {
    c.strokeStyle = "#fff4c4";
    c.lineWidth = 1.4;
    c.beginPath();
    c.ellipse(0, -42, 9, 3, 0, 0, Math.PI * 2);
    c.stroke();
  }
}

function paintCrate(c) {
  const front = [[-28, -3], [-28, -40], [22, -40], [22, -3]];
  const side = [[22, -3], [22, -40], [32, -47], [32, -10]];
  const top = [[-28, -40], [-18, -47], [32, -47], [22, -40]];
  poly(c, side, vertical(c, -47, -3, [[0, "#7a5a2c"], [1, "#2f2414"]]), amber, 1.6);
  poly(c, top, vertical(c, -47, -40, [[0, "#fff0c4"], [1, "#b48a48"]]), amber, 1.6);
  poly(c, front, vertical(c, -40, -3, [[0, "#6b5229"], [1, "#352816"]]), amber, 2.2);
  line(c, [[-20, -33], [-20, -10], [14, -10], [14, -33]], "#a2784d", 2);
  poly(c, [[-8, -35], [9, -35], [-1, -24], [8, -24], [-11, -8], [-6, -21], [-15, -21]], amber);
}

function paintGlow(c, color) {
  const glow = c.createRadialGradient(0, 0, 0, 0, 0, 32);
  glow.addColorStop(0, "#ffffff");
  glow.addColorStop(0.18, color);
  glow.addColorStop(0.5, `${color}55`);
  glow.addColorStop(1, `${color}00`);
  c.fillStyle = glow;
  c.fillRect(-32, -32, 64, 64);
}

function paintShadow(c) {
  c.scale(1, 0.32);
  const shade = c.createRadialGradient(0, 0, 0, 0, 0, 50);
  shade.addColorStop(0, "#02050ccc");
  shade.addColorStop(0.6, "#02050c66");
  shade.addColorStop(1, "#02050c00");
  c.fillStyle = shade;
  c.fillRect(-50, -50, 100, 100);
}

function createArt() {
  const cache = new Map();
  const get = (key, make) => {
    if (!cache.has(key)) cache.set(key, make());
    return cache.get(key);
  };
  return {
    enemy(kind, variant) {
      return get(`enemy:${kind}:${variant}`, () => {
        const { width, top } = enemyLooks[kind];
        const color = variant === "shield" ? lilac : enemyLooks[kind].color;
        const margin = width * 0.25 + 16;
        return bake((width + margin) * 2, -top + 30, width + margin, -top + 14, (c) => paintEnemy(c, kind, color),
          variant === "flash" ? "#fff6d8" : null);
      });
    },
    drone(tier, accent) {
      return get(`drone:${tier}:${accent}`, () => bake(60, 66, 30, 50, (c) => paintDrone(c, tier, accent), null, 2));
    },
    crate: () => get("crate", () => bake(80, 64, 36, 54, paintCrate)),
    crateFlash: () => get("crate:flash", () => bake(80, 64, 36, 54, paintCrate, "#fff6d8")),
    glow: (color) => get(`glow:${color}`, () => bake(64, 64, 32, 32, (c) => paintGlow(c, color), null, 1.5)),
    shadow: () => get("shadow", () => bake(100, 34, 50, 17, paintShadow, null, 1)),
  };
}

const districts = [
  ["#ff718c", "#ffdf91", "#55dcff"],
  ["#9653ff", "#ffc5ff", "#bc99ff"],
  ["#fc633f", "#fff59d", "#ffb474"],
  ["#1698b6", "#dcfff5", "#66dfb9"],
];

function skyline(ctx, [dusk, dawn, neon]) {
  ctx.fillStyle = vertical(ctx, 0, VP, [[0, "#080e29"], [0.42, "#382361"], [0.8, dusk], [1, "#ffcf9a"]]);
  ctx.fillRect(0, 0, W, VP + 1);
  for (let i = 1; i < 70; i++) {
    ctx.fillStyle = i % 4 ? "#ffffff60" : "#ffffffbb";
    ctx.fillRect(i * 137 % W, (i * i * 13 + i * 7) % 62, i % 4 ? 1 : 2, 1.5);
  }
  const glow = ctx.createRadialGradient(CX, VP - 10, 20, CX, VP - 10, 210);
  glow.addColorStop(0, `${dawn}cc`);
  glow.addColorStop(0.4, `${dusk}66`);
  glow.addColorStop(1, `${dusk}00`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, VP + 80);
  ctx.save();
  ctx.beginPath();
  ctx.arc(CX, VP - 6, 58, Math.PI, 0);
  ctx.clip();
  ctx.fillStyle = vertical(ctx, VP - 64, VP - 6, [[0, dawn], [1, dusk]]);
  ctx.fillRect(CX - 60, VP - 66, 120, 30);
  for (let i = 0; i < 6; i++) ctx.fillRect(CX - 60, VP - 34 + i * 6, 120, 5 - i * 0.7);
  ctx.restore();
  for (const side of [-1, 1]) {
    ctx.save();
    ctx.translate(CX, VP);
    ctx.scale(side, 1);
    for (let i = 0; i < 26; i++) {
      const x = 22 + i * 9.5;
      const h = 5 + x * ((i * 13 + side * 3 + 19) % 19) / 60;
      ctx.fillStyle = "#3b2a62aa";
      ctx.fillRect(x, -h, 11, h);
    }
    for (let i = 0; i < 12; i++) {
      const x = 48 + i * 17;
      const h = 9 + x * ((i * 7 + side + 11) % 11) / 30;
      ctx.fillStyle = "#11173a";
      ctx.fillRect(x, -h, 19, h);
      ctx.fillRect(x + 5, -h - 5, 9, 6);
      ctx.fillStyle = i % 3 ? neon : dusk;
      ctx.fillRect(x, -h, 2, h * 0.6);
      for (let j = 5; j < h; j += 6) {
        ctx.fillStyle = j % 3 ? `${neon}66` : `${dawn}bb`;
        ctx.fillRect(x + 6, j - h, j % 2 ? 3 : 7, 1.6);
      }
    }
    ctx.restore();
  }

  // Ground on both sides of the highway, fading into the horizon haze.
  ctx.fillStyle = vertical(ctx, VP, H, [[0, "#2c2150"], [0.12, "#121a3a"], [1, "#060b1c"]]);
  ctx.fillRect(0, VP, W, H - VP);
  for (const x of [1.45, 2, 2.8, 4, 6, 9]) {
    for (const side of [-1, 1]) line(ctx, [at(side * x, -0.32), [CX, VP]], `${neon}${x < 3 ? "2a" : "1a"}`, 1);
  }

  // Road surface with a wet reflection of the setting sun.
  const road = [at(-1, -0.32), at(1, -0.32), [CX + 0.5, VP], [CX - 0.5, VP]];
  poly(ctx, road, vertical(ctx, VP, H, [[0, "#6a4c86"], [0.1, "#33305e"], [0.4, "#172248"], [1, "#0a1230"]]));
  ctx.save();
  path(ctx, road);
  ctx.clip();
  const shine = ctx.createLinearGradient(CX - 90, 0, CX + 90, 0);
  shine.addColorStop(0, `${dusk}00`);
  shine.addColorStop(0.5, `${dusk}38`);
  shine.addColorStop(1, `${dusk}00`);
  ctx.fillStyle = shine;
  ctx.fillRect(CX - 90, VP, 180, H - VP);
  ctx.restore();
  for (const x of [-0.5, 0.5]) line(ctx, [at(x, -0.32), [CX, VP]], `${neon}30`, 1.2);

  // Barrier walls give the highway visible height.
  for (const side of [-1, 1]) {
    const base = at(side * 1.0, -0.32);
    const top = at(side * 1.0, -0.32, 30);
    poly(ctx, [base, top, [CX, VP], [CX, VP]], vertical(ctx, VP, H, [[0, "#2a2050"], [1, "#0d1534"]]));
    const outer = at(side * 1.08, -0.32, 30);
    poly(ctx, [top, outer, [CX, VP], [CX, VP]], "#3a2f6a");
    line(ctx, [base, [CX, VP]], `${neon}55`, 6);
    line(ctx, [base, [CX, VP]], neon, 1.8);
    line(ctx, [top, [CX, VP]], `${neon}cc`, 1.4);
  }

  const mist = vertical(ctx, VP - 14, VP + 90, [[0, `${dusk}00`], [0.22, `${dawn}55`], [0.5, `${dusk}33`], [1, `${dusk}00`]]);
  ctx.fillStyle = mist;
  ctx.fillRect(0, VP - 14, W, 104);
  line(ctx, [[0, VP], [W, VP]], `${dawn}aa`, 1.5);
}

function track(ctx, time, neon) {
  const flow = time * 0.19;
  const spacing = 0.3;
  const shift = flow % spacing;
  // Stripes are batched into near / mid / far strokes so the moving road stays cheap.
  const bands = [[], [], []];
  for (let k = 0; k < 34; k++) {
    const d = -0.3 + k * spacing - shift;
    if (at(0, d)[1] < VP + 2) break;
    bands[d < 0.9 ? 0 : d < 2.5 ? 1 : 2].push([d, k]);
  }
  const styles = [[1, 1.5, 2.2], [0.8, 1, 1.4], [0.5, 0.7, 0.8]];
  for (const [band, list] of bands.entries()) {
    if (!list.length) continue;
    const [alpha, thin, thick] = styles[band];
    const cross = new Path2D();
    const field = new Path2D();
    const dashes = new Path2D();
    const posts = new Path2D();
    const accents = new Path2D();
    const segment = (target, from, to) => {
      target.moveTo(from[0], from[1]);
      target.lineTo(to[0], to[1]);
    };
    for (const [d, k] of list) {
      segment(cross, at(-0.99, d), at(0.99, d));
      segment(field, at(-6, d), at(-1.08, d));
      segment(field, at(1.08, d), at(6, d));
      segment(dashes, at(0, d), at(0, d + 0.1));
      for (const side of [-1, 1]) segment(k % 3 === 0 ? accents : posts, at(side, d, 2), at(side, d, 28));
    }
    ctx.globalAlpha = alpha;
    ctx.lineWidth = thin;
    ctx.strokeStyle = `${neon}30`;
    ctx.stroke(cross);
    ctx.strokeStyle = `${neon}14`;
    ctx.stroke(field);
    ctx.lineWidth = thick;
    ctx.strokeStyle = "#a2bed688";
    ctx.stroke(dashes);
    ctx.strokeStyle = `${neon}99`;
    ctx.stroke(posts);
    ctx.strokeStyle = mint;
    ctx.stroke(accents);
  }
  const gap = 1.8;
  const offset = flow % gap;
  for (let k = 0; k < 6; k++) {
    const d = 0.55 + k * gap - offset;
    if (d < 0.25) continue;
    const [, , s] = at(0, d);
    ctx.globalAlpha = Math.min(1, (d - 0.25) * 1.6) * Math.min(1, s * 3) * 0.85;
    for (const side of [-1, 1]) {
      const foot = at(side * 1.24, d);
      const head = at(side * 1.24, d, 236);
      poly(ctx, [[foot[0] - 7 * s, foot[1]], [head[0] - 7 * s, head[1]], [head[0] + 7 * s, head[1]], [foot[0] + 7 * s, foot[1]]], "#141936");
      line(ctx, [[foot[0] - side * 7 * s, foot[1]], [head[0] - side * 7 * s, head[1]]], `${neon}bb`, 1.6 * s);
    }
    const beam = [at(-1.24, d, 222), at(-1.24, d, 246), at(1.24, d, 246), at(1.24, d, 222)];
    poly(ctx, beam, "#141936");
    line(ctx, [beam[0], beam[3]], neon, 2.6 * s);
    line(ctx, [beam[1], beam[2]], `${neon}55`, 1.2 * s);
    for (let i = -3; i <= 3; i++) {
      const [lx, ly] = at(i * 0.3, d, 234);
      ctx.fillStyle = i % 2 ? `${neon}cc` : "#fff2d6";
      ctx.fillRect(lx - 5 * s, ly - 2 * s, 10 * s, 4 * s);
    }
  }
  ctx.globalAlpha = 1;
  line(ctx, [project(-0.99, 0), project(0.99, 0)], "#73e7e344", 2);
}

function drawGate(ctx, gate, player, fog, ghost) {
  const targeted = gate.chosen ?? (gate.z < SELECTION_RANGE ? gateSide(player.x) : null);
  const depth = 0.035;
  for (const [side, effect] of gate.options.entries()) {
    const lane = GATE_LANES[side];
    const [x, y, s] = project(lane, gate.z);
    const risky = effect.op === "divide" || effect.value < 0;
    const color = risky ? coral : effect.stat === "units" ? mint : lilac;
    const selected = targeted === side;
    const half = 0.47;
    const pillar = 0.035;
    const tall = 117;
    ctx.save();
    if (selected && gate.chosen === null) {
      const outer = side ? 1 : -1;
      const beam = ctx.createLinearGradient(0, y, 0, FRONT);
      beam.addColorStop(0, `${color}50`);
      beam.addColorStop(1, `${color}08`);
      poly(ctx, [project(0, gate.z), project(outer, gate.z), project(outer, 0), project(0, 0)], beam);
    }
    ctx.globalAlpha = fog * (gate.chosen === null ? (targeted === null || selected ? 1 : 0.84) :
      (selected ? 0.9 : 0.08) * Math.max(0, Math.min(1, 1 + gate.z / 0.12)));
    if (ctx.globalAlpha <= 0.01) {
      ctx.restore();
      continue;
    }
    const p = (dx, height, back = 0) => project(lane + dx, gate.z + back, height);
    const curtain = vertical(ctx, y - tall * s, y, [[0, `${color}8a`], [1, `${color}10`]]);
    poly(ctx, [p(-half, 0), p(-half, tall - 12), p(half, tall - 12), p(half, 0)], curtain);
    for (let level = 18; level < tall - 14; level += 14) {
      line(ctx, [p(-half, level), p(half, level)], `${color}26`, Math.max(0.6, s));
    }
    for (const edge of [-half, half]) {
      const inner = lane + edge > 0 ? edge - pillar : edge + pillar;
      poly(ctx, [p(inner, 0), p(inner, tall), p(inner, tall, depth), p(inner, 0, depth)], "#17213c", `${color}66`, 1);
      poly(ctx, [p(edge - pillar, tall), p(edge + pillar, tall), p(edge + pillar, tall, depth), p(edge - pillar, tall, depth)], `${color}cc`);
      poly(ctx, [p(edge - pillar, 0), p(edge - pillar, tall), p(edge + pillar, tall), p(edge + pillar, 0)],
        vertical(ctx, y - tall * s, y, [[0, "#3d4a78"], [1, "#121a33"]]), color, Math.max(1, 2 * s));
      line(ctx, [p(edge, 4), p(edge, tall * 0.4)], color, Math.max(1.4, 5 * s));
    }
    poly(ctx, [p(-half, tall), p(half, tall), p(half, tall, depth), p(-half, tall, depth)], `${color}aa`);
    poly(ctx, [p(-half, tall - 12), p(-half, tall), p(half, tall), p(half, tall - 12)], "#1b2546", color, Math.max(1, 2 * s));
    if (selected) {
      poly(ctx, [p(-half - 0.05, -2), p(-half - 0.05, tall + 5), p(half + 0.05, tall + 5), p(half + 0.05, -2)], null, "#ffffff", Math.max(2, 3.5 * s));
    }

    if (gate.z < -0.05) {
      ctx.restore();
      continue;
    }
    const caption = gateCaption(player, effect);
    const label = Math.min(1.2 * s, Math.max(s, 0.42));
    ctx.translate(x, y);
    ctx.scale(label, label);
    const lift = -tall * s / label + 8;
    ctx.fillStyle = "#0e1729ee";
    ctx.fillRect(-77, lift + 9, 154, 80);
    ctx.fillStyle = color;
    ctx.fillRect(-77, lift + 9, 154, 3);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.font = `800 41px ${mono}`;
    ctx.fillStyle = color;
    ctx.fillText(caption.formula, 0, lift + 40, 140);
    ctx.font = `750 21px ${sans}`;
    ctx.fillStyle = "#f4f8ff";
    ctx.fillText(caption.stat, 0, lift + 73, 150);
    if (caption.charge && !ghost) {
      ctx.fillStyle = "#1c2032";
      ctx.fillRect(-53, lift + 80, 106, 23);
      ctx.font = `800 16px ${sans}`;
      ctx.fillStyle = amber;
      ctx.fillText(caption.charge, 0, lift + 92, 100);
    }
    if (selected) {
      ctx.fillStyle = "#ffffff";
      ctx.fillRect(-36, 8, 72, 24);
      ctx.font = `800 16px ${sans}`;
      ctx.fillStyle = "#0b1626";
      ctx.fillText(gate.chosen === null ? "▼ 通過" : "決定", 0, 20);
    }
    ctx.restore();
  }
}

function meter(ctx, fraction, width, y, color) {
  ctx.fillStyle = "#09101f";
  ctx.fillRect(-width / 2, y, width, 6);
  ctx.fillStyle = color;
  ctx.fillRect(-width / 2 + 1, y + 1, (width - 2) * Math.max(0, fraction), 4);
}

function drawEnemy(ctx, enemy, art, fog) {
  const hover = 5 + Math.sin(enemy.age * 3.1 + enemy.seed) * 2;
  const [x, y, s] = project(enemy.x, enemy.z);
  const { width, top, color } = enemyLooks[enemy.kind];
  ctx.globalAlpha = fog * 0.9;
  stamp(ctx, art.shadow(), x, y + 2 * s, s * width / 36);
  ctx.globalAlpha = fog;
  if (enemy.kind === "rush" && enemy.z < 0.53) {
    ctx.globalCompositeOperation = "lighter";
    line(ctx, [project(enemy.x, enemy.z + 0.02, 14), project(enemy.x, enemy.z + 0.16, 14)], "#ffae6f66", 10 * s);
    ctx.globalCompositeOperation = "source-over";
  }
  stamp(ctx, art.enemy(enemy.kind, enemy.shield > 0 ? "shield" : "base"), x, y - hover * s, s);
  if (enemy.hit > 0) {
    ctx.globalAlpha = fog * Math.min(1, enemy.hit / 0.09);
    stamp(ctx, art.enemy(enemy.kind, "flash"), x, y - hover * s, s);
  }
  ctx.globalAlpha = fog;
  if (enemy.kind === "warden" || enemy.hp < enemy.maxHp) {
    ctx.save();
    ctx.translate(x, y - hover * s);
    ctx.scale(Math.max(s, 0.45), Math.max(s, 0.45));
    meter(ctx, enemy.hp / enemy.maxHp, enemy.kind === "warden" ? 139 : 39, top - 15, enemy.shield > 0 ? lilac : color);
    ctx.restore();
  }
  ctx.globalAlpha = 1;
}

function drawCrate(ctx, crate, art, fog) {
  const [x, y, s] = project(crate.x, crate.z);
  ctx.globalAlpha = fog * 0.9;
  stamp(ctx, art.shadow(), x, y + 2 * s, s);
  ctx.globalAlpha = fog;
  stamp(ctx, art.crate(), x, y - 4 * s, s);
  if (crate.hit > 0) {
    ctx.globalAlpha = fog * Math.min(1, crate.hit / 0.09);
    stamp(ctx, art.crateFlash(), x, y - 4 * s, s);
  }
  ctx.globalAlpha = fog;
  ctx.save();
  ctx.translate(x, y);
  ctx.scale(Math.max(s, 0.45), Math.max(s, 0.45));
  meter(ctx, crate.hp / crate.maxHp, 56, -62, amber);
  ctx.restore();
  ctx.globalAlpha = 1;
}

const droneScale = [1, 1.1, 1.22, 1.34];

function drawSquad(ctx, player, time, preview, gate, art) {
  const z = preview ? 0.38 : 0;
  const army = formation(player.units);
  if (gate && !preview && player.units > 0) {
    line(ctx, [project(player.x, 0.012, 4), project(player.x, Math.max(0.02, gate.z), 4)], "#ffffffaa", 1.6);
    line(ctx, [project(0, 0.02), project(0, Math.min(SELECTION_RANGE, gate.z + 0.08))], "#ffffff44", 2);
  }
  if (!army.drones) return;
  const halfWidth = Math.min(0.225, 0.99 - Math.abs(player.x));
  const rows = Math.ceil(army.drones / army.columns);
  const rowGap = Math.min(0.026, 0.13 / rows);
  const [gx, gy, gs] = project(player.x, z - rows * rowGap * 0.5);
  ctx.globalCompositeOperation = "lighter";
  ctx.globalAlpha = Math.min(0.75, 0.22 + 0.1 * army.rank + (player.units > 35 ? 0.1 : 0));
  const aura = (60 + 16 * army.rank + Math.min(30, army.drones * 0.3)) * gs;
  const glow = art.glow(army.tier >= 3 ? gold : player.weapon ? amber : mint);
  ctx.drawImage(glow.canvas, gx - aura, gy - aura * 0.55, aura * 2, aura * 1.1);
  ctx.globalCompositeOperation = "source-over";
  ctx.globalAlpha = 0.85;
  stamp(ctx, art.shadow(), gx, gy, gs * (halfWidth * ROAD * 2.4 + 20) / 100);
  ctx.globalAlpha = 1;

  const upgraded = Math.round(army.share * army.drones);
  const baseAccent = player.weapon ? amber : mint;
  const accentOf = (tier) => tier === 0 ? baseAccent : tier === 1 ? lilac : tier === 2 ? amber : gold;
  let index = 0;
  for (let row = 0; row < rows; row++) {
    const count = Math.min(army.columns, army.drones - row * army.columns);
    const spacing = count > 1 ? halfWidth * 2 / (army.columns - 1) : 0;
    for (let i = 0; i < count; i++, index++) {
      const tier = Math.min(3, army.tier + (army.drones - 1 - index < upgraded ? 1 : 0));
      const offset = (i - (count - 1) / 2) * spacing;
      const [x, y, s] = project(player.x + offset, z - row * rowGap);
      const bob = Math.sin(time * 8 + row + i * 0.7) * 1.4 * s;
      stamp(ctx, art.drone(tier, accentOf(tier)), x, y + bob - 3 * s, s * droneScale[tier] * 0.9);
    }
  }
  if (preview) return;
  if (player.modules.escort) {
    for (const side of [-1, 1]) {
      const lateral = Math.max(-1, Math.min(1, player.x + 0.33 * side));
      const [dx, dy, ds] = project(lateral, z + 0.056, 26);
      stamp(ctx, art.drone(1, lilac), dx, dy, ds * 0.8);
    }
  }
  const [bx, by] = project(player.x, z, 52 + 9 * army.tier);
  const label = player.units < 10000 ? String(player.units) : compact(player.units);
  ctx.font = `800 14px ${mono}`;
  const width = ctx.measureText(label).width + 16;
  ctx.globalAlpha = 0.82;
  ctx.fillStyle = "#08101ecc";
  ctx.fillRect(bx - width / 2, by - 21, width, 18);
  ctx.fillStyle = army.tier >= 3 ? gold : mint;
  ctx.fillRect(bx - width / 2, by - 4, width, 2);
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(label, bx, by - 12);
  ctx.globalAlpha = 1;
}

const shotColors = {
  main: ["#69ffdc", "#e0fff3"],
  enhanced: ["#ffbd64", "#fff1bd"],
  wing: [azure, "#eef8ff"],
};

function drawShots(ctx, shots, art) {
  if (!shots.length) return;
  ctx.globalCompositeOperation = "lighter";
  for (const [style, [glow, core]] of Object.entries(shotColors)) {
    const heads = [];
    const outer = new Path2D();
    const inner = new Path2D();
    for (const shot of shots) {
      if ((shot.wing ? "wing" : shot.enhanced ? "enhanced" : "main") !== style) continue;
      const pellets = Math.min(6, Math.ceil(shot.burst ?? 1));
      const middle = (shot.beams - 1) / 2;
      for (let i = 0; i < shot.beams; i++) {
        const x = shot.x + (shot.beams === 1 ? 0 : (2 * i / (shot.beams - 1) - 1) * shot.spread * 0.8);
        // Folded rounds trail the central beams as a denser stream.
        const stream = Math.abs(i - middle) <= 1 ? pellets : 1;
        for (let k = 0; k < stream; k++) {
          const head = shot.z - k * 0.05;
          if (head < 0.05) break;
          const tail = Math.max(0.03, head - (k ? 0.035 : 0.12));
          const [hx, hy, hs] = project(x, head, 12);
          const [tx, ty, ts] = project(x, tail, 12);
          const quad = (target, scale) => {
            target.moveTo(tx - 1.2 * ts * scale, ty);
            target.lineTo(hx - 3.2 * hs * scale, hy);
            target.lineTo(hx + 3.2 * hs * scale, hy);
            target.lineTo(tx + 1.2 * ts * scale, ty);
            target.closePath();
          };
          if (k === 0) quad(outer, shot.wing ? 1.2 : 1.6);
          quad(inner, k ? 0.6 : 0.42);
          if (k === 0 && i === Math.floor(middle)) heads.push([hx, hy, hs]);
        }
      }
    }
    ctx.globalAlpha = 0.32;
    ctx.fillStyle = glow;
    ctx.fill(outer);
    ctx.globalAlpha = 0.95;
    ctx.fillStyle = core;
    ctx.fill(inner);
    ctx.globalAlpha = 0.8;
    const sprite = art.glow(glow);
    for (const [hx, hy, hs] of heads) {
      const size = 12 * Math.max(hs, 0.3);
      ctx.drawImage(sprite.canvas, hx - size, hy - size, size * 2, size * 2);
    }
    ctx.globalAlpha = 1;
  }
  ctx.globalCompositeOperation = "source-over";
}

const amountOf = (value) => value < 1e4 ? String(Math.max(1, Math.round(value))) : compact(value);
const LIMITS = { sparks: 240, flares: 56, rings: 20, numbers: 7 };

export function createView(canvas) {
  const ctx = canvas.getContext("2d", { alpha: false });
  if (!ctx) throw new Error("Canvas 2D is not available.");
  const reducedMotion = matchMedia("(prefers-reduced-motion: reduce)");
  const backdrop = document.createElement("canvas");
  const art = createArt();
  let palette;
  let sparks = [];
  let flares = [];
  let rings = [];
  let numbers = [];
  let lastNumber = -1;
  let message = null;
  let flash = 0;
  let flashColor = mint;
  let chainGoalUntil = 0;
  let shakeUntil = 0;
  let shakePower = 0;

  function resize() {
    const ratio = Math.min(devicePixelRatio || 1, 2);
    canvas.width = Math.max(1, Math.round(canvas.clientWidth * ratio));
    canvas.height = Math.max(1, Math.round(canvas.clientHeight * ratio));
    palette = null;
  }

  function clear() {
    sparks = [];
    flares = [];
    rings = [];
    numbers = [];
    lastNumber = -1;
    message = null;
    flash = 0;
    chainGoalUntil = 0;
    shakeUntil = 0;
  }

  const calm = () => reducedMotion.matches;

  function burstSparks(x, y, s, count, color, time, { speed = 1, lift = 44, life = 0.42, width = 3 } = {}) {
    if (calm()) return;
    const room = LIMITS.sparks - sparks.length;
    for (let i = 0; i < Math.min(count, room); i++) {
      const angle = 2 * Math.PI * (i + Math.random() * 0.6) / count;
      const velocity = (40 * s + Math.random() * 110) * speed;
      sparks.push({ x, y, vx: Math.cos(angle) * velocity, vy: Math.sin(angle) * velocity * 0.75 - lift, time, life, color, width: width * Math.max(0.5, s) });
    }
  }

  function addFlare(x, y, size, color, time, life, grow = 1.6) {
    if (flares.length >= LIMITS.flares) flares.shift();
    flares.push({ x, y, size, color, time, life, grow });
  }

  function addRing(x, y, radius, color, time, life) {
    if (calm()) return;
    if (rings.length >= LIMITS.rings) rings.shift();
    rings.push({ x, y, radius, color, time, life });
  }

  function addNumber(value, x, y, s, color, time) {
    if (numbers.length >= LIMITS.numbers) numbers.shift();
    const size = Math.min(28, 13 + 1.8 * Math.log10(Math.max(1, value))) * Math.max(0.62, s);
    const nudge = (numbers.length % 3 - 1) * 18 * Math.max(0.6, s);
    numbers.push({ text: amountOf(value), x: x + nudge, y, size, color, time });
    lastNumber = time;
  }

  function shake(power, time, duration = 0.22) {
    if (calm()) return;
    shakePower = Math.max(time < shakeUntil ? shakePower : 0, power);
    shakeUntil = Math.max(shakeUntil, time + duration);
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
        if (kind === "warden") shake(5, time, 0.5);
        continue;
      }
      if (kind === "warden-down") {
        message = { text: "監視機を撃破！", color: mint, end: time + 2.5 };
        flash = time + 0.3;
        flashColor = "#ffffff";
        continue;
      }
      if (kind === "supply") {
        message = { text: "金の補給箱を撃て", color: amber, end: time + 2.8 };
        continue;
      }
      if (kind === "shot") continue;
      const [x, y, s] = project(event.x, event.z, kind === "gate" || kind === "damage" ? 24 : 20);
      if (kind === "hit") {
        const color = event.wing ? azure : mint;
        addFlare(x, y, 22 * Math.max(s, 0.35), color, time, 0.12, 1.3);
        burstSparks(x, y, s, 3, color, time, { speed: 0.7, life: 0.22, width: 2 });
        if (event.enemy === "warden" ? time - lastNumber > 0.14 : time - lastNumber > 0.32) {
          addNumber(event.damage, x, y - 20 * s, s, "#e8fff8", time);
        }
      } else if (kind === "armor") {
        addFlare(x, y, 26 * Math.max(s, 0.35), lilac, time, 0.14, 1.2);
        burstSparks(x, y, s, 4, lilac, time, { speed: 0.8, life: 0.25, width: 2 });
      } else if (kind === "charge") {
        addFlare(x, y - 40 * s, 30 * Math.max(s, 0.35), amber, time, 0.18);
        burstSparks(x, y - 40 * s, s, 4, amber, time, { speed: 0.8, life: 0.3, width: 2 });
      } else if (kind === "burst") {
        const big = event.enemy === "warden";
        const chained = event.chain >= 2;
        const color = big ? amber : event.chain >= CHAIN_GOAL ? amber : chained ? "#ffb4d0" : coral;
        addFlare(x, y, (big ? 130 : 44) * Math.max(s, 0.3), "#ffb070", time, big ? 0.7 : 0.3, 2.3);
        addFlare(x, y, (big ? 80 : 30) * Math.max(s, 0.3), color, time, big ? 0.5 : 0.24, 2.8);
        const [, gy] = project(event.x, event.z);
        addRing(x, gy, (big ? 260 : 90) * s, color, time, big ? 0.8 : 0.42);
        burstSparks(x, y, s, big ? 46 : 14, color, time, { speed: big ? 2.3 : 1.15, life: big ? 0.9 : 0.5, width: big ? 4 : 3 });
        burstSparks(x, y, s, big ? 18 : 6, "#fff2d0", time, { speed: big ? 1.4 : 0.8, life: 0.35, width: 2 });
        if (time - lastNumber > (big ? 0 : 0.12)) addNumber(event.damage, x, y - 26 * s, s, chained ? amber : "#ffffff", time);
        if (big) shake(9, time, 0.7);
        else if (chained) shake(1.6, time, 0.1);
        if (event.chain === CHAIN_GOAL) chainGoalUntil = time + 1.65;
      } else if (kind === "weapon") {
        addFlare(x, y, 90 * Math.max(s, 0.3), amber, time, 0.5, 2.4);
        addRing(x, project(event.x, event.z)[1], 120 * s, amber, time, 0.5);
        burstSparks(x, y, s, 20, amber, time, { speed: 1.4, life: 0.6 });
        message = { text: "拡散砲を装備", color: amber, end: time + 1.8 };
        flash = time + 0.16;
        flashColor = amber;
      } else if (kind === "gate") {
        const { effect, change } = event;
        const risky = effect.op === "divide" || effect.value < 0;
        const color = risky ? coral : effect.stat === "units" ? mint : lilac;
        flash = time + 0.2;
        flashColor = change < 0 ? coral : color;
        addFlare(x, y, 110, color, time, 0.35, 1.8);
        addRing(x, project(event.x, 0)[1], 150, color, time, 0.5);
        burstSparks(x, y, 1, 22, color, time, { speed: 1.2, lift: 140, life: 0.55 });
      } else if (kind === "damage") {
        flash = time + 0.2;
        flashColor = coral;
        message = { text: `隊員 −${compact(-event.change)}`, color: coral, end: time + 0.85 };
        addFlare(x, y, 80, coral, time, 0.3, 1.6);
        burstSparks(x, y, 1, 16, coral, time, { speed: 1.4, life: 0.5 });
        shake(6, time, 0.28);
      }
    }
  }

  function drawEffects(time) {
    ctx.globalCompositeOperation = "lighter";
    rings = rings.filter((ring) => time - ring.time < ring.life);
    for (const ring of rings) {
      const t = (time - ring.time) / ring.life;
      ctx.globalAlpha = (1 - t) * 0.8;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = Math.max(1, 6 * (1 - t));
      ctx.beginPath();
      ctx.ellipse(ring.x, ring.y, ring.radius * (0.2 + t), ring.radius * (0.2 + t) * 0.3, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
    flares = flares.filter((flare) => time - flare.time < flare.life);
    for (const flare of flares) {
      const t = (time - flare.time) / flare.life;
      const size = flare.size * (1 + (flare.grow - 1) * t);
      ctx.globalAlpha = (1 - t) ** 1.4;
      ctx.drawImage(art.glow(flare.color).canvas, flare.x - size, flare.y - size, size * 2, size * 2);
    }
    sparks = sparks.filter((spark) => time - spark.time < spark.life);
    // Batch sparks by colour and fade step so a big fight costs a handful of strokes.
    const batches = new Map();
    for (const spark of sparks) {
      const age = time - spark.time;
      const fade = Math.ceil((1 - age / spark.life) * 4);
      const key = `${spark.color}|${fade}|${spark.width > 2.5 ? 3 : 2}`;
      if (!batches.has(key)) batches.set(key, new Path2D());
      const x = spark.x + spark.vx * age;
      const y = spark.y + spark.vy * age + age * age * 160;
      const trail = batches.get(key);
      trail.moveTo(x, y);
      trail.lineTo(x + spark.vx * 0.05, y + (spark.vy + age * 320) * 0.05);
    }
    for (const [key, trail] of batches) {
      const [color, fade, width] = key.split("|");
      ctx.globalAlpha = fade / 4;
      ctx.strokeStyle = color;
      ctx.lineWidth = Number(width);
      ctx.stroke(trail);
    }
    ctx.globalCompositeOperation = "source-over";
    numbers = numbers.filter((entry) => time - entry.time < 0.75);
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    for (const entry of numbers) {
      const t = (time - entry.time) / 0.75;
      const pop = t < 0.12 ? 1 + (0.12 - t) * 3 : 1;
      ctx.globalAlpha = Math.min(1, (1 - t) * 2.2);
      ctx.font = `900 ${Math.round(entry.size * pop)}px ${mono}`;
      ctx.lineWidth = 4;
      ctx.strokeStyle = "#0a0f1fcc";
      ctx.strokeText(entry.text, entry.x, entry.y - t * 30);
      ctx.fillStyle = entry.color;
      ctx.fillText(entry.text, entry.x, entry.y - t * 30);
    }
    ctx.globalAlpha = 1;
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
    const shaking = !calm() && time < shakeUntil;
    if (shaking) {
      const power = shakePower * Math.min(1, (shakeUntil - time) * 4);
      ctx.translate((Math.random() - 0.5) * power, (Math.random() - 0.5) * power);
    }
    track(ctx, calm() ? 0 : time, district[2]);

    const ahead = preview ? { enemies: [], gates: [], crates: [] } : upcoming(run, LEAD);
    const scenery = [];
    const add = (list, paint, ghost) => { for (const item of list) scenery.push([item, paint, ghost]); };
    add(run.gates, drawGate, false);
    add(ahead.gates, drawGate, true);
    add(run.crates, drawCrate, false);
    add(ahead.crates, drawCrate, true);
    add(run.enemies, drawEnemy, false);
    add(ahead.enemies, drawEnemy, true);
    scenery.sort(([a], [b]) => b.z - a.z);
    for (const [item, paint, ghost] of scenery) {
      const fog = haze(item.z) * (ghost ? 0.9 : 1);
      if (paint === drawGate) drawGate(ctx, item, run.player, fog, ghost);
      else paint(ctx, item, art, fog);
    }
    drawShots(ctx, run.shots, art);
    const approaching = run.gates.find(({ chosen, z }) => chosen === null && z > 0 && z < SELECTION_RANGE);
    drawSquad(ctx, run.player, calm() ? 0 : time, preview, approaching, art);
    drawEffects(time);
    ctx.setTransform(canvas.width / W, 0, 0, canvas.height / H, 0, 0);

    if (run.chain > 0) {
      const celebrated = time < chainGoalUntil;
      ctx.fillStyle = celebrated ? amber : "#0b1129ef";
      ctx.fillRect(319, 13, 145, celebrated ? 59 : 38);
      ctx.fillStyle = celebrated ? "#1e1724" : amber;
      ctx.font = `800 20px ${mono}`;
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText(`CHAIN ×${run.chain}`, 391, 31, 136);
      ctx.fillRect(319, 48, 145 * Math.max(0, run.chainUntil - time) / CHAIN_TIME, 3);
      if (celebrated) {
        ctx.font = `800 16px ${sans}`;
        ctx.fillText("目標達成！", 391, 62, 136);
      }
    }
    if (!calm() && flash > time) {
      ctx.strokeStyle = flashColor;
      ctx.globalAlpha = Math.min(1, (flash - time) * 3.5);
      ctx.lineWidth = 10;
      ctx.strokeRect(5, 5, W - 10, H - 10);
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
