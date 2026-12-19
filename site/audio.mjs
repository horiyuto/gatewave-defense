const SIXTEENTH = 60 / 150 / 4;
const LOOKAHEAD = 0.12;
const MIN_LEAD = 0.012;
const ROOTS = [42, 38, 45, 40];
const CHORDS = [[66, 69, 73, 78], [66, 69, 74, 78], [64, 69, 73, 76], [64, 68, 71, 76]];
const ARP = [0, 2, 1, 3, 2, 0, 3, 1];
const CHAIN_PITCHES = [66, 69, 71, 73, 76, 78, 81];
// Original eight-bar hook over F#m / D / A / E: [step in bar, pitch, length in sixteenths].
const HOOK = [
  [[0, 73, 2], [2, 76, 2], [4, 78, 3], [8, 76, 2], [10, 73, 2], [12, 71, 2], [14, 73, 2]],
  [[0, 74, 3], [4, 73, 2], [6, 71, 2], [8, 69, 4], [12, 66, 2], [14, 69, 2]],
  [[0, 73, 2], [2, 76, 2], [4, 81, 3], [8, 80, 2], [10, 78, 2], [12, 76, 2], [14, 73, 2]],
  [[0, 76, 4], [4, 71, 2], [6, 73, 2], [8, 68, 6], [14, 71, 2]],
  [[0, 78, 2], [2, 76, 2], [4, 73, 2], [6, 76, 2], [8, 78, 4], [12, 81, 4]],
  [[0, 78, 2], [2, 74, 2], [4, 69, 4], [8, 71, 2], [10, 74, 2], [12, 76, 4]],
  [[0, 73, 2], [2, 76, 2], [4, 73, 2], [6, 69, 2], [8, 76, 4], [12, 73, 4]],
  [[0, 71, 3], [4, 68, 3], [8, 71, 2], [10, 73, 2], [12, 76, 2], [14, 80, 2]],
].map((bar) => new Map(bar.map(([at, pitch, length]) => [at, [pitch, length]])));
const hz = (note) => 440 * 2 ** ((note - 69) / 12);

// Recorded soundtrack, looped sample-accurately between loopStart and loopEnd (seconds into the
// file). Without a file the built-in synthesized music plays, exactly as when loading fails.
// "Sunline" (128 BPM, 32 bars) with 0.5 s of its own tail/head padded around the loop.
export const TRACK = { url: "./sunline.m4a", start: 0.5, loopStart: 0.5, loopEnd: 60.5, level: 0.22 };
const SUNLINE_STEP = 60 / 128 / 4;
const FADE = 0.03;
// Key moments dip the soundtrack briefly so their cues cut through a full mix.
const DUCKED = new Set(["gate", "weapon", "evolve", "clear", "warden", "chain-goal", "big"]);
const DUCK = 0.6;

function openContext() {
  const Audio = globalThis.AudioContext || globalThis.webkitAudioContext;
  if (!Audio) throw new Error("Web Audio is not available.");
  return new Audio();
}

async function fetchTrack(url) {
  const response = await fetch(new URL(url, import.meta.url));
  if (!response.ok) throw new Error(`Soundtrack request failed with ${response.status}.`);
  return response.arrayBuffer();
}

export function createAudio(onError, { open = openContext, load = fetchTrack, track = TRACK } = {}) {
  let context, music, effects, noise, hats, snare, bass, lead, crisp, boom, air, duck, waking;
  let generation = 0;
  let step = 0;
  let nextBeat = 0;
  const cooldowns = new Map();
  const voices = new Set();
  // "idle" until fetched, "ready" once decoded, "failed" means the synthesized music takes over.
  let trackState = track.url && load ? "idle" : "failed";
  let bytes, decoding, recording, song, resumeAt = null;
  let fadeEndsAt = 0;

  function filter(ctx, type, frequency, to, q = 0.7) {
    const node = ctx.createBiquadFilter();
    node.type = type;
    node.frequency.value = frequency;
    if (node.Q) node.Q.value = q;
    node.connect(to);
    return node;
  }

  function connect(ctx) {
    const limiter = ctx.createDynamicsCompressor();
    limiter.threshold.value = -16;
    limiter.knee.value = 10;
    limiter.ratio.value = 12;
    limiter.attack.value = 0.002;
    limiter.release.value = 0.16;
    const master = ctx.createGain();
    master.gain.value = 0.62;
    limiter.connect(master).connect(ctx.destination);

    music = ctx.createGain();
    music.gain.value = 0.56;
    music.connect(limiter);
    effects = ctx.createGain();
    effects.gain.value = 0.8;
    effects.connect(limiter);
    duck = ctx.createGain();
    duck.gain.value = 1;
    duck.connect(music);
    hats = filter(ctx, "highpass", 6800, duck);
    snare = filter(ctx, "bandpass", 1900, music, 0.8);
    bass = filter(ctx, "lowpass", 760, music, 5);
    lead = filter(ctx, "lowpass", 3200, music, 1.2);
    if (ctx.createDelay) {
      const echo = ctx.createDelay(1);
      echo.delayTime.value = SIXTEENTH * 3;
      const feedback = ctx.createGain();
      feedback.gain.value = 0.27;
      const send = ctx.createGain();
      send.gain.value = 0.32;
      lead.connect(send).connect(echo).connect(feedback).connect(echo);
      echo.connect(music);
    }
    crisp = filter(ctx, "highpass", 2600, effects);
    boom = filter(ctx, "lowpass", 1500, effects, 1.4);
    air = filter(ctx, "bandpass", 2300, effects, 0.9);
    noise = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * 0.6), ctx.sampleRate);
    const samples = noise.getChannelData(0);
    for (let i = 0; i < samples.length; i++) samples[i] = Math.random() * 2 - 1;
    context = ctx;
  }

  function voice(bus, start, duration, volume, type, from, to = from) {
    const gain = context.createGain();
    const end = start + duration;
    gain.gain.value = 0;
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(volume, start + 0.004);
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

  function preload() {
    if (bytes || trackState === "failed") return;
    trackState = "loading";
    bytes = Promise.resolve().then(() => load(track.url));
    bytes.catch(() => {});
  }

  function decode() {
    if (decoding) return decoding;
    preload();
    decoding = bytes.then((data) => new Promise((resolve, reject) => {
      const pending = context.decodeAudioData(data, resolve, reject);
      pending?.then?.(resolve, reject);
    })).then((buffer) => {
      recording = buffer;
      trackState = "ready";
    }, (error) => {
      trackState = "failed";
      console.warn("Could not load the Gatewave soundtrack; playing the built-in music.", error);
    });
    return decoding;
  }

  // Where the soundtrack is now, folded back into the loop.
  function songPosition(now) {
    const position = song.offset + Math.max(0, now - song.at);
    if (position < track.loopEnd) return position;
    return track.loopStart + (position - track.loopStart) % (track.loopEnd - track.loopStart);
  }

  function playSong(now) {
    const source = context.createBufferSource();
    source.buffer = recording;
    source.loop = true;
    source.loopStart = track.loopStart;
    source.loopEnd = track.loopEnd;
    const gain = context.createGain();
    const at = Math.max(now + 0.02, fadeEndsAt);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(track.level, at + FADE);
    source.connect(gain).connect(duck);
    const offset = resumeAt ?? track.start;
    source.start(at, offset);
    song = { source, gain, at, offset, pulse: 0 };
  }

  function scheduleRhythm(now, wave, warden, danger) {
    if (wave < 3 && !warden) return;
    // Sunline loops after exactly 512 sixteenths. Anchor to the source, not game time
    // or the fallback band's 150 BPM clock, even after resuming mid-bar or missing frames.
    const origin = song.at - (song.offset - track.loopStart);
    const first = Math.ceil((Math.max(now + MIN_LEAD, song.at) - origin) / SUNLINE_STEP);
    song.pulse = Math.max(song.pulse, first);
    const level = danger ? 0.3 : 1;
    while (origin + song.pulse * SUNLINE_STEP <= now + LOOKAHEAD) {
      const at = origin + song.pulse * SUNLINE_STEP;
      const beat = song.pulse++ % 8;
      if (beat === 1 || beat === 7) voice(hats, at, 0.06, 0.052 * level, "noise");
      if (!warden) continue;
      if (beat === 3 || beat === 5) voice(hats, at, 0.04, 0.035 * level, "noise");
      if (beat === 0 || beat === 3 || beat === 6) {
        voice(duck, at, 0.14, (beat === 0 ? 0.072 : 0.054) * level, "sine", 210, 98);
      }
    }
  }

  function stopSong(now, rewind) {
    if (song) {
      const { source, gain } = song;
      resumeAt = songPosition(now);
      if (context.state === "running" && now >= song.at) {
        // Cancelling a pending restart must not forget an earlier source still fading out.
        fadeEndsAt = now + FADE;
        gain.gain.cancelScheduledValues(now);
        gain.gain.setValueAtTime(gain.gain.value, now);
        gain.gain.linearRampToValueAtTime(0, fadeEndsAt);
        source.stop(fadeEndsAt);
      } else source.stop(now);
      source.onended = () => {
        source.disconnect();
        gain.disconnect();
      };
      song = null;
    }
    if (rewind) resumeAt = null;
    duck.gain.cancelScheduledValues(now);
    duck.gain.setValueAtTime(1, now);
  }

  function stop(rewind = false, { keepSong = false } = {}) {
    generation++;
    nextBeat = 0;
    if (rewind) step = 0;
    cooldowns.clear();
    if (!context) {
      if (rewind) resumeAt = null;
      return;
    }
    const now = context.currentTime;
    if (!keepSong) stopSong(now, rewind);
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
    const startRecording = () => {
      if (ticket === generation && trackState === "ready" && !song) playSong(context.currentTime);
    };
    const ready = () => {
      if (ticket !== generation) return;
      if (context.state !== "running") throw new Error(`Web Audio is ${context.state}.`);
      if (trackState === "ready") startRecording();
      else if (trackState !== "failed") void decode().then(startRecording).catch(failed);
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

  const effectBuses = () => [effects, crisp, boom, air];
  const pause = { shot: 0.085, hit: 0.05, burst: 0.06, charge: 0.1, missile: 0.12, blast: 0.07, laser: 0.2, evolve: 0.3 };

  function cue(kind, { change = 0, chain = 0, goal = false, shift = false, lost = false, big = false, burst = 1, wings = 0 } = {}) {
    if (context?.state !== "running") return;
    const now = context.currentTime;
    const key = goal ? "chain-goal" : big ? "big" : kind;
    if (now < (cooldowns.get(key) ?? 0)) return;
    const buses = effectBuses();
    let busy = 0;
    for (const { bus, end } of voices) if (end > now && buses.includes(bus)) busy++;
    const accent = ["gate", "weapon", "warden", "damage"].includes(kind);
    // Rapid fire and swarms share a small voice budget so gates and milestones stay audible.
    if (busy >= (goal || big || kind === "clear" || kind === "evolve" || lost ? 26 : accent ? 18 : 12)) return;
    cooldowns.set(key, now + (pause[kind] ?? 0.13));
    if (song && DUCKED.has(key)) {
      duck.gain.cancelScheduledValues(now);
      duck.gain.setTargetAtTime(DUCK, now, 0.015);
      duck.gain.setTargetAtTime(1, now + 0.2, 0.14);
    }
    const tone = (from, to, duration, volume, type = "triangle", delay = 0, bus = effects) =>
      voice(bus, now + delay, duration, volume, type, from, to);
    const hiss = (bus, duration, volume, delay = 0) => voice(bus, now + delay, duration, volume, "noise");
    const notes = (pitches, spacing, volume, type = "triangle") => pitches.forEach((note, i) =>
      tone(hz(note), hz(note + 0.15), 0.2, volume, i === 0 ? type : "sine", i * spacing));
    switch (kind) {
      case "deploy":
        notes([54, 61, 66, 73], 0.05, 0.085, "square");
        hiss(air, 0.35, 0.07);
        break;
      case "shot":
        tone(1250, 330, 0.05, 0.02 + Math.min(0.012, burst * 0.002), "square");
        tone(640, 150, 0.07, 0.03);
        if (wings >= 2 || burst > 2) hiss(crisp, 0.03, 0.022);
        break;
      case "hit":
        tone(2100, 1250, 0.035, 0.026);
        hiss(crisp, 0.025, 0.03);
        break;
      case "gate":
        hiss(air, 0.34, 0.085);
        if (change > 0) notes([61, 66, 69, 73], 0.045, 0.085, "square");
        else if (change < 0) {
          notes([57, 52, 49], 0.07, 0.08);
          tone(140, 50, 0.25, 0.12, "sine");
        } else tone(370, 310, 0.1, 0.05);
        break;
      case "missile":
        tone(320, 1300, 0.2, 0.03, "sawtooth", 0, air);
        hiss(air, 0.26, 0.05);
        break;
      case "blast":
        tone(170, 38, 0.32, 0.12, "sine");
        hiss(boom, 0.3, 0.09);
        break;
      case "laser":
        tone(1900, 640, 0.42, 0.045, "sawtooth", 0, crisp);
        tone(240, 190, 0.45, 0.06, "square", 0, boom);
        break;
      case "evolve":
        notes([54, 61, 66, 73, 78, 85], 0.055, 0.09, "square");
        tone(110, 880, 0.6, 0.045, "sawtooth", 0, air);
        hiss(air, 0.6, 0.07);
        break;
      case "charge":
        tone(740, 1180, 0.09, 0.04, "sine");
        tone(1480, 2360, 0.06, 0.018, "sine", 0.03);
        break;
      case "burst":
        if (goal) {
          notes([69, 73, 76, 81], 0.05, 0.095, "square");
          hiss(air, 0.3, 0.07);
          break;
        }
        tone(big ? 120 : 190, big ? 30 : 42, big ? 0.9 : 0.22, big ? 0.2 : 0.13, "sine");
        hiss(boom, big ? 0.6 : 0.24, big ? 0.17 : 0.1);
        tone(880, 110, big ? 0.3 : 0.12, 0.03, "square");
        if (big) notes([54, 61, 66, 73, 78], 0.07, 0.09, "square");
        else if (chain >= 2) notes([CHAIN_PITCHES[Math.min(chain - 2, CHAIN_PITCHES.length - 1)] + 12], 0, 0.05, "sine");
        break;
      case "damage":
        hiss(boom, lost ? 0.6 : 0.2, 0.13);
        tone(lost ? 219 : 132, lost ? 43 : 56, lost ? 0.45 : 0.2, 0.11);
        break;
      case "weapon":
        notes([57, 64, 69, 73, 76], 0.042, 0.085, "square");
        hiss(air, 0.4, 0.07);
        break;
      case "warden":
        tone(shift ? 288 : 182, shift ? 132 : 72, shift ? 0.22 : 0.5, 0.095, "sawtooth");
        hiss(boom, shift ? 0.2 : 0.45, 0.07);
        break;
      case "clear":
        notes([54, 61, 66, 73, 78], 0.067, 0.095, "square");
        hiss(air, 0.5, 0.06);
        break;
    }
  }

  function schedule({ wave, player, enemies }) {
    if (context?.state !== "running") return;
    const now = context.currentTime;
    const warden = enemies.some(({ kind }) => kind === "warden");
    const danger = player.units <= 3;
    if (song) scheduleRhythm(now, wave, warden, danger);
    // Rebase after stalls rather than replaying missed beats into one frame.
    if (nextBeat < now) nextBeat = now + MIN_LEAD;
    if (nextBeat > now + LOOKAHEAD) return;
    // Only the alarm keeps using this clock when the recording replaces the band.
    const band = trackState === "failed";
    while (nextBeat <= now + LOOKAHEAD) {
      const bar = Math.floor(step / 16) % ROOTS.length;
      const phrase = Math.floor(step / 16) % HOOK.length;
      const section = Math.floor(step / 128) % 4;
      const beat = step % 16;
      const root = warden ? ROOTS[bar < 2 ? 0 : bar] : ROOTS[bar];
      const at = nextBeat;
      const note = (bus, pitch, duration, volume, type = "triangle", delay = 0) =>
        voice(bus, at + delay, duration, volume, type, hz(pitch));
      if (!band) {
        if (danger && (beat === 0 || beat === 2)) {
          voice(music, at, 0.185, 0.087, "triangle", beat === 0 ? 310 : 255, 83);
        }
        nextBeat += SIXTEENTH;
        step++;
        continue;
      }
      if (beat % 4 === 0 || warden && beat === 14) {
        voice(music, at, 0.17, warden ? 0.24 : 0.22, "sine", 150, 44);
      }
      if (beat === 4 || beat === 12) voice(snare, at, 0.14, warden ? 0.12 : 0.1, "noise");
      if (beat % 4 === 2) voice(hats, at, 0.09, 0.07, "noise");
      else if (beat % 2 === 1 && (wave > 2 || warden || section === 3)) voice(hats, at, 0.03, 0.022, "noise");
      if (warden) {
        if (beat % 2 === 1 || beat % 4 === 2) note(bass, root + (beat === 7 || beat === 15 ? 6 : 12), 0.09, 0.13, "sawtooth");
      } else if (beat % 4 === 2) note(bass, root + 12, 0.12, 0.14, "sawtooth");
      else if (beat % 4 === 3) note(bass, root + 24, 0.07, 0.07, "sawtooth");
      if (warden) {
        if ([0, 3, 6, 8, 11, 14].includes(beat)) note(lead, root + [24, 30, 27, 31][beat % 4], 0.2, 0.06, "square");
      } else if (section === 0) {
        if (beat % 2 === 0) note(lead, CHORDS[bar][ARP[(beat / 2) % ARP.length]], 0.16, 0.05, "square");
      } else {
        const melody = HOOK[section === 2 ? 4 + bar : phrase % 4].get(beat);
        if (melody) {
          note(lead, melody[0], melody[1] * SIXTEENTH * 0.92, 0.075, "sawtooth");
          if (section === 3) note(lead, melody[0] - 12, melody[1] * SIXTEENTH * 0.92, 0.04, "square");
        } else if (beat === 6 || beat === 14) note(lead, CHORDS[bar][3] + 12, 0.08, 0.025, "sine");
      }
      if (danger && (beat === 0 || beat === 2)) {
        voice(music, at, 0.185, 0.087, "triangle", beat === 0 ? 310 : 255, 83);
      }
      nextBeat += SIXTEENTH;
      step++;
    }
  }

  return { start, stop, cue, schedule, preload };
}
