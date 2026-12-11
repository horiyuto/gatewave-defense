import assert from "node:assert/strict";
import test from "node:test";
import { advance, createRun, MAX_UNITS, MAX_X, RUN_TIME, salvage, setAim, STEP } from "../site/engine.mjs";

function step(run, seconds, steer) {
  for (let i = 0; i < Math.ceil(seconds / STEP) && run.phase === "playing"; i++) {
    steer?.(run);
    advance(run, STEP);
  }
}

function isolatedRun() {
  const run = createRun();
  run.nextEnemy = run.nextGate = run.nextCrate = Infinity;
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
  run.player.units = 21;
  run.gates.push(gateAt(0, effect("units", "add", 2), effect("units", "multiply", 2)));
  advance(run, STEP);
  assert.equal(run.player.units, MAX_UNITS);
  run.gates.push(gateAt(0, effect("units", "add", 2), effect("units", "add", -3)));
  advance(run, STEP);
  assert.equal(run.player.units, 29);
  run.gates.push(gateAt(0, effect("units", "add", 2), effect("units", "divide", 2)));
  advance(run, STEP);
  assert.equal(run.player.units, 14);
  run.gates.push(gateAt(0, effect("units", "add", 2), effect("units", "add", -16)));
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

test("mission completes only after the last wave and remaining threats", () => {
  const run = isolatedRun();
  run.elapsed = RUN_TIME - STEP;
  run.enemies.push(enemyAt(0, 0.18, { hp: 1, maxHp: 1 }));
  step(run, 0.02);
  assert.equal(run.phase, "playing");
  assert.equal(run.wave, 6);
  step(run, 0.3);
  assert.equal(run.enemies.length, 0);
  assert.equal(run.kills, 1);
  assert.equal(run.phase, "won");
});

test("steering through the real course can beat all six waves", () => {
  const run = createRun();
  const rightSide = [false, false, true, false, false, true, false, true, false, false];
  step(run, 90, (state) => {
    const gate = state.gates.find(({ z }) => z > 0 && z < 0.2);
    const warden = state.enemies.find(({ kind }) => kind === "warden");
    const crate = state.crates.find(({ z }) => z > 0.15 && z < 0.66);
    const nearest = state.enemies.reduce((closest, enemy) => !closest || enemy.z < closest.z ? enemy : closest, null);
    setAim(state, warden ? warden.x : gate ? (rightSide[state.gatesCleared] ? 0.55 : -0.55) : (crate || nearest)?.x ?? 0.4);
  });
  assert.equal(run.phase, "won");
  assert.equal(run.wave, 6);
  assert.equal(run.gatesCleared, 10);
  assert.ok(run.player.weapon > 0);
  assert.ok(run.player.units > 0);
});
