import assert from "node:assert/strict";
import test from "node:test";
import { advance, createRun, gateAtCap, gateSide, MAX_UNITS, MAX_X, salvage, selectModule, setAim, STEP, upcoming, VOLLEY_LIMIT, wingPairs } from "../site/engine.mjs";
import { gateTime, horde, pressure, waveEnemies } from "../site/course.mjs";
import { compact, formation, frontRowX, gateCaption, pointerLane } from "../site/view.mjs";

function step(run, seconds, steer) {
  for (let i = 0; i < Math.ceil(seconds / STEP) && run.phase === "playing"; i++) {
    steer?.(run);
    advance(run, STEP);
  }
}

function isolatedRun() {
  const run = createRun();
  run.nextEnemy = run.nextGate = run.nextCrate = Infinity;
  run.enemyWave = Infinity;
  return run;
}

const effect = (stat, op, value, extra) => ({ stat, op, value, ...extra });

function gateAt(z, left, right) {
  return { z, options: [left, right], chosen: null };
}

function enemyAt(x, z, extra) {
  return {
    kind: "scout", lane: x, x, z, age: 0, speed: 0, drift: 0, seed: 0,
    radius: 0.1, hp: 100, maxHp: 100, hit: 0, impact: 1, ...extra,
  };
}

test("chains reward quick kills, cap the bonus, and expire without losing points", () => {
  const run = isolatedRun();
  run.player.rate = 8;
  const kill = () => {
    run.enemies.push(enemyAt(0, 0.12, { hp: 1 }));
    step(run, 0.2);
  };
  for (let i = 0; i < 7; i++) kill();
  assert.equal(run.chain, 7);
  assert.equal(salvage(run), 7 * 75 + 10 + 15 + 30 + 45 + 60 + 75 + 75);
  step(run, 4);
  assert.equal(run.chain, 0);
  kill();
  assert.equal(run.chain, 1);
  assert.equal(run.bestChain, 7);
  assert.equal(run.bonus, 300);
});

test("the first real pair applies the chosen side only once", () => {
  for (const [aim, count] of [[-0.5, 10], [0.5, 7], [0, 7]]) {
    const run = createRun();
    setAim(run, aim);
    step(run, 6.4);
    assert.equal(run.gatesCleared, 1);
    assert.equal(run.player.units, count);
    setAim(run, -aim);
    step(run, 0.25);
    assert.equal(run.gatesCleared, 1);
    assert.equal(run.player.units, count);
  }
});

test("the squad cap, subtraction, and integer division affect survival", () => {
  const run = isolatedRun();
  run.player.units = MAX_UNITS - 10;
  run.gates.push(gateAt(0, effect("units", "add", 2), effect("units", "multiply", 2)));
  advance(run, STEP);
  assert.equal(run.player.units, MAX_UNITS);
  run.gates.push(gateAt(0, effect("units", "add", 2), effect("units", "add", -3)));
  advance(run, STEP);
  assert.equal(run.player.units, MAX_UNITS - 3);
  run.gates.push(gateAt(0, effect("units", "add", 2), effect("units", "divide", 2)));
  advance(run, STEP);
  assert.equal(run.player.units, Math.floor((MAX_UNITS - 3) / 2));
  run.gates.push(gateAt(0, effect("units", "add", 2), effect("units", "add", -MAX_UNITS)));
  advance(run, STEP);
  assert.equal(run.player.units, 0);
  assert.equal(run.phase, "lost");
  assert.equal(run.reason, "gate");
});

test("shooting a reactive gate charges that side, not its neighbor or the squad before crossing", () => {
  const run = isolatedRun();
  const pair = gateAt(0.59, effect("units", "add", -4, { chargeLimit: 4 }), effect("units", "add", 2));
  run.gates.push(pair);
  setAim(run, 0.5);
  step(run, 0.8);
  assert.equal(pair.options[0].value, -4);
  setAim(run, -0.5);
  step(run, 1.65);
  assert.ok(pair.options[0].value > 0);
  assert.equal(pair.options[1].value, 2);
  assert.equal(run.player.units, 5);
  step(run, 0.82);
  assert.equal(run.player.units, 9);
  assert.equal(run.gatesCleared, 1);
});

test("weapon-stat gates change actual damage, shot count, and reach", () => {
  for (const [stat, getResult] of [
    ["power", (run) => run.enemies[0].hp],
    ["rate", (run) => run.enemies[0].hp],
    ["range", (run) => run.enemies[1].hp],
  ]) {
    const results = [1, 1.5].map((factor) => {
      const run = isolatedRun();
      run.gates.push(gateAt(0, effect("units", "add", 2), effect(stat, "multiply", factor)));
      run.enemies.push(enemyAt(0.5, 0.51), enemyAt(-0.5, 0.94));
      advance(run, STEP);
      setAim(run, stat === "range" ? -0.5 : 0.5);
      step(run, 2);
      return getResult(run);
    });
    assert.ok(results[1] < results[0], stat);
    if (stat === "range") assert.equal(results[0], 100);
  }
});

test("a supply crate must be shot open and grants a stronger, wider shot exactly once", () => {
  const run = isolatedRun();
  const crate = { x: 0.58, z: 0.5, hp: 10, maxHp: 10, hit: 0 };
  run.crates.push(crate);
  setAim(run, -0.5);
  const originalShot = advanceUntilShot(run);
  step(run, 0.55);
  assert.equal(crate.hp, 10);
  assert.equal(run.player.weapon, 0);
  setAim(run, 0.58);
  step(run, 2.4);
  assert.equal(run.crates.length, 0);
  assert.equal(run.player.weapon, 1);
  const upgradedShot = advanceUntilShot(run);
  assert.ok(upgradedShot.damage > originalShot.damage);
  assert.ok(upgradedShot.spread > originalShot.spread);
  assert.ok(upgradedShot.enhanced);
});

function advanceUntilShot(run) {
  for (let i = 0; i < 1 / STEP; i++) {
    advance(run, STEP);
    if (run.events.some(({ kind }) => kind === "shot")) return run.shots.at(-1);
  }
  assert.fail("the squad did not shoot");
}

test("enemy contact depletes the squad; another lane is safe and movement stays in bounds", () => {
  for (const [aim, remaining] of [[0, 3], [3, 5]]) {
    const run = isolatedRun();
    setAim(run, aim);
    run.enemies.push(enemyAt(0, 0.1, { speed: 0.2, impact: 2 }));
    step(run, 0.7);
    assert.equal(run.player.units, remaining);
    assert.equal(run.enemies.length, 0);
    assert.equal(run.player.x, aim ? MAX_X : 0);
  }
});

test("parking on either side cannot defeat the final warden; a retry resets the run", () => {
  for (const x of [-MAX_X, MAX_X]) {
    const run = createRun();
    step(run, 94, (state) => setAim(state, x));
    assert.equal(run.phase, "lost");
    assert.equal(run.reason, "warden");
    assert.equal(run.player.units, 0);
    const endTime = run.elapsed;
    advance(run, STEP);
    assert.equal(run.elapsed, endTime);
  }
  const retry = createRun();
  assert.deepEqual(retry.player, createRun().player);
  assert.equal(retry.player.units, 5);
  assert.equal(retry.gatesCleared, 0);
  assert.equal(salvage(retry), 0);
});

test("a boss stops the clock for a meaningful module choice without resetting the squad", () => {
  const run = isolatedRun();
  run.elapsed = 73;
  Object.assign(run.player, { units: 1280, power: 3, weapon: 2 });
  Object.assign(run.player.modules, { rails: 3 });
  run.enemies.push(enemyAt(0, 0.18, { kind: "warden", approach: 0, hp: 1, maxHp: 1 }));
  step(run, 0.4);
  assert.equal(run.phase, "choosing");
  assert.equal(run.wave, 7);
  assert.equal(run.bosses, 1);
  const before = run.elapsed;
  advance(run, STEP);
  assert.equal(run.elapsed, before);
  assert.deepEqual(run.rewards, ["pierce", "escort"]);
  assert.equal(selectModule(run, "rails"), false);
  assert.equal(selectModule(run, "pierce"), true);
  assert.equal(selectModule(run, "escort"), false);
  assert.deepEqual(run.player.modules, { rails: 3, pierce: 1, escort: 0 });
  assert.deepEqual([run.player.units, run.player.power, run.player.weapon], [1280, 3, 2]);
  advance(run, STEP);
  assert.ok(run.elapsed > before);
  const retry = createRun();
  assert.equal(retry.bosses, 0);
  assert.equal(retry.elapsed, 0);
  assert.deepEqual(retry.player.modules, { rails: 0, pierce: 0, escort: 0 });
});

test("a wide or piercing build changes which targets the squad can damage", () => {
  for (const [module, x] of [["rails", 0.29], ["pierce", 0], ["escort", 0.57]]) {
    for (const rank of [0, 1]) {
      const run = isolatedRun();
      run.player.modules[module] = rank;
      if (module === "pierce") run.enemies.push(enemyAt(0, 0.16));
      const target = enemyAt(x, 0.24);
      run.enemies.push(target);
      step(run, 0.32);
      assert.equal(target.hp < 100, rank > 0, module);
    }
  }
});

test("1,000 and 10,000 recruits deal progressively more real damage without spawning individual units", () => {
  const results = [32, 1000, 10000, MAX_UNITS].map((units) => {
    const run = isolatedRun();
    run.player.units = units;
    const target = enemyAt(0, 0.2, { hp: 1e15, maxHp: 1e15 });
    run.enemies.push(target);
    step(run, 0.25);
    assert.ok(run.shots.length <= 1 + 2 * wingPairs(units));
    assert.equal(run.player.units, units);
    return target.hp;
  });
  assert.ok(results.every((hp, i) => i === 0 || hp < results[i - 1]));
});

test("fire rate keeps adding real damage far past the old 8/s ceiling while volleys stay bounded", () => {
  const damageAt = (rate) => {
    const run = isolatedRun();
    run.player.rate = rate;
    const target = enemyAt(0, 0.3, { hp: 1e9, maxHp: 1e9 });
    run.enemies.push(target);
    let volleys = 0;
    for (let i = 0; i < 3 / STEP; i++) {
      advance(run, STEP);
      volleys += run.events.filter(({ kind }) => kind === "shot").length;
    }
    assert.ok(volleys <= 3 * VOLLEY_LIMIT + 1, `${rate}/s fired ${volleys} volleys`);
    return 1e9 - target.hp;
  };
  const dealt = [8, 24, 96].map(damageAt);
  assert.ok(dealt[1] > dealt[0] * 2.5 && dealt[2] > dealt[1] * 3.5, dealt.join(" < "));
  const run = isolatedRun();
  run.player.rate = 60;
  assert.equal(gateAtCap(run.player, effect("rate", "multiply", 1.3)), false);
  run.player.rate = 96;
  assert.equal(gateAtCap(run.player, effect("rate", "multiply", 1.3)), true);
});

test("a folded volley spends only what each kill needs and carries the rest down the lane", () => {
  for (const [rate, survivors] of [[12, 1], [48, 0]]) {
    const run = isolatedRun();
    run.player.rate = rate;
    run.player.cooldown = 0;
    run.enemies.push(enemyAt(0, 0.3, { hp: 5 }), enemyAt(0, 0.4, { hp: 5 }));
    advance(run, STEP);
    step(run, 0.2);
    assert.equal(run.enemies.length, survivors, `${rate}/s`);
  }
});

test("a growing army adds firing columns that reach targets off its own lane", () => {
  assert.deepEqual([99, 100, 1e4, 1e6, 1e8, 1e10, MAX_UNITS].map(wingPairs), [0, 1, 2, 3, 4, 5, 6]);
  for (const [units, reached] of [[40, false], [1e6, true]]) {
    const run = isolatedRun();
    run.player.units = units;
    const flank = enemyAt(0.45, 0.3, { radius: 0.05 });
    run.enemies.push(flank);
    step(run, 0.4);
    assert.equal(flank.hp < 100, reached, String(units));
  }
});

test("the far field previews exactly the enemies and gates that will arrive", () => {
  const run = createRun();
  step(run, 4.5);
  const ahead = upcoming(run, 2.6);
  const gate = ahead.gates[0];
  assert.ok(ahead.enemies.length > 0 && ahead.enemies.every(({ z }) => z >= 1.18));
  assert.ok(gate.z > 1.07);
  step(run, gateTime(run.nextGate) - run.elapsed + STEP);
  const real = run.gates.at(-1);
  assert.deepEqual(real.options.map(({ stat, op, value }) => [stat, op, value]),
    gate.options.map(({ stat, op, value }) => [stat, op, value]));

  const later = createRun();
  step(later, 4.5);
  const first = upcoming(later, 2.6).enemies[0];
  step(later, (first.z - 1.18) / first.speed - 0.03);
  const ghost = upcoming(later, 2.6).enemies.find(({ kind, lane }) => kind === first.kind && lane === first.lane);
  step(later, 0.06);
  const spawned = later.enemies.find(({ kind, lane }) => kind === ghost.kind && lane === ghost.lane);
  assert.ok(spawned, "the previewed enemy spawned");
  assert.ok(Math.abs(spawned.z - ghost.z) < 0.03 && Math.abs(spawned.x - ghost.x) < 0.03);
});

test("gates show the formula and stat but never the outcome before they are chosen", () => {
  const player = createRun().player;
  player.units = 7;
  const caption = gateCaption(player, effect("units", "multiply", 2));
  assert.deepEqual(caption, { formula: "×2", stat: "隊員", charge: null });
  assert.ok(!JSON.stringify(caption).includes("14"));
  assert.equal(gateCaption(player, effect("units", "add", -4, { chargeLimit: 8 })).charge, "撃つと +2");
  player.units = MAX_UNITS;
  assert.equal(gateCaption(player, effect("units", "add", 4)).formula, "上限");
});

test("the drawn army keeps changing with every tenfold up to one trillion within a fixed budget", () => {
  let previous = formation(1);
  for (let power = 1; power <= 12; power++) {
    const next = formation(10 ** power);
    assert.ok(next.drones > previous.drones || next.rank > previous.rank, `10^${power}`);
    assert.ok(next.drones <= 96);
    previous = next;
  }
  assert.equal(formation(35).drones, 35);
  assert.equal(formation(MAX_UNITS).tier, 3);
});

test("the abbreviated army count does not round up to the cap prematurely", () => {
  assert.equal(compact(MAX_UNITS - 1), "9999億");
  assert.equal(compact(MAX_UNITS), "1兆");
});

test("the actual course continues across several bosses, grows past 1,000 troops, and stays bounded", () => {
  const run = createRun();
  const rightSide = [false, false, true, false, false, true, false, true, false, false];
  let peak = 0;
  let maxActive = 0;
  for (let frame = 0; frame < 1200 / STEP && run.phase !== "lost"; frame++) {
    if (run.phase === "choosing") assert.equal(selectModule(run, run.rewards[0]), true);
    const gate = run.gates.find(({ z }) => z > 0 && z < 0.24);
    const warden = run.enemies.find(({ kind }) => kind === "warden");
    const crate = run.crates.find(({ z }) => z > 0.15 && z < 0.68);
    const nearest = run.enemies.reduce((closest, enemy) => !closest || enemy.z < closest.z ? enemy : closest, null);
    const valueOf = (effect) => {
      const { stat, op, value } = effect;
      if (op === "divide" || value < 0) return -1;
      if (gateAtCap(run.player, effect)) return 0;
      return stat === "units" ? Math.min(20, (op === "multiply" ? value - 1 : value / run.player.units) * 20) : 11;
    };
    const side = gate && (run.gatesCleared < 10 ? Number(rightSide[run.gatesCleared]) :
      Number(valueOf(gate.options[1]) > valueOf(gate.options[0])));
    setAim(run, gate && (!warden || (gate.z < 0.105 && valueOf(gate.options[side]) > 0)) ? (side ? 0.55 : -0.55) :
      warden ? warden.x : (crate || nearest)?.x ?? 0.4);
    advance(run, STEP);
    peak = Math.max(peak, run.player.units);
    maxActive = Math.max(maxActive, run.enemies.length + run.gates.length + run.crates.length + run.shots.length);
  }
  console.log(`course bot: wave ${run.wave}, bosses ${run.bosses}, peak ${peak}, active ${maxActive}, ${run.phase}`);
  assert.ok(run.bosses >= 3);
  assert.ok(run.wave > 18);
  assert.ok(peak >= 1000 && peak <= MAX_UNITS);
  assert.ok(Number.isSafeInteger(peak));
  assert.ok(maxActive < 160);
});

test("later sectors introduce new enemy roles and denser formations", () => {
  const before = Array.from({ length: 6 }, (_, index) => waveEnemies(index + 1)).flat();
  const later = Array.from({ length: 6 }, (_, index) => waveEnemies(index + 7)).flat();
  assert.ok(!before.some(({ kind }) => kind === "weaver" || kind === "rush"));
  assert.ok(later.some(({ kind }) => kind === "weaver") && later.some(({ kind }) => kind === "rush"));
  assert.ok(later.length > before.length);
  assert.ok(pressure(18) > pressure(12) && pressure(12) > pressure(6));
});

test("a touch on either half of the field steers the front row directly under the finger", () => {
  const left = 12;
  const width = 366;
  for (const fraction of [0.08, 0.3, 0.49, 0.51, 0.7, 0.92]) {
    const clientX = left + width * fraction;
    const lane = pointerLane(clientX, left, width);
    assert.equal(gateSide(lane), fraction < 0.5 ? 0 : 1);
    if (Math.abs(lane) <= MAX_X) assert.ok(Math.abs(frontRowX(lane, left, width) - clientX) < 1e-9);
  }
  // The squad's previous position does not change where a touch sends it.
  for (const previous of [-MAX_X, MAX_X]) {
    const run = isolatedRun();
    setAim(run, previous);
    setAim(run, pointerLane(left + width * 0.3, left, width));
    assert.ok(run.player.aim < 0);
  }
});

test("a lane change made just before contact reaches the side shown when the gate locks", () => {
  for (const [from, to, expected] of [[0.45, -0.45, 0], [-0.45, 0.45, 1]]) {
    const run = isolatedRun();
    run.player.x = run.player.aim = from;
    const pair = gateAt(0.02, effect("units", "add", 3), effect("units", "add", 1));
    run.gates.push(pair);
    setAim(run, to);
    let shown;
    while (pair.chosen === null) {
      shown = gateSide(run.player.x);
      advance(run, STEP);
    }
    assert.equal(pair.chosen, expected);
    assert.equal(pair.chosen, shown);
    assert.equal(run.player.units, 5 + (expected === 0 ? 3 : 1));
  }
});

test("hordes add more enemies, wider ranks, and shorter gaps as waves advance", () => {
  const count = (wave) => waveEnemies(wave).length;
  const rate = (wave) => waveEnemies(wave).length / (waveEnemies(wave).at(-1).time - waveEnemies(wave)[0].time);
  assert.ok(count(1) >= 12 && count(1) <= 16);
  assert.ok(count(7) > count(5) && count(13) > count(7) && count(25) > count(13));
  assert.ok(rate(25) > rate(7) && rate(7) > rate(1));
  assert.ok(horde(30) > horde(12) && horde(12) > horde(3));
  const lanes = (wave) => new Set(waveEnemies(wave).map(({ time }) => time.toFixed(3))).size;
  assert.ok(lanes(25) < count(25), "late waves spawn side-by-side ranks");
});
