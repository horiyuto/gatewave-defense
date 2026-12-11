export const MAX_X = 0.83;
export const MAX_UNITS = 32;
export const WAVE_TIME = 12;
export const WAVE_COUNT = 6;
export const RUN_TIME = WAVE_TIME * WAVE_COUNT;
export const STEP = 1 / 120;
export const GATE_LANES = [-0.5, 0.5];

const GATE_Z = 1.07;
const GATE_SPEED = 0.185;
const SHOT_SPEED = 2.45;

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const upgrade = (stat, op, value) => ({ stat, op, value });

const groupPatterns = [
  [[0.35, -0.46, "scout", 2], [3, 0.52, "scout", 2], [6.9, 0, "shell", 1], [9, -0.6, "scout", 2]],
  [[0.3, 0.46, "scout", 3], [3.3, -0.36, "shell", 2], [6.4, 0.48, "dart", 2], [9.4, -0.4, "scout", 3]],
  [[0.2, 0, "shell", 2], [3.1, 0.58, "dart", 3], [6.2, -0.5, "shell", 2], [9.4, 0, "scout", 4]],
  [[0.25, -0.45, "dart", 3], [2.4, 0.55, "shell", 2], [5.4, 0, "shell", 3], [8.9, -0.58, "dart", 3]],
  [[0.2, 0.55, "dart", 3], [2.6, -0.43, "shell", 3], [5.3, 0.48, "shell", 3], [8.7, 0, "dart", 4]],
  [[0.2, -0.52, "shell", 3], [2.4, 0.52, "dart", 3], [7, 0, "warden", 1], [8.7, -0.52, "dart", 2]],
];

const enemyTypes = {
  scout: { hp: 9, speed: 0.132, radius: 0.093, impact: 1, drift: 0.035 },
  dart: { hp: 12, speed: 0.225, radius: 0.081, impact: 2, drift: 0.105 },
  shell: { hp: 28, speed: 0.121, radius: 0.14, impact: 4, drift: 0.04 },
  warden: { hp: 690, speed: 0.067, radius: 0.32, impact: MAX_UNITS, drift: 0.09 },
};

const enemySchedule = groupPatterns.flatMap((groups, wave) =>
  groups.flatMap(([time, lane, kind, count]) =>
    Array.from({ length: count }, (_, i) => ({
      time: wave * WAVE_TIME + time + i * 0.36,
      lane: clamp(lane + (i - (count - 1) / 2) * 0.18, -0.77, 0.77),
      kind,
      wave,
    })),
  ),
).sort((a, b) => a.time - b.time);

const recruits = (value) => upgrade("units", "add", value);
const doubleTeam = upgrade("units", "multiply", 2);
const power = (value) => upgrade("power", "multiply", value);
const rate = (value) => upgrade("rate", "multiply", value);
const range = (value) => upgrade("range", "multiply", value);
const divideTeam = upgrade("units", "divide", 2);
const charge = (value, limit) => ({ ...recruits(value), chargeLimit: limit });

const gateSchedule = [
  [0.3, doubleTeam, recruits(2)],
  [6.9, power(1.5), recruits(4)],
  [13.5, charge(-4, 8), rate(1.5)],
  [20.1, doubleTeam, range(1.35)],
  [26.7, rate(1.5), recruits(-4)],
  [33.3, charge(-6, 10), power(1.5)],
  [39.9, divideTeam, rate(1.5)],
  [46.5, doubleTeam, power(1.5)],
  [53.1, range(1.35), recruits(-6)],
  [59.7, power(1.5), charge(-4, 10)],
];

const crateSchedule = [[17.1, 0.61, 43], [37.3, -0.57, 86], [56.2, 0.64, 112]];

const statLimits = {
  units: [0, MAX_UNITS],
  power: [1, 12],
  rate: [1, 8],
  range: [1, 1.6],
};

function enemyFrom({ lane, kind, wave }, sequence) {
  const type = enemyTypes[kind];
  const maxHp = Math.round(type.hp * (kind === "warden" ? 1 : 1 + 0.17 * wave));
  return {
    kind, lane, x: kind === "warden" ? -0.54 : lane, z: 1.18, age: 0,
    speed: type.speed * (kind === "warden" ? 1 : 1 + wave * 0.033),
    radius: type.radius, drift: type.drift, impact: type.impact,
    seed: kind === "warden" ? 0 : sequence * 1.7,
    hp: maxHp, maxHp, hit: 0,
  };
}

export function createRun() {
  return {
    elapsed: 0, wave: 1, phase: "playing", reason: null,
    player: { x: 0, aim: 0, units: 5, power: 1, rate: 2, range: 1, weapon: 0, cooldown: 0.12 },
    enemies: [], gates: [], crates: [], shots: [], events: [],
    kills: 0, gatesCleared: 0, nextEnemy: 0, nextGate: 0, nextCrate: 0,
  };
}

export function setAim(run, x) {
  run.player.aim = clamp(x, -MAX_X, MAX_X);
}

export function salvage(run) {
  return run.kills * 75 + run.gatesCleared * 40 + Math.floor(run.elapsed) * 10 +
    run.player.weapon * 150 + (run.phase === "won" ? 500 : 0);
}

function applyUpgrade(player, { stat, op, value }) {
  const before = player[stat];
  const result = op === "multiply" ? before * value : op === "divide" ? before / value : before + value;
  player[stat] = clamp(stat === "units" ? Math.floor(result) : result, ...statLimits[stat]);
  return player[stat] - before;
}

function updateShots(run, dt) {
  const { player } = run;
  for (const shot of run.shots) {
    const farZ = Math.min(shot.range, shot.z + SHOT_SPEED * dt);
    let impact;
    const consider = (kind, target, x, z, previousZ, radius) => {
      if (farZ < z || shot.z > previousZ || (impact && z >= impact.z)) return;
      if (Math.abs(shot.x - x) <= radius + shot.spread) impact = { kind, target, x, z };
    };

    for (const enemy of run.enemies) {
      if (enemy.hp > 0) consider("enemy", enemy, enemy.x, enemy.z, enemy.previousZ, enemy.radius);
    }
    for (const crate of run.crates) {
      if (crate.hp > 0) consider("crate", crate, crate.x, crate.z, crate.previousZ, 0.11);
    }
    for (const gate of run.gates) {
      if (gate.z <= 0) continue;
      const side = shot.x < 0 ? 0 : 1;
      const effect = gate.options[side];
      if (effect.value < effect.chargeLimit) {
        consider("charge", effect, GATE_LANES[side], gate.z, gate.previousZ, 0.3);
      }
    }

    if (impact) {
      const { kind, target, x, z } = impact;
      shot.spent = true;
      if (kind === "charge") {
        target.value = Math.min(target.chargeLimit, target.value + 2);
        run.events.push({ kind: "charge", x, z });
      } else if (target.kind === "warden" && Math.abs(shot.x - x) > 0.13 + shot.spread) {
        run.events.push({ kind: "armor", x: shot.x, z });
      } else {
        const shifts = target.kind === "warden" && target.hp > target.maxHp / 2;
        target.hp -= shot.damage;
        target.hit = 0.12;
        if (shifts && target.hp > 0 && target.hp <= target.maxHp / 2) {
          run.events.push({ kind: "warden-shift" });
        }
        if (target.hp <= 0) {
          if (kind === "crate") player.weapon++;
          else run.kills++;
        }
        run.events.push({
          kind: target.hp > 0 ? "hit" : kind === "crate" ? "weapon" : "burst",
          x, z, enemy: target.kind,
        });
      }
    }
    shot.z = farZ;
  }
  run.shots = run.shots.filter((shot) => !shot.spent && shot.z < shot.range);
}

export function advance(run, dt, axis = 0) {
  if (run.phase !== "playing") return;
  run.events.length = 0;
  run.elapsed += dt;
  const { player } = run;
  const wave = Math.min(WAVE_COUNT, 1 + Math.floor(run.elapsed / WAVE_TIME));
  if (wave !== run.wave) {
    run.wave = wave;
    run.events.push({ kind: "wave", wave });
  }

  if (axis) setAim(run, player.aim + axis * 2.55 * dt);
  player.x += clamp(player.aim - player.x, -3.25 * dt, 3.25 * dt);

  while (enemySchedule[run.nextEnemy]?.time <= run.elapsed) {
    const enemy = enemyFrom(enemySchedule[run.nextEnemy], run.nextEnemy++);
    run.enemies.push(enemy);
    if (enemy.kind === "warden") run.events.push({ kind: "warden" });
  }
  while (gateSchedule[run.nextGate]?.[0] <= run.elapsed) {
    const [, left, right] = gateSchedule[run.nextGate++];
    run.gates.push({ z: GATE_Z, options: [{ ...left }, { ...right }], chosen: null });
  }
  while (crateSchedule[run.nextCrate]?.[0] <= run.elapsed) {
    const [, x, maxHp] = crateSchedule[run.nextCrate++];
    run.crates.push({ x, z: 1.08, hp: maxHp, maxHp, hit: 0 });
    if (run.nextCrate === 1) run.events.push({ kind: "supply" });
  }

  for (const gate of run.gates) {
    gate.previousZ = gate.z;
    gate.z -= GATE_SPEED * dt;
    if (gate.z <= 0 && gate.chosen === null) {
      gate.chosen = player.x < 0 ? 0 : 1;
      const effect = gate.options[gate.chosen];
      const change = applyUpgrade(player, effect);
      run.gatesCleared++;
      run.events.push({ kind: "gate", effect, change, x: player.x, z: 0 });
      if (player.units === 0) {
        run.phase = "lost";
        run.reason = "gate";
        return;
      }
    }
  }
  run.gates = run.gates.filter((gate) => gate.z > -0.19);

  for (const enemy of run.enemies) {
    enemy.previousZ = enemy.z;
    enemy.z -= enemy.speed * dt;
    enemy.age += dt;
    enemy.hit = Math.max(0, enemy.hit - dt);
    if (enemy.kind === "warden") {
      const lane = enemy.hp > enemy.maxHp / 2 ? -0.54 : 0.54;
      const target = lane + Math.sin(enemy.age * 1.3) * enemy.drift;
      enemy.x += clamp(target - enemy.x, -0.95 * dt, 0.95 * dt);
    } else {
      enemy.x = clamp(enemy.lane + Math.sin(enemy.age * 2.1 + enemy.seed) * enemy.drift, -0.87, 0.87);
    }
  }
  for (const crate of run.crates) {
    crate.previousZ = crate.z;
    crate.z -= 0.142 * dt;
    crate.hit = Math.max(0, crate.hit - dt);
  }

  player.cooldown -= dt;
  if (player.cooldown <= 0) {
    player.cooldown += 1 / player.rate;
    run.shots.push({
      x: player.x, z: 0.055,
      spread: 0.065 + Math.floor((player.units - 1) / 5) * 0.025 + player.weapon * 0.048,
      beams: Math.min(7, Math.ceil(player.units / 4) + player.weapon),
      damage: (2.8 + player.units * 0.63) * player.power * (1 + 0.22 * player.weapon),
      range: 0.76 * player.range,
      enhanced: player.weapon > 0,
    });
    run.events.push({ kind: "shot" });
  }

  updateShots(run, dt);
  run.crates = run.crates.filter((crate) => crate.hp > 0 && crate.z > 0);

  for (const enemy of run.enemies) {
    if (enemy.hp <= 0 || enemy.z > 0) continue;
    const teamRadius = 0.075 + Math.floor((player.units - 1) / 7) * 0.037;
    if (enemy.kind === "warden" || Math.abs(enemy.x - player.x) <= enemy.radius + teamRadius) {
      player.units = Math.max(0, player.units - enemy.impact);
      run.events.push({ kind: "damage", x: player.x, z: 0 });
      if (player.units === 0) {
        run.phase = "lost";
        run.reason = enemy.kind;
        break;
      }
    }
  }
  run.enemies = run.enemies.filter((enemy) => enemy.hp > 0 && enemy.z > 0);
  if (run.phase === "playing" && run.elapsed >= RUN_TIME && run.enemies.length === 0) {
    run.phase = "won";
  }
}

export function createPreview() {
  const run = createRun();
  run.player.units = 9;
  run.gates.push({ z: 0.47, options: [doubleTeam, recruits(2)], chosen: null });
  for (const [lane, z, kind] of [[-0.58, 0.81, "scout"], [-0.27, 0.91, "scout"],
    [0.02, 0.81, "shell"], [0.32, 0.9, "scout"], [0.64, 0.8, "dart"]]) {
    run.enemies.push({ ...enemyFrom({ lane, kind, wave: 0 }, 0), z });
  }
  return run;
}
