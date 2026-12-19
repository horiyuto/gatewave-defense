import { gateOptions, gateTime, pressure, SECTOR_WAVES, supplyCrate, waveEnemies, WAVE_TIME } from "./course.mjs";

export const MAX_X = 0.83;
export const MAX_UNITS = 1_000_000_000_000;
export const STEP = 1 / 120;
export const CHAIN_TIME = 4;
export const CHAIN_GOAL = 6;
export const GATE_LANES = [-0.5, 0.5];
// Physical volleys per second. Faster fire rates fold extra rounds into each volley,
// so damage keeps scaling while the number of live projectiles stays bounded.
export const VOLLEY_LIMIT = 12;
// Everything enters at the far edge of the field, just below the horizon. Arrivals at the
// original engagement lines keep their old timetable, so only the visible approach is longer.
export const FIELD_Z = 2.2;
export const BASE_RANGE = 0.76;
export const MISSILE_SALVO = 8;
export const MISSILE_PERIOD = 1.4;
export const LASER_PERIOD = 2.4;
export const LASER_TIME = 0.5;
const MAX_WEAPON = 6;
const MAX_MODULE = 3;
const MAX_WINGS = 6;
const MAX_TIER = 12;

const ENEMY_Z = 1.18;
const GATE_Z = 1.07;
const CRATE_Z = 1.08;
const GATE_SPEED = 0.185;
const CRATE_SPEED = 0.142;
const SHOT_SPEED = 2.45;
const FAR_SPEED = 0.24;
const MISSILE_POWER = 0.9;
const LASER_POWER = 8;
const BLAST = 0.16;

export const clamp = (value, min, max) => Math.min(max, Math.max(min, value));

const enemyTypes = {
  scout: { hp: 9, speed: 0.132, radius: 0.093, impact: 1, drift: 0.035 },
  dart: { hp: 12, speed: 0.225, radius: 0.081, impact: 2, drift: 0.105 },
  shell: { hp: 28, speed: 0.121, radius: 0.14, impact: 4, drift: 0.04 },
  weaver: { hp: 15, speed: 0.153, radius: 0.1, impact: 2, drift: 0.28 },
  rush: { hp: 24, speed: 0.138, radius: 0.12, impact: 3, drift: 0.055 },
  warden: { hp: 690, speed: 0.067, radius: 0.32, impact: MAX_UNITS, drift: 0.09 },
};

export const gateSide = (x) => (x < 0 ? 0 : 1);

const statLimits = {
  units: [0, MAX_UNITS],
  missile: [0, 50_000],
  laser: [0, 20_000],
  rate: [1, 160],
  range: [1, 3],
};
const wholeStats = new Set(["units", "missile", "laser"]);

// Beyond its engagement line an object speeds up towards FAR_SPEED at the far edge,
// so slow enemies do not linger for long on the horizon.
const surgeOf = (speed, mark) => Math.max(0, FAR_SPEED - speed) / (FIELD_Z - mark);

export function leadTime(speed, mark) {
  const surge = surgeOf(speed, mark);
  const span = FIELD_Z - mark;
  return surge ? Math.log((speed + surge * span) / speed) / surge : span / speed;
}

// Where an object is when `remaining` seconds are left before it reaches its engagement line.
function placeAt(speed, mark, remaining) {
  if (remaining <= 0) return mark + speed * remaining;
  const surge = surgeOf(speed, mark);
  return surge ? mark + speed / surge * Math.expm1(surge * remaining) : mark + speed * remaining;
}

const paceAt = (speed, mark, z) => speed + Math.max(0, z - mark) * surgeOf(speed, mark);
const GATE_LEAD = leadTime(GATE_SPEED, GATE_Z);
const CRATE_LEAD = leadTime(CRATE_SPEED, CRATE_Z);

// Drone frame shown for an army: a new model at 10, 100, 1,000 ... up to one trillion.
export function tierOf(units) {
  let tier = 0;
  for (let next = 10; units >= next && tier < MAX_TIER; next *= 10) tier++;
  return tier;
}

// Extra firing columns a large army adds on both flanks: one pair from 100 troops,
// then another every hundredfold, up to six pairs at one trillion.
export function wingPairs(units) {
  return units < 100 ? 0 : Math.min(MAX_WINGS, 1 + Math.floor((Math.log10(units) - 2) / 2 + 1e-9));
}

export const laserWidth = (level) => level ? Math.min(0.2, 0.05 + 0.018 * Math.log2(level)) : 0;
export const shotReach = (player) => BASE_RANGE * player.range;

export const MODULES = {
  rails: { name: "双列砲", copy: "左右に追加の弾列。広い敵編成に強い。" },
  pierce: { name: "貫通弾", copy: "弾が当たった敵を抜けて、その奥にも届く。" },
  escort: { name: "援護ドローン", copy: "隊列の横側にいる敵を狙って援護射撃。" },
};

export function gateAtCap(player, effect) {
  return effect.op !== "divide" && effect.value > 0 && player[effect.stat] >= statLimits[effect.stat][1];
}

function enemyFrom({ lane, kind, wave }, sequence) {
  const type = enemyTypes[kind];
  const sector = Math.ceil(wave / SECTOR_WAVES);
  const approach = kind === "warden" ? (sector % 2 ? -1 : 1) : 0;
  const maxHp = Math.round(kind === "warden" && sector > 1 ? 300 * pressure(wave) :
    type.hp * (kind === "warden" ? 1 : pressure(wave)));
  return {
    kind, lane, x: approach ? approach * 0.54 : lane, z: ENEMY_Z, age: 0, approach,
    speed: type.speed * (kind === "warden" ? Math.min(1.33, 1 + (sector - 1) * 0.025) :
      Math.min(1.68, 1 + (wave - 1) * 0.033)),
    radius: type.radius, drift: type.drift, impact: type.impact,
    lossRate: wave > 6 && kind !== "warden" ?
      Math.min(0.22, type.impact * (0.012 + (wave - 6) * 0.0011)) : 0,
    seed: kind === "warden" ? 0 : sequence * 1.7,
    hp: maxHp, maxHp, hit: 0,
  };
}

function queueWave(run, wave) {
  for (const [index, item] of waveEnemies(wave).entries()) {
    const enemy = enemyFrom(item, index);
    run.incoming.push({ enemy, time: item.time, enter: item.time - leadTime(enemy.speed, ENEMY_Z) });
  }
  run.incoming.sort((a, b) => a.enter - b.enter);
}

function lateral(enemy) {
  const frequency = enemy.kind === "weaver" ? 2.85 : 2.1;
  return clamp(enemy.lane + Math.sin(enemy.age * frequency + enemy.seed) * enemy.drift, -0.87, 0.87);
}

export function createRun() {
  const run = {
    elapsed: 0, wave: 1, phase: "playing", reason: null,
    player: {
      x: 0, aim: 0, units: 5, missile: 0, laser: 0, rate: 2, range: 1, weapon: 0, cooldown: 0.12,
      missileCooldown: 0, laserCooldown: 0.8, laserTime: 0, laserTick: 0,
      modules: { rails: 0, pierce: 0, escort: 0 }, supportCooldown: 0,
    },
    enemies: [], gates: [], crates: [], shots: [], missiles: [], events: [],
    kills: 0, gatesCleared: 0, bosses: 0, rewards: [],
    chain: 0, bestChain: 0, chainUntil: 0, bonus: 0,
    incoming: [], enemyWave: 1, nextGate: 0, nextCrate: 0,
  };
  queueWave(run, 1);
  return run;
}

export function setAim(run, x) {
  run.player.aim = clamp(x, -MAX_X, MAX_X);
}

export function salvage(run) {
  return run.kills * 75 + run.gatesCleared * 40 + Math.floor(run.elapsed) * 10 +
    run.player.weapon * 150 + run.bosses * 500 + run.bonus;
}

export function selectModule(run, id) {
  if (run.phase !== "choosing" || !run.rewards.includes(id)) return false;
  run.player.modules[id]++;
  run.rewards = [];
  run.phase = "playing";
  return true;
}

export function gateResult(player, { stat, op, value }) {
  const current = player[stat];
  const result = op === "multiply" ? current * value : op === "divide" ? current / value : current + value;
  return clamp(wholeStats.has(stat) ? Math.floor(result) : result, ...statLimits[stat]);
}

export function effectIncrement(effect) {
  return effect.increment ?? 2;
}

// The warden only takes damage at its exposed core and not while its shield is up.
const shielded = (target, x, width) =>
  target.kind === "warden" && (target.shield > 0 || Math.abs(x - target.x) > 0.13 + width);
const squadSpread = (player) =>
  Math.min(0.284, 0.065 + Math.floor((player.units - 1) / 5) * 0.025 + player.weapon * 0.048);

function setUnits(run, units) {
  const { player } = run;
  const from = tierOf(player.units);
  player.units = units;
  const tier = tierOf(units);
  if (tier !== from && units > 0) run.events.push({ kind: "evolve", tier, from });
}

// Damage from any weapon. Returns the hit points the target had before this strike.
function strike(run, target, amount, x, z, details, quiet = false) {
  const before = target.hp;
  const half = Math.ceil(target.maxHp / 2);
  if (target.kind === "warden" && target.hp > half && target.hp - amount <= half) {
    target.hp = half;
    target.shield = 0.95;
    run.events.push({ kind: "warden-shift" });
  } else target.hp -= amount;
  target.hit = 0.12;
  if (target.hp <= 0) {
    if (!target.kind) run.player.weapon = Math.min(MAX_WEAPON, run.player.weapon + 1);
    else {
      run.kills++;
      run.chain++;
      run.bestChain = Math.max(run.bestChain, run.chain);
      run.chainUntil = run.elapsed + CHAIN_TIME;
      run.bonus += Math.min(5, run.chain - 1) * 15;
      if (target.kind === "warden") {
        run.bosses++;
        run.events.push({ kind: "warden-down" });
      }
    }
  }
  if (target.hp > 0 && quiet) return before;
  run.events.push({
    kind: target.hp > 0 ? "hit" : target.kind ? "burst" : "weapon",
    x, z, enemy: target.kind, chain: run.chain, damage: amount, ...details,
  });
  return before;
}

function findImpact(run, shot, farZ) {
  let found = null;
  let nearest = Infinity;
  const take = (kind, target, x, z) => {
    found = { kind, target, x, z };
    nearest = z;
  };
  for (const enemy of run.enemies) {
    if (enemy.hp <= 0 || farZ < enemy.z || enemy.z >= nearest || shot.z > enemy.previousZ) continue;
    if (Math.abs(shot.x - enemy.x) <= enemy.radius + shot.spread && !shot.seen?.has(enemy)) {
      take("enemy", enemy, enemy.x, enemy.z);
    }
  }
  for (const crate of run.crates) {
    if (crate.hp <= 0 || farZ < crate.z || crate.z >= nearest || shot.z > crate.previousZ) continue;
    if (Math.abs(shot.x - crate.x) <= 0.11 + shot.spread) take("crate", crate, crate.x, crate.z);
  }
  for (const gate of run.gates) {
    if (gate.z <= 0 || farZ < gate.z || gate.z >= nearest || shot.z > gate.previousZ) continue;
    const side = gateSide(shot.x);
    const effect = gate.options[side];
    if (effect.value < effect.chargeLimit && Math.abs(shot.x - GATE_LANES[side]) <= 0.3 + shot.spread) {
      take("charge", effect, GATE_LANES[side], gate.z);
    }
  }
  return found;
}

function updateShots(run, dt) {
  for (const shot of run.shots) {
    const farZ = Math.min(shot.range, shot.z + SHOT_SPEED * dt);
    let impact = findImpact(run, shot, farZ);
    while (impact) {
      const { kind, target, x, z } = impact;
      const pierces = kind === "enemy" && target.kind !== "warden" && shot.pierces > 0;
      let carries = false;
      shot.spent = !pierces;
      if (kind === "charge") {
        target.value = Math.min(target.chargeLimit, target.value + effectIncrement(target));
        run.events.push({ kind: "charge", x, z });
      } else if (shielded(target, shot.x, shot.spread)) {
        run.events.push({ kind: "armor", x: shot.x, z });
      } else {
        const before = strike(run, target, shot.damage, x, z, { wing: shot.wing });
        // A folded volley holds several rounds: whatever the first kill did not need flies on.
        if (target.hp <= 0 && shot.burst > 1 && shot.damage - before >= shot.round) {
          carries = true;
          shot.damage -= before;
        }
      }
      if (carries) {
        shot.spent = false;
        impact = findImpact(run, shot, farZ);
        continue;
      }
      if (!pierces) break;
      shot.pierces--;
      shot.damage *= 0.72;
      shot.seen.add(target);
      impact = findImpact(run, shot, farZ);
    }
    shot.z = farZ;
  }
  run.shots = run.shots.filter((shot) => !shot.spent && shot.z < shot.range);
}

// Damage per round before weapon-specific multipliers. A larger army hits harder.
export function firepower(player) {
  const { units } = player;
  const force = units <= 32 ? units : 32 * (units / 32) ** 0.72;
  return (2.8 + force * 0.63) * (1 + 0.22 * player.weapon);
}

function shoot(run, dt, base) {
  const { player } = run;
  const { units, modules } = player;
  const spread = squadSpread(player);
  const beams = Math.min(9, Math.ceil(units / 4) + player.weapon);
  const volleys = Math.min(player.rate, VOLLEY_LIMIT);
  const burst = player.rate / volleys;
  const fire = (x, width, power, trails, enhanced, { wing = false, rounds = burst } = {}) => run.shots.push({
    x, z: 0.055, spread: width, beams: trails, damage: power * rounds, round: power, burst: rounds,
    range: shotReach(player), enhanced, wing, pierces: modules.pierce, seen: modules.pierce ? new Set() : null,
  });
  player.cooldown -= dt;
  if (player.cooldown <= 0) {
    player.cooldown += 1 / volleys;
    fire(player.x, spread, base, beams, player.weapon > 0);
    if (modules.rails) {
      const offset = Math.min(0.45, 0.18 + 0.055 * modules.rails + spread * 0.45);
      for (const side of [-1, 1]) {
        fire(clamp(player.x + side * offset, -0.92, 0.92), 0.07, base * (0.24 + 0.12 * modules.rails), 1, true);
      }
    }
    for (let pair = 1; pair <= wingPairs(units); pair++) {
      const offset = spread * 0.55 + 0.085 * pair;
      for (const side of [-1, 1]) {
        const x = player.x + side * offset;
        if (Math.abs(x) <= 0.95) fire(x, 0.05, base * 0.3, 1, player.weapon > 0, { wing: true });
      }
    }
    run.events.push({ kind: "shot", burst, wings: wingPairs(units) });
  }
  if (!modules.escort) return;
  player.supportCooldown -= dt;
  if (player.supportCooldown > 0) return;
  let foe;
  for (const enemy of run.enemies) {
    const gap = Math.abs(enemy.x - player.x);
    if (gap > 0.25 && gap < 0.76 && enemy.z < shotReach(player) && (!foe || enemy.z < foe.z)) foe = enemy;
  }
  if (foe) {
    player.supportCooldown = 1.9 - 0.24 * modules.escort;
    fire(foe.x, 0.084, base * (0.5 + 0.2 * modules.escort), 2, true, { rounds: 1 });
  }
}

// Homing missiles go for the closest enemies in reach, several salvos' worth folded into each
// warhead once the count passes MISSILE_SALVO, and splash whatever stands next to the target.
// Fire rate speeds up salvos too; past a salvo every half second it adds weight instead.
// While the squad lines up with a warden's exposed core, half of every salvo goes for it.
function launchMissiles(run, dt, base) {
  const { player } = run;
  if (!player.missile) return;
  player.missileCooldown -= dt;
  if (player.missileCooldown > 0) return;
  const reach = shotReach(player);
  const targets = run.enemies.filter((enemy) => enemy.hp > 0 && enemy.z > 0.06 && enemy.z <= reach);
  if (!targets.length) {
    player.missileCooldown = 0;
    return;
  }
  targets.sort((a, b) => a.z - b.z);
  const tempo = player.rate / 2;
  const period = Math.max(0.5, MISSILE_PERIOD / tempo);
  const count = Math.min(MISSILE_SALVO, player.missile);
  const rounds = player.missile / count;
  const damage = base * MISSILE_POWER * rounds * tempo * period / MISSILE_PERIOD;
  const boss = targets.find((enemy) => enemy.kind === "warden" && !shielded(enemy, player.x, squadSpread(player)));
  const others = boss ? targets.filter((enemy) => enemy !== boss) : targets;
  for (let i = 0; i < count; i++) {
    const target = boss && (i % 2 === 0 || !others.length) ? boss : others[(boss ? i >> 1 : i) % others.length];
    const side = i % 2 ? 1 : -1;
    const x = clamp(player.x + side * (0.07 + 0.035 * Math.floor(i / 2)), -0.95, 0.95);
    run.missiles.push({
      x0: x, z0: 0.04, x, z: 0.04, tx: target.x, tz: target.z, target, side,
      t: 0, time: 0.42 + target.z * 0.42, damage, rounds,
    });
  }
  player.missileCooldown = period;
  run.events.push({ kind: "missile", count, rounds });
}

function updateMissiles(run, dt) {
  const { player } = run;
  const spread = squadSpread(player);
  for (const missile of run.missiles) {
    missile.t += dt;
    // Same test advance() uses to keep an enemy on the field: one that broke through is gone.
    const tracked = missile.target.hp > 0 && missile.target.z > 0;
    if (tracked) {
      missile.tx = missile.target.x;
      missile.tz = missile.target.z;
    }
    const p = Math.min(1, missile.t / missile.time);
    missile.x = missile.x0 + (missile.tx - missile.x0) * p * (2 - p);
    missile.z = missile.z0 + (missile.tz - missile.z0) * p * p;
    if (p < 1) continue;
    missile.spent = true;
    const { tx, tz } = missile;
    let primary = tracked ? missile.target : null;
    const caught = [];
    for (const enemy of run.enemies) {
      if (enemy.hp <= 0) continue;
      const reach = BLAST + enemy.radius * 0.5;
      const dx = (enemy.x - tx) / reach;
      const dz = (enemy.z - tz) / (reach * 0.8);
      if (dx * dx + dz * dz <= 1) caught.push(enemy);
    }
    if (!primary && caught.length) primary = caught[0];
    run.events.push({ kind: "blast", x: tx, z: tz, rounds: missile.rounds });
    for (const enemy of caught.includes(primary) || !primary ? caught : [primary, ...caught]) {
      if (enemy.hp <= 0) continue;
      if (shielded(enemy, player.x, spread)) {
        run.events.push({ kind: "armor", x: enemy.x, z: enemy.z });
        continue;
      }
      strike(run, enemy, missile.damage * (enemy === primary ? 1 : 0.5), enemy.x, enemy.z, { missile: true }, enemy !== primary);
    }
  }
  run.missiles = run.missiles.filter((missile) => !missile.spent);
}

// A piercing beam fired straight down the squad's lane in short pulses that fire rate quickens.
function fireLaser(run, dt, base) {
  const { player } = run;
  if (!player.laser) return;
  const reach = shotReach(player);
  const tempo = player.rate / 2;
  const period = Math.max(1.2, LASER_PERIOD / tempo);
  if (player.laserTime <= 0) {
    player.laserCooldown -= dt;
    if (player.laserCooldown > 0) return;
    if (!run.enemies.some((enemy) => enemy.hp > 0 && enemy.z > 0 && enemy.z <= reach)) {
      player.laserCooldown = 0;
      return;
    }
    player.laserTime = LASER_TIME;
    player.laserCooldown = period - LASER_TIME;
    player.laserTick = 0;
    run.events.push({ kind: "laser", level: player.laser });
  }
  player.laserTime -= dt;
  player.laserTick -= dt;
  const width = laserWidth(player.laser);
  const amount = base * LASER_POWER * player.laser * tempo * period / LASER_PERIOD * dt;
  const spark = player.laserTick <= 0;
  if (spark) player.laserTick = 0.09;
  let sparks = 0;
  for (const target of [...run.enemies, ...run.crates]) {
    if (target.hp <= 0 || target.z <= 0 || target.z > reach) continue;
    if (Math.abs(target.x - player.x) > (target.radius ?? 0.11) + width) continue;
    if (shielded(target, player.x, width)) {
      if (spark) run.events.push({ kind: "armor", x: player.x, z: target.z });
      continue;
    }
    const quiet = !spark || sparks >= 3;
    if (!quiet) sparks++;
    strike(run, target, amount, target.x, target.z, { laser: true }, quiet);
  }
}

export function advance(run, dt, axis = 0) {
  if (run.phase !== "playing") return;
  run.events.length = 0;
  run.elapsed += dt;
  if (run.elapsed > run.chainUntil) run.chain = 0;
  const { player } = run;
  const wave = 1 + Math.floor(run.elapsed / WAVE_TIME);
  if (wave !== run.wave) {
    run.wave = wave;
    run.events.push({ kind: "wave", wave });
  }

  if (axis) setAim(run, player.aim + axis * 2.9 * dt);
  player.x += clamp(player.aim - player.x, -7 * dt, 7 * dt);

  // Next wave's enemies are queued a full wave early so even the slowest can enter on time.
  while (run.enemyWave * WAVE_TIME - WAVE_TIME <= run.elapsed) queueWave(run, ++run.enemyWave);
  while (run.incoming.length && run.incoming[0].enter <= run.elapsed) {
    const { enemy, time } = run.incoming.shift();
    enemy.age = run.elapsed - time;
    enemy.z = placeAt(enemy.speed, ENEMY_Z, time - run.elapsed);
    if (!enemy.approach) enemy.x = lateral(enemy);
    run.enemies.push(enemy);
    if (enemy.kind === "warden") run.events.push({ kind: "warden" });
  }
  while (gateTime(run.nextGate) - GATE_LEAD <= run.elapsed) {
    const time = gateTime(run.nextGate);
    const [left, right] = gateOptions(run.nextGate++);
    run.gates.push({ z: placeAt(GATE_SPEED, GATE_Z, time - run.elapsed), options: [{ ...left }, { ...right }], chosen: null });
  }
  const [crateTime, crateX, crateHp] = supplyCrate(run.nextCrate);
  if (crateTime - CRATE_LEAD <= run.elapsed) {
    run.nextCrate++;
    if (player.weapon + run.crates.length < MAX_WEAPON) {
      run.crates.push({ x: crateX, z: placeAt(CRATE_SPEED, CRATE_Z, crateTime - run.elapsed), hp: crateHp, maxHp: crateHp, hit: 0 });
      if (run.nextCrate === 1) run.events.push({ kind: "supply" });
    }
  }

  for (const gate of run.gates) {
    gate.previousZ = gate.z;
    gate.z -= paceAt(GATE_SPEED, GATE_Z, gate.z) * dt;
    if (gate.z <= 0 && gate.chosen === null) {
      gate.chosen = gateSide(player.x);
      const effect = gate.options[gate.chosen];
      const next = gateResult(player, effect);
      const change = next - player[effect.stat];
      run.gatesCleared++;
      run.events.push({ kind: "gate", effect, change, x: player.x, z: 0 });
      if (effect.stat === "units") setUnits(run, next);
      else player[effect.stat] = next;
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
    enemy.z -= paceAt(enemy.speed, ENEMY_Z, enemy.z) * (enemy.kind === "rush" && enemy.z < 0.53 ? 1.82 : 1) * dt;
    enemy.age += dt;
    enemy.hit = Math.max(0, enemy.hit - dt);
    if (enemy.kind === "warden") {
      enemy.shield = Math.max(0, (enemy.shield ?? 0) - dt);
      const lane = (enemy.hp > Math.ceil(enemy.maxHp / 2) ? 1 : -1) * enemy.approach * 0.54;
      const target = lane + Math.sin(enemy.age * 1.3) * enemy.drift;
      enemy.x += clamp(target - enemy.x, -0.95 * dt, 0.95 * dt);
    } else enemy.x = lateral(enemy);
  }
  for (const crate of run.crates) {
    crate.previousZ = crate.z;
    crate.z -= paceAt(CRATE_SPEED, CRATE_Z, crate.z) * dt;
    crate.hit = Math.max(0, crate.hit - dt);
  }

  const base = firepower(player);
  shoot(run, dt, base);
  updateShots(run, dt);
  launchMissiles(run, dt, base);
  updateMissiles(run, dt);
  fireLaser(run, dt, base);
  run.crates = run.crates.filter((crate) => crate.hp > 0 && crate.z > 0);

  for (const enemy of run.enemies) {
    if (enemy.hp <= 0 || enemy.z > 0) continue;
    const teamRadius = Math.min(0.24, 0.075 + Math.floor((player.units - 1) / 7) * 0.037);
    if (enemy.kind === "warden" || Math.abs(enemy.x - player.x) <= enemy.radius + teamRadius) {
      const loss = enemy.kind === "warden" ? player.units :
        Math.min(player.units, enemy.impact + Math.floor(player.units * (enemy.lossRate ?? 0)));
      setUnits(run, player.units - loss);
      run.events.push({ kind: "damage", change: -loss, x: player.x, z: 0 });
      if (player.units === 0) {
        run.phase = "lost";
        run.reason = enemy.kind;
        break;
      }
    }
  }
  run.enemies = run.enemies.filter((enemy) => enemy.hp > 0 && enemy.z > 0);
  if (run.phase === "playing" && run.events.some(({ kind }) => kind === "warden-down")) {
    run.rewards = Object.keys(MODULES).filter((id) => player.modules[id] < MAX_MODULE);
    if (run.rewards.length) run.phase = "choosing";
  }
}

export function createPreview() {
  const run = createRun();
  run.incoming = [];
  run.gates.push({ z: 0.58, options: gateOptions(0), chosen: null });
  for (const [lane, z, kind] of [[-0.58, 0.81, "scout"], [-0.27, 0.91, "scout"],
    [0.02, 0.81, "shell"], [0.32, 0.9, "scout"], [0.64, 0.8, "dart"],
    [-0.4, 1.45, "scout"], [0.45, 1.7, "dart"], [0, 1.95, "shell"], [-0.2, 2.1, "scout"]]) {
    run.enemies.push({ ...enemyFrom({ lane, kind, wave: 1 }, 0), z });
  }
  run.gates.push({ z: 1.6, options: gateOptions(1), chosen: null });
  return run;
}
