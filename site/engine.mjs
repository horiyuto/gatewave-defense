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
const MAX_WEAPON = 6;
const MAX_MODULE = 3;
const MAX_WINGS = 6;

const ENEMY_Z = 1.18;
const GATE_Z = 1.07;
const CRATE_Z = 1.08;
const GATE_SPEED = 0.185;
const CRATE_SPEED = 0.142;
const SHOT_SPEED = 2.45;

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
  power: [1, 600],
  rate: [1, 96],
  range: [1, 1.6],
};

// Extra firing columns a large army adds on both flanks: one pair from 100 troops,
// then another every hundredfold, up to six pairs at one trillion.
export function wingPairs(units) {
  return units < 100 ? 0 : Math.min(MAX_WINGS, 1 + Math.floor((Math.log10(units) - 2) / 2 + 1e-9));
}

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

export function createRun() {
  return {
    elapsed: 0, wave: 1, phase: "playing", reason: null,
    player: { x: 0, aim: 0, units: 5, power: 1, rate: 2, range: 1, weapon: 0, cooldown: 0.12,
      modules: { rails: 0, pierce: 0, escort: 0 }, supportCooldown: 0 },
    enemies: [], gates: [], crates: [], shots: [], events: [],
    kills: 0, gatesCleared: 0, bosses: 0, rewards: [],
    chain: 0, bestChain: 0, chainUntil: 0, bonus: 0,
    pendingEnemies: waveEnemies(1), enemyWave: 1, nextEnemy: 0, nextGate: 0, nextCrate: 0,
  };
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
  return clamp(stat === "units" ? Math.floor(result) : result, ...statLimits[stat]);
}

function updateShots(run, dt) {
  const { player } = run;
  for (const shot of run.shots) {
    const farZ = Math.min(shot.range, shot.z + SHOT_SPEED * dt);
    const findImpact = () => {
      let nearest;
      const consider = (kind, target, x, z, previousZ, radius) => {
        if (shot.seen?.has(target) || farZ < z || shot.z > previousZ || (nearest && z >= nearest.z)) return;
        if (Math.abs(shot.x - x) <= radius + shot.spread) nearest = { kind, target, x, z };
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
      return nearest;
    };

    let impact = findImpact();
    while (impact) {
      const { kind, target, x, z } = impact;
      const pierces = kind === "enemy" && target.kind !== "warden" && shot.pierces > 0;
      const power = shot.damage;
      let carries = false;
      shot.spent = !pierces;
      if (kind === "charge") {
        target.value = Math.min(target.chargeLimit, target.value + effectIncrement(target));
        run.events.push({ kind: "charge", x, z });
      } else if (target.kind === "warden" && (target.shield > 0 || Math.abs(shot.x - x) > 0.13 + shot.spread)) {
        run.events.push({ kind: "armor", x: shot.x, z });
      } else {
        const half = Math.ceil(target.maxHp / 2);
        const shifts = target.kind === "warden" && target.hp > half && target.hp - shot.damage <= half;
        const before = target.hp;
        target.hp = shifts ? half : target.hp - shot.damage;
        target.hit = 0.12;
        if (shifts) {
          target.shield = 0.95;
          run.events.push({ kind: "warden-shift" });
        }
        // A folded volley holds several rounds: whatever the first kill did not need flies on.
        if (target.hp <= 0 && shot.burst > 1 && shot.damage - before >= shot.round) {
          carries = true;
          shot.damage -= before;
        }
        if (target.hp <= 0) {
          if (kind === "crate") player.weapon = Math.min(MAX_WEAPON, player.weapon + 1);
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
        run.events.push({
          kind: target.hp > 0 ? "hit" : kind === "crate" ? "weapon" : "burst",
          x, z, enemy: target.kind, chain: run.chain, damage: power, wing: shot.wing,
        });
      }
      if (carries) {
        shot.spent = false;
        impact = findImpact();
        continue;
      }
      if (!pierces) break;
      shot.pierces--;
      shot.damage *= 0.72;
      shot.seen.add(target);
      impact = findImpact();
    }
    shot.z = farZ;
  }
  run.shots = run.shots.filter((shot) => !shot.spent && shot.z < shot.range);
}

export function effectIncrement(effect) {
  return effect.increment ?? 2;
}

function shoot(run, dt) {
  const { player } = run;
  const { units, modules } = player;
  const force = units <= 32 ? units : 32 * (units / 32) ** 0.72;
  const spread = Math.min(0.284, 0.065 + Math.floor((units - 1) / 5) * 0.025 + player.weapon * 0.048);
  const beams = Math.min(9, Math.ceil(units / 4) + player.weapon);
  const damage = (2.8 + force * 0.63) * player.power * (1 + 0.22 * player.weapon);
  const volleys = Math.min(player.rate, VOLLEY_LIMIT);
  const burst = player.rate / volleys;
  const fire = (x, width, power, trails, enhanced, { wing = false, rounds = burst } = {}) => run.shots.push({
    x, z: 0.055, spread: width, beams: trails, damage: power * rounds, round: power, burst: rounds,
    range: 0.76 * player.range, enhanced, wing, pierces: modules.pierce, seen: modules.pierce ? new Set() : null,
  });
  player.cooldown -= dt;
  if (player.cooldown <= 0) {
    player.cooldown += 1 / volleys;
    fire(player.x, spread, damage, beams, player.weapon > 0);
    if (modules.rails) {
      const offset = Math.min(0.45, 0.18 + 0.055 * modules.rails + spread * 0.45);
      for (const side of [-1, 1]) {
        fire(clamp(player.x + side * offset, -0.92, 0.92), 0.07, damage * (0.24 + 0.12 * modules.rails), 1, true);
      }
    }
    for (let pair = 1; pair <= wingPairs(units); pair++) {
      const offset = spread * 0.55 + 0.085 * pair;
      for (const side of [-1, 1]) {
        const x = player.x + side * offset;
        if (Math.abs(x) <= 0.95) fire(x, 0.05, damage * 0.3, 1, player.weapon > 0, { wing: true });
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
    if (gap > 0.25 && gap < 0.76 && enemy.z < 0.76 * player.range && (!foe || enemy.z < foe.z)) foe = enemy;
  }
  if (foe) {
    player.supportCooldown = 1.9 - 0.24 * modules.escort;
    fire(foe.x, 0.084, damage * (0.5 + 0.2 * modules.escort), 2, true, { rounds: 1 });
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

  if (run.enemyWave < wave && run.nextEnemy >= run.pendingEnemies.length) {
    run.enemyWave = wave;
    run.pendingEnemies = waveEnemies(wave);
    run.nextEnemy = 0;
  }
  while (run.pendingEnemies[run.nextEnemy]?.time <= run.elapsed) {
    const enemy = enemyFrom(run.pendingEnemies[run.nextEnemy], run.nextEnemy++);
    run.enemies.push(enemy);
    if (enemy.kind === "warden") run.events.push({ kind: "warden" });
  }
  while (gateTime(run.nextGate) <= run.elapsed) {
    const [left, right] = gateOptions(run.nextGate++);
    run.gates.push({ z: GATE_Z, options: [{ ...left }, { ...right }], chosen: null });
  }
  const [crateTime, crateX, crateHp] = supplyCrate(run.nextCrate);
  if (crateTime <= run.elapsed) {
    run.nextCrate++;
    if (player.weapon + run.crates.length < MAX_WEAPON) {
      run.crates.push({ x: crateX, z: CRATE_Z, hp: crateHp, maxHp: crateHp, hit: 0 });
      if (run.nextCrate === 1) run.events.push({ kind: "supply" });
    }
  }

  for (const gate of run.gates) {
    gate.previousZ = gate.z;
    gate.z -= GATE_SPEED * dt;
    if (gate.z <= 0 && gate.chosen === null) {
      gate.chosen = gateSide(player.x);
      const effect = gate.options[gate.chosen];
      const next = gateResult(player, effect);
      const change = next - player[effect.stat];
      player[effect.stat] = next;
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
    enemy.z -= enemy.speed * (enemy.kind === "rush" && enemy.z < 0.53 ? 1.82 : 1) * dt;
    enemy.age += dt;
    enemy.hit = Math.max(0, enemy.hit - dt);
    if (enemy.kind === "warden") {
      enemy.shield = Math.max(0, (enemy.shield ?? 0) - dt);
      const lane = (enemy.hp > Math.ceil(enemy.maxHp / 2) ? 1 : -1) * enemy.approach * 0.54;
      const target = lane + Math.sin(enemy.age * 1.3) * enemy.drift;
      enemy.x += clamp(target - enemy.x, -0.95 * dt, 0.95 * dt);
    } else {
      const frequency = enemy.kind === "weaver" ? 2.85 : 2.1;
      enemy.x = clamp(enemy.lane + Math.sin(enemy.age * frequency + enemy.seed) * enemy.drift, -0.87, 0.87);
    }
  }
  for (const crate of run.crates) {
    crate.previousZ = crate.z;
    crate.z -= CRATE_SPEED * dt;
    crate.hit = Math.max(0, crate.hit - dt);
  }

  shoot(run, dt);
  updateShots(run, dt);
  run.crates = run.crates.filter((crate) => crate.hp > 0 && crate.z > 0);

  for (const enemy of run.enemies) {
    if (enemy.hp <= 0 || enemy.z > 0) continue;
    const teamRadius = Math.min(0.24, 0.075 + Math.floor((player.units - 1) / 7) * 0.037);
    if (enemy.kind === "warden" || Math.abs(enemy.x - player.x) <= enemy.radius + teamRadius) {
      const loss = enemy.kind === "warden" ? player.units :
        Math.min(player.units, enemy.impact + Math.floor(player.units * (enemy.lossRate ?? 0)));
      player.units -= loss;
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
  run.gates.push({ z: 0.58, options: gateOptions(0), chosen: null });
  for (const [lane, z, kind] of [[-0.58, 0.81, "scout"], [-0.27, 0.91, "scout"],
    [0.02, 0.81, "shell"], [0.32, 0.9, "scout"], [0.64, 0.8, "dart"]]) {
    run.enemies.push({ ...enemyFrom({ lane, kind, wave: 1 }, 0), z });
  }
  return run;
}

const waveCache = new Map();
function scheduledWave(wave) {
  if (!waveCache.has(wave)) {
    if (waveCache.size > 3) waveCache.delete(waveCache.keys().next().value);
    waveCache.set(wave, waveEnemies(wave));
  }
  return waveCache.get(wave);
}

// What is already on its way beyond the engagement line during the next `lead` seconds.
// Positions are extrapolated backwards from the exact spawn schedule, so the far field
// shows the formations that will arrive without changing when or where they do.
export function upcoming(run, lead) {
  const horizon = run.elapsed + lead;
  const enemies = [];
  const inbound = (list, from) => {
    for (let i = from; i < list.length && list[i].time < horizon; i++) {
      const enemy = enemyFrom(list[i], i);
      const wait = Math.max(0, list[i].time - run.elapsed);
      enemy.z += enemy.speed * wait;
      enemy.age = -wait;
      if (!enemy.approach) {
        const frequency = enemy.kind === "weaver" ? 2.85 : 2.1;
        enemy.x = clamp(enemy.lane + Math.sin(enemy.age * frequency + enemy.seed) * enemy.drift, -0.87, 0.87);
      }
      enemies.push(enemy);
    }
  };
  if (run.phase !== "lost") {
    inbound(run.pendingEnemies, run.nextEnemy);
    if (run.enemyWave * WAVE_TIME < horizon) inbound(scheduledWave(run.enemyWave + 1), 0);
  }
  const gates = [];
  for (let index = run.nextGate; gateTime(index) < horizon; index++) {
    gates.push({ z: GATE_Z + GATE_SPEED * (gateTime(index) - run.elapsed), options: gateOptions(index), chosen: null });
  }
  const crates = [];
  const [crateTime, crateX, crateHp] = supplyCrate(run.nextCrate);
  if (crateTime < horizon && run.player.weapon + run.crates.length < MAX_WEAPON) {
    crates.push({ x: crateX, z: CRATE_Z + CRATE_SPEED * (crateTime - run.elapsed), hp: crateHp, maxHp: crateHp, hit: 0 });
  }
  return { enemies, gates, crates };
}
