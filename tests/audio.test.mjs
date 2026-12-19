import assert from "node:assert/strict";
import test from "node:test";
import { createAudio } from "../site/audio.mjs";
import { createRun } from "../site/engine.mjs";

function fixture(state = "running", options = {}) {
  const sources = [];
  const parameter = () => ({
    setValueAtTime(value) { this.value = value; },
    linearRampToValueAtTime(value) { this.target = value; }, exponentialRampToValueAtTime() {},
    cancelScheduledValues() {}, setTargetAtTime() {},
  });
  const node = () => ({ connect(to) { return to; }, disconnect() {} });
  const source = () => {
    const result = {
      ...node(), frequency: parameter(),
      connect(to) { this.gain = to.gain; return to; },
      start(at, offset) { this.started = at; this.offset = offset; },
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
    decodeAudioData: (data) => Promise.resolve({ duration: 21, data }),
  };
  const audio = createAudio(assert.fail, { open: () => { opens++; return context; }, load: null, ...options });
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

const settle = () => new Promise(setImmediate);
const TRACK = { url: "./bgm.m4a", start: 0.5, loopStart: 0.5, loopEnd: 20.5, level: 0.8 };
const songs = (sources) => sources.filter(({ loop }) => loop);

test("the soundtrack loops in place, resumes where it paused and rewinds for a new sortie", async () => {
  const { audio, context, sources } = fixture("running", { track: TRACK, load: async () => new ArrayBuffer(8) });
  const run = createRun();
  audio.start(true);
  await settle();
  for (let i = 0; i < 3; i++) audio.schedule(run);
  const [first, ...extra] = songs(sources);
  assert.equal(extra.length, 0);
  assert.deepEqual([first.loopStart, first.loopEnd, first.offset], [0.5, 20.5, 0.5]);

  context.currentTime += 25;
  audio.stop();
  assert.ok(first.ends <= context.currentTime + 0.03);
  audio.start();
  audio.schedule(run);
  const second = songs(sources)[1];
  assert.ok(second.started >= first.ends);
  assert.ok(Math.abs(second.offset - (0.5 + (25 - 0.02) % 20)) < 1e-9, `resumed at ${second.offset}`);

  audio.stop(true);
  audio.start(true);
  audio.schedule(run);
  audio.schedule(run);
  assert.deepEqual(songs(sources).map(({ offset }) => offset), [0.5, second.offset, 0.5]);
  assert.ok(songs(sources).slice(0, -1).every(({ ends }) => ends !== undefined));
});

test("rapid retries cannot overlap a fading song, even if a pending restart is cancelled", async () => {
  const { audio, context, sources } = fixture("running", { track: TRACK, load: async () => new ArrayBuffer(8) });
  const run = createRun();
  audio.start(true);
  await settle();
  audio.schedule(run);
  const [first] = songs(sources);
  context.currentTime += 2;
  audio.stop();
  for (const delay of [0, 0.005, 0.004]) {
    context.currentTime += delay;
    audio.stop(true);
    audio.start(true);
    audio.schedule(run);
    const retry = songs(sources).at(-1);
    assert.equal(retry.offset, TRACK.start);
    assert.ok(retry.started >= first.ends, `retry at ${retry.started}, previous song ends at ${first.ends}`);
  }
  assert.equal(songs(sources).filter(({ started, ends }) => ends === undefined || ends > started).length, 2);
});

test("Sunline builds at wave 3, intensifies for the warden and continues through rewards", async () => {
  const { audio, context, sources } = fixture("running", { load: async () => new ArrayBuffer(8) });
  const run = createRun();
  audio.start();
  await settle();
  const [song] = songs(sources);
  const playBar = () => {
    const start = sources.length;
    for (let i = 0; i < 60; i++) {
      audio.schedule(run);
      context.currentTime += 1 / 32;
    }
    return sources.slice(start);
  };
  run.wave = 2;
  assert.deepEqual(playBar(), []);
  run.wave = 3;
  const cruising = playBar();
  assert.ok(cruising.length > 0 && cruising.every(({ buffer }) => buffer));
  run.enemies.push({ kind: "warden" });
  const battle = playBar();
  assert.ok(battle.filter(({ buffer }) => buffer).length > cruising.length);
  assert.ok(battle.some(({ type }) => type === "sine"));

  run.player.units = 3;
  const danger = playBar();
  const alarm = danger.find(({ frequency }) => frequency.value === 310);
  const percussion = danger.filter(({ type }) => type !== "triangle");
  assert.ok(alarm && percussion.length > 0);
  const quietestBattleHit = Math.min(...battle.map(({ gain }) => gain.target));
  assert.ok(percussion.every(({ gain }) => gain.target < quietestBattleHit && gain.target < alarm.gain.target));
  run.player.units = 5;
  run.enemies = [];
  audio.stop(false, { keepSong: true });
  assert.ok(danger.every(({ ends }) => ends <= context.currentTime + 0.02));
  context.currentTime += 2.13;
  audio.stop(false, { keepSong: true });
  audio.start();
  const after = playBar();
  assert.equal(after.length, cruising.length);
  assert.ok(after.every(({ buffer }) => buffer));
  assert.deepEqual(songs(sources), [song]);
  assert.equal(song.ends, undefined);
});

test("Sunline percussion follows the source through stalls, loop wrap and mid-beat resume", async () => {
  const { audio, context, sources } = fixture("running", { load: async () => new ArrayBuffer(8) });
  const run = createRun();
  run.wave = 6;
  run.enemies.push({ kind: "warden" });
  audio.start();
  await settle();
  const [song] = songs(sources);
  const checkGrid = (source) => {
    const start = sources.length;
    const now = context.currentTime;
    for (let i = 0; i < 100; i++) {
      audio.schedule(run);
      audio.schedule(run);
      context.currentTime += 0.015;
    }
    const hits = sources.slice(start);
    assert.ok(hits.length >= 9);
    const seen = new Set();
    for (const { type, started } of hits) {
      const position = source.offset - source.loopStart + started - source.started;
      const tick = (position % 60) / (60 / 128 / 4);
      assert.ok(started >= now && Math.abs(tick - Math.round(tick)) < 1e-8);
      const key = `${type}:${Math.round(tick)}`;
      assert.ok(!seen.has(key), `duplicate hit ${key}`);
      seen.add(key);
    }
  };
  context.currentTime = song.started + 59.37;
  checkGrid(song);
  audio.stop();
  context.currentTime += 1.73;
  audio.start();
  checkGrid(songs(sources)[1]);
});

test("music waits silently for the soundtrack and a decode finishing during a pause stays quiet", async () => {
  let deliver;
  const { audio, sources } = fixture("running", { track: TRACK, load: () => new Promise((resolve) => { deliver = resolve; }) });
  const run = createRun();
  audio.start();
  await settle();
  audio.schedule(run);
  assert.equal(sources.length, 0);
  audio.stop();
  deliver(new ArrayBuffer(8));
  await settle();
  await settle();
  assert.equal(sources.length, 0);
  audio.start();
  audio.schedule(run);
  assert.equal(songs(sources).length, 1);
  assert.equal(sources.length, 1);
});

test("a soundtrack that cannot load leaves the built-in music playing", async () => {
  const warn = console.warn;
  console.warn = () => {};
  try {
    const { audio, sources } = fixture("running", { track: TRACK, load: async () => { throw new Error("offline"); } });
    audio.start();
    await settle();
    await settle();
    audio.schedule(createRun());
    assert.ok(sources.length > 0);
    assert.equal(songs(sources).length, 0);
  } finally {
    console.warn = warn;
  }
});