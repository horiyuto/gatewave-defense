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
  assert.equal(sources.length, 3);
  audio.stop();
  assert.ok(sources.every(({ ends }) => ends <= 1.02));
});

test("regular effects are throttled without masking a chain milestone", () => {
  const { audio, sources } = fixture();
  audio.start();
  for (let i = 0; i < 30; i++) {
    audio.cue("shot");
    audio.cue("burst", { chain: 4 });
    audio.cue("charge");
  }
  assert.equal(sources.length, 4);
  audio.cue("gate", { change: 5 });
  audio.cue("burst", { chain: 6, goal: true });
  assert.equal(sources.length, 11);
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
  assert.ok(caughtUp.length > 0 && caughtUp.length < 10);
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
