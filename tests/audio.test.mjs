import assert from "node:assert/strict";
import test from "node:test";
import { createAudio } from "../site/audio.mjs";
import { createRun } from "../site/engine.mjs";

function fixture(state = "running") {
  const sources = [];
  const parameter = () => ({
    setValueAtTime(value) { this.value = value; },
    linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {},
    cancelScheduledValues() {}, setTargetAtTime() {},
  });
  const node = () => ({ connect(to) { return to; }, disconnect() {} });
  const source = () => {
    const result = {
      ...node(), frequency: parameter(),
      start(at) { this.started = at; },
      stop(at) { this.ends = at; },
    };
    sources.push(result);
    return result;
  };
  let wake;
  let opens = 0;
  let resumes = 0;
  const context = {
    state, currentTime: 1, sampleRate: 44100, destination: node(),
    resume() {
      resumes++;
      return new Promise((resolve) => {
        wake = () => { context.state = "running"; resolve(); };
      });
    },
    createGain: () => ({ ...node(), gain: parameter() }),
    createBiquadFilter: () => ({ ...node(), frequency: parameter() }),
    createDynamicsCompressor: () => ({
      ...node(), threshold: {}, knee: {}, ratio: {}, attack: {}, release: {},
    }),
    createBuffer: (_, size) => ({ getChannelData: () => new Float32Array(size) }),
    createOscillator: source, createBufferSource: source,
  };
  const audio = createAudio(assert.fail, () => { opens++; return context; });
  return { audio, context, sources, wake: () => wake(), counts: () => [opens, resumes] };
}

test("a stale unlock cannot replay a deployment after muting or restarting", async () => {
  const { audio, sources, wake, counts } = fixture("suspended");
  audio.start(true);
  audio.stop();
  audio.start(true);
  audio.stop();
  audio.start(true);
  assert.deepEqual(counts(), [1, 1]);
  assert.equal(sources.length, 0);
  wake();
  await new Promise(setImmediate);
  const single = fixture();
  single.audio.start(true);
  assert.ok(single.sources.length > 0);
  assert.equal(sources.length, single.sources.length);
  audio.stop();
  assert.ok(sources.every(({ ends }) => ends <= 1.02));
});

test("regular effects are throttled without masking a chain milestone", () => {
  const { audio, sources } = fixture();
  audio.start();
  const flood = () => {
    audio.cue("shot", { burst: 8, wings: 6 });
    audio.cue("hit");
    audio.cue("burst", { chain: 4 });
    audio.cue("charge");
    audio.cue("missile", { count: 8 });
    audio.cue("blast", { rounds: 40 });
    audio.cue("laser", { level: 12 });
  };
  flood();
  const once = sources.length;
  assert.ok(once > 0);
  for (let i = 0; i < 30; i++) flood();
  assert.equal(sources.length, once);
  audio.cue("gate", { change: 5 });
  const afterGate = sources.length;
  assert.ok(afterGate > once);
  audio.cue("burst", { chain: 6, goal: true });
  const afterGoal = sources.length;
  assert.ok(afterGoal > afterGate);
  audio.cue("evolve", { tier: 3, from: 2 });
  assert.ok(sources.length > afterGoal);
});

test("a swarm of different effects stays within the voice budget", () => {
  const { audio, context, sources } = fixture();
  audio.start();
  for (let i = 0; i < 200; i++) {
    context.currentTime += 0.002;
    for (const kind of ["shot", "hit", "burst", "charge", "gate", "damage", "weapon", "missile", "blast", "laser", "evolve"]) {
      audio.cue(kind, { change: 3 });
    }
  }
  const live = sources.filter(({ ends }) => ends > context.currentTime).length;
  assert.ok(live <= 32, `${live} live voices`);
});

test("music changes with the scene and never fills in beats lost to a stall", () => {
  const { audio, context, sources } = fixture();
  const run = createRun();
  audio.start();
  audio.schedule(run);
  const opening = sources.map(({ frequency }) => frequency.value);
  audio.schedule(run);
  assert.equal(sources.length, opening.length);

  context.currentTime += 12;
  audio.schedule(run);
  const caughtUp = sources.slice(opening.length);
  assert.ok(caughtUp.length > 0 && caughtUp.length < 16);
  assert.ok(caughtUp.every(({ started }) => started >= context.currentTime));
  audio.stop(true);
  assert.ok(caughtUp.every(({ ends }) => ends === context.currentTime));

  audio.start();
  run.player.units = 3;
  run.enemies.push({ kind: "warden" });
  audio.schedule(run);
  const alarm = sources.slice(opening.length + caughtUp.length).map(({ frequency }) => frequency.value);
  assert.ok(alarm.includes(310));
  assert.notDeepEqual(alarm.filter((pitch) => pitch !== 310), opening);
});
