const SIXTEENTH = 60 / 144 / 4;
const LOOKAHEAD = 0.12;
const ROOTS = [42, 38, 45, 40];
const CHORDS = [[66, 69, 73, 76], [66, 69, 73, 74], [64, 69, 71, 73], [64, 68, 71, 76]];
const ARP = [0, 2, 1, 3, 2, 0, 3, 1];
const CHAIN_PITCHES = [66, 69, 71, 73, 76];
const hz = (note) => 440 * 2 ** ((note - 69) / 12);

function openContext() {
  const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Audio) throw new Error("Web Audio is not available.");
  return new Audio();
}

export function createAudio(onError, open = openContext) {
  let context, music, effects, noise, hats, waking;
  let generation = 0;
  let step = 0;
  let nextBeat = 0;
  const cooldowns = new Map();
  const voices = new Set();

  function connect(ctx) {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -18;
    limiter.knee.value = 12;
    limiter.ratio.value = 10;
    limiter.attack.value = 0.003;
    limiter.release.value = 0.17;
    const master = ctx.createGain();
    master.gain.value = 0.6;
    limiter.connect(master).connect(ctx.destination);

    music = ctx.createGain();
    music.gain.value = 0.57;
    music.connect(limiter);
    effects = ctx.createGain();
    effects.gain.value = 0.78;
    effects.connect(limiter);
    hats = ctx.createBiquadFilter();
    hats.type = "highpass";
    hats.frequency.value = 6200;
    hats.connect(music);
    noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.09), ctx.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    context = ctx;
  }

  function voice(bus, start, duration, volume, type, from, to = from) {
    const gain = context.createGain();
    const end = start + duration;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, end);
    let node;
    if (type === "noise") {
      node = context.createBufferSource();
      node.buffer = noise;
    } else {
      node = context.createOscillator();
      node.type = type;
      node.frequency.setValueAtTime(from, start);
      if (from !== to) node.frequency.exponentialRampToValueAtTime(to, end);
    }
    node.connect(gain).connect(bus);
    const entry = { node, gain, start, end, bus };
    voices.add(entry);
    node.onended = () => {
      node.disconnect();
      gain.disconnect();
      voices.delete(entry);
    };
    node.start(start);
    node.stop(end);
  }

  function stop(rewind = false) {
    generation++;
    nextBeat = 0;
    if (rewind) step = 0;
    cooldowns.clear();
    if (!context) return;
    const now = context.currentTime;
    for (const { node, gain, start, end } of voices) {
      if (end <= now) continue;
      if (now < start || context.state !== "running") {
        node.stop(now);
      } else {
        if (gain.gain.cancelAndHoldAtTime) gain.gain.cancelAndHoldAtTime(now);
        else gain.gain.cancelScheduledValues(now);
        gain.gain.setTargetAtTime(0, now, 0.004);
        node.stop(Math.min(end, now + 0.02));
      }
    }
    voices.clear();
  }

  function start(deploy = false) {
    const ticket = generation;
    const ready = () => {
      if (ticket !== generation) return;
      if (context.state !== "running") throw new Error(`Web Audio is ${context.state}.`);
      if (deploy) cue("deploy");
    };
    const failed = (error) => { if (ticket === generation) onError(error); };
    try {
      if (!context) connect(open());
      if (context.state === "running") ready();
      else {
        waking ??= context.resume().finally(() => { waking = null; });
        void waking.then(ready).catch(failed);
      }
    } catch (error) {
      failed(error);
    }
  }

  function cue(kind, { change = 0, chain = 0, goal = false, shift = false, lost = false } = {}) {
    if (context?.state !== "running") return;
    const now = context.currentTime;
    const key = goal ? "chain-goal" : kind;
    if (now < (cooldowns.get(key) ?? 0)) return;
    const busy = [...voices].filter(({ bus, end }) => bus === effects && end > now).length;
    const accent = ["gate", "weapon", "warden"].includes(kind);
    // Keep room for gate and milestone accents when a volley hits several targets.
    if (busy >= (goal || kind === "clear" || lost ? 16 : accent ? 11 : 7)) return;
    cooldowns.set(key, now + (kind === "shot" ? 0.1 : kind === "burst" ? 0.075 : 0.13));
    const tone = (from, to, duration, volume, type = "triangle", delay = 0) =>
      voice(effects, now + delay, duration, volume, type, from, to);
    const notes = (pitches, spacing, volume) => pitches.forEach((note, i) =>
      tone(hz(note), hz(note + 0.15), 0.19, volume, i === 0 ? "triangle" : "sine", i * spacing));
    switch (kind) {
      case "deploy": notes([54, 61, 66], 0.055, 0.081); break;
      case "shot": tone(520, 200, 0.062, 0.041, "sine"); break;
      case "gate":
        if (change > 0) notes([61, 66, 69], 0.052, 0.093);
        else if (change < 0) notes([57, 49], 0.07, 0.082);
        else tone(370, 310, 0.1, 0.045);
        break;
      case "charge": tone(740, 990, 0.095, 0.041, "sine"); break;
      case "burst":
        if (goal) notes([69, 73, 76, 78], 0.056, 0.095);
        else {
          tone(170, 68, 0.095, 0.071);
          if (chain >= 2) notes([CHAIN_PITCHES[Math.min(chain - 2, CHAIN_PITCHES.length - 1)]], 0, 0.065);
        }
        break;
      case "damage":
        tone(lost ? 219 : 132, lost ? 43 : 56, lost ? 0.43 : 0.18, 0.10);
        break;
      case "weapon": notes([57, 64, 69, 73], 0.043, 0.080); break;
      case "warden":
        tone(shift ? 288 : 182, shift ? 132 : 72, shift ? 0.22 : 0.48, 0.092, "sawtooth");
        break;
      case "clear": notes([54, 61, 66, 73, 78], 0.067, 0.092); break;
    }
  }

  function schedule({ wave, player, enemies }) {
    if (context?.state !== "running") return;
    const now = context.currentTime;
    // Rebase after stalls rather than replaying missed beats into one frame.
    if (nextBeat < now) nextBeat = now + 0.012;
    if (nextBeat > now + LOOKAHEAD) return;
    const warden = enemies.some(({ kind }) => kind === "warden");
    const danger = player.units <= 3;
    const pattern = warden ? [0, 2, 5, 6, 8, 10, 13, 14] : wave === 1 ? [0, 3, 6, 8, 11, 14] :
      wave % 2 === 0 ? [0, 2, 3, 6, 8, 10, 11, 14, 15] : [0, 3, 5, 7, 8, 11, 12, 14];
    while (nextBeat <= now + LOOKAHEAD) {
      const bar = Math.floor(step / 16) % ROOTS.length;
      const beat = step % 16;
      const root = warden ? ROOTS[bar < 2 ? 0 : bar] : ROOTS[bar];
      const note = (pitch, duration, volume, type = "triangle", delay = 0) =>
        voice(music, nextBeat + delay, duration, volume, type, hz(pitch));
      if (beat % (warden ? 4 : 8) === 0 || !warden && beat === 12) {
        voice(music, nextBeat, 0.2, warden ? 0.19 : 0.16, "sine", 132, 47);
      }
      if (beat % 2 === 0) {
        voice(hats, nextBeat, 0.052, beat % 4 === 2 ? 0.056 : 0.029, "noise");
      }
      if (beat % 4 !== 0 || warden) {
        const bassPitch = root + (beat === 7 || beat === 15 ? (warden ? 6 : 12) : 0);
        note(bassPitch, beat % 4 === 1 ? 0.16 : 0.082, 0.12);
      }
      const pulse = pattern.indexOf(beat);
      if (pulse !== -1) {
        const pitch = warden ? root + [24, 30, 27, 31][pulse % 4] : CHORDS[bar][ARP[pulse % ARP.length]];
        note(pitch, 0.22, warden ? 0.075 : 0.1, warden ? "triangle" : "sine");
        if (wave > 1 && (beat === 6 || beat === 14)) note(pitch + 12, 0.17, 0.038, "sine", 0.057);
      }
      if (danger && (beat === 0 || beat === 2)) {
        voice(music, nextBeat, 0.185, 0.087, "triangle", beat === 0 ? 310 : 255, 83);
      }
      nextBeat += SIXTEENTH;
      step++;
    }
  }

  return { start, stop, cue, schedule };
}
