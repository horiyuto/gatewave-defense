import { createAudio } from "./audio.mjs";
import { SECTOR_WAVES, WAVE_TIME } from "./course.mjs";
import { advance, CHAIN_GOAL, createPreview, createRun, MODULES, salvage, selectModule, setAim, STEP } from "./engine.mjs";
import { compact, createView, gateMark, modelName, num, pointerLane, statNames } from "./view.mjs";

const byId = (id) => document.getElementById(id);
const canvas = byId("field");
const arena = byId("arena");
const overlay = byId("overlay");
const primary = byId("primary");
const pauseButton = byId("pause");
const soundButton = byId("sound");
const soundLabel = byId("sound-label");
const soundHint = byId("sound-hint");
const announcement = byId("announcement");
const progress = byId("progress");
const units = byId("units");
const missile = byId("missile");
const laser = byId("laser");
const rate = byId("rate");
const range = byId("range");
const score = byId("score");
const elapsed = byId("elapsed");
const bestWave = byId("best-wave");
const bestChain = byId("best-chain");
const chainGoal = byId("chain-goal");
const waveLabel = byId("wave-label");
const stageLabel = byId("stage-label");
const panelLabel = byId("panel-label");
const panelTitle = byId("panel-title");
const panelCopy = byId("panel-copy");
const panelControl = byId("panel-control");
const primaryLabel = byId("primary-label");
const rewards = byId("rewards");

const RECORD_KEY = "gatewave-endless-record";
const MUTE_KEY = "gatewave-muted";
const SECTOR_TIME = SECTOR_WAVES * WAVE_TIME;
const view = createView(canvas);
const preview = createPreview();
let run = createRun();
let record = loadRecord();
let storageFailed = false;
let mode = "intro";
let frame = 0;
let lastTime = 0;
let pendingTime = 0;
let drag = null;
let muted = loadMuted();
let audioFailed = false;
const audio = createAudio((error) => {
  audioFailed = true;
  console.warn("Could not enable game audio.", error);
  text(announcement, "音声を再生できません。ゲームは無音で続けられます。");
  updateSoundButton();
});
const held = new Set();
const movement = new Map([
  ["ArrowLeft", -1], ["ArrowRight", 1], ["KeyA", -1], ["KeyD", 1],
]);
const two = (value) => String(value).padStart(2, "0");

progress.max = SECTOR_TIME;
canvas.tabIndex = -1;
updateSoundButton();

function text(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function loadRecord() {
  try {
    const saved = JSON.parse(localStorage.getItem(RECORD_KEY));
    const count = (value) => Number.isSafeInteger(value) && value > 0 ? value : 0;
    return { wave: count(saved?.wave), chain: count(saved?.chain) };
  } catch (error) {
    console.warn("Could not read the Gatewave record.", error);
    return { wave: 0, chain: 0 };
  }
}

function saveRecord() {
  if (run.wave <= record.wave && run.bestChain <= record.chain) return;
  record = { wave: Math.max(run.wave, record.wave), chain: Math.max(run.bestChain, record.chain) };
  if (storageFailed) return;
  try {
    localStorage.setItem(RECORD_KEY, JSON.stringify(record));
  } catch (error) {
    storageFailed = true;
    console.warn("Could not save the Gatewave record.", error);
  }
}

function loadMuted() {
  try {
    return localStorage.getItem(MUTE_KEY) === "true";
  } catch (error) {
    console.warn("Could not read the Gatewave audio setting.", error);
    return false;
  }
}

function duration(time) {
  const seconds = Math.floor(time);
  return `${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`;
}

function short(value) {
  return value >= 100 ? String(Math.round(value)) : value >= 10 ? String(Math.round(value * 10) / 10) : num(value);
}

function updateHud() {
  text(waveLabel, two(run.wave));
  progress.value = run.elapsed % SECTOR_TIME;
  text(units, run.player.units < 10000 ? two(run.player.units) : compact(run.player.units));
  if (units.dataset.value !== String(run.player.units)) {
    units.dataset.value = String(run.player.units);
    units.title = run.player.units.toLocaleString("ja-JP");
  }
  text(missile, run.player.missile < 10000 ? String(run.player.missile) : compact(run.player.missile));
  text(laser, run.player.laser < 10000 ? String(run.player.laser) : compact(run.player.laser));
  text(rate, `${short(run.player.rate)}/秒`);
  text(range, `×${num(run.player.range)}`);
  const points = salvage(run);
  text(score, points < 100000 ? String(points).padStart(5, "0") : compact(points));
  text(elapsed, duration(run.elapsed));
  text(bestWave, record.wave ? two(record.wave) : "–");
  text(bestChain, record.chain ? compact(record.chain) : "–");
  const achieved = run.bestChain >= CHAIN_GOAL;
  text(chainGoal, achieved ? `${CHAIN_GOAL} CHAIN 達成！` : `目標：${CHAIN_GOAL} CHAIN`);
  chainGoal.toggleAttribute("data-achieved", achieved);
  text(stageLabel, run.enemies.some((enemy) => enemy.kind === "warden") ? "WARNING // WARDEN" :
    `GATEWAY // ${two(Math.ceil(run.wave / SECTOR_WAVES))}`);
}

function render() {
  view.draw(mode === "intro" ? preview : run, mode === "intro");
  updateHud();
}

function updateSoundButton() {
  soundButton.setAttribute("aria-pressed", String(!muted));
  text(soundLabel, muted ? "音声 OFF" : audioFailed ? "音声不可" : "音声 ON");
  soundButton.title = muted ? "BGM・効果音をオンにする" :
    audioFailed ? "音声を再生できません。オフにしてから再試行できます。" : "BGM・効果音をオフにする";
  text(soundHint, muted ? "音声オフで出撃します。" :
    audioFailed ? "音声を再生できません。" : "出撃すると音が鳴ります（上部のボタンで切替）。");
}

function beginAudio(deploy) {
  if (muted || document.hidden) return;
  audioFailed = false;
  updateSoundButton();
  audio.start(deploy);
}

function playCue(kind, details) {
  if (!muted && !document.hidden) audio.cue(kind, details);
}

function toggleSound() {
  muted = !muted;
  try {
    localStorage.setItem(MUTE_KEY, String(muted));
  } catch (error) {
    console.warn("Could not save the Gatewave audio setting.", error);
  }
  audio.stop();
  if (!muted) {
    audioFailed = false;
    audio.preload();
  }
  updateSoundButton();
  if (mode === "playing" || mode === "choosing") beginAudio(false);
}

function feedback(events) {
  view.events(events, run.elapsed, run.player);
  for (const event of events) {
    switch (event.kind) {
      case "gate":
        playCue("gate", event);
        text(announcement, `${statNames[event.effect.stat]} ${gateMark(event.effect)}：${compact(run.player[event.effect.stat])}`);
        break;
      case "damage": playCue("damage"); break;
      case "burst":
        playCue("burst", { chain: event.chain, goal: event.chain === CHAIN_GOAL, big: event.enemy === "warden" });
        break;
      case "hit": playCue("hit", event); break;
      case "missile": playCue("missile", event); break;
      case "blast": playCue("blast", event); break;
      case "laser": playCue("laser", event); break;
      case "evolve":
        if (event.tier > event.from) {
          playCue("evolve", event);
          text(announcement, `機体が${modelName(event.tier)}に進化しました。`);
        }
        break;
      case "shot": playCue("shot", event); break;
      case "charge": playCue("charge"); break;
      case "weapon":
        playCue("weapon");
        text(announcement, "補給箱を回収。拡散砲を装備しました。");
        break;
      case "supply": text(announcement, "金色の補給箱を撃つと武器が強化されます。"); break;
      case "warden":
        playCue("warden");
        text(announcement, "大型監視機の中心を狙え。");
        break;
      case "warden-shift":
        playCue("warden", { shift: true });
        text(announcement, "反対側に移動する監視機を追え。");
        break;
      case "warden-down":
        if (run.phase === "playing") playCue("clear");
        text(announcement, "大型監視機を撃破しました。");
        break;
      case "wave":
        text(announcement, `第${event.wave}波`);
        break;
    }
  }
}

function clearInput() {
  held.clear();
  if (drag && canvas.hasPointerCapture(drag.id)) canvas.releasePointerCapture(drag.id);
  drag = null;
}

function switchMode(next, { retry = false, deploy = false } = {}) {
  // Clear combat sounds at the reward screen without interrupting the recording.
  const keepSong = next === "choosing" || (mode === "choosing" && next === "playing");
  audio.stop(retry, { keepSong });
  mode = next;
  arena.dataset.mode = mode;
  overlay.hidden = mode === "playing";
  canvas.tabIndex = mode === "playing" ? 0 : -1;
  pauseButton.disabled = mode !== "playing" && mode !== "paused";
  pauseButton.toggleAttribute("data-paused", mode === "paused");
  const pauseLabel = mode === "paused" ? "再開" : "一時停止";
  pauseButton.setAttribute("aria-label", pauseLabel);
  pauseButton.title = `${pauseLabel} (Esc)`;

  if (mode === "playing") {
    beginAudio(deploy);
    canvas.focus({ preventScroll: true });
    lastTime = 0;
    pendingTime = 0;
    frame = requestAnimationFrame(tick);
    return;
  }

  clearInput();
  cancelAnimationFrame(frame);
  panelControl.hidden = true;
  soundHint.hidden = true;
  primary.hidden = mode === "choosing";
  rewards.hidden = mode !== "choosing";
  if (mode === "paused") {
    text(panelLabel, "STANDBY");
    text(panelTitle, "一時停止");
    text(panelCopy, "準備ができたら作戦を再開できます。");
    text(primaryLabel, "再開する");
  } else if (mode === "choosing") {
    playCue("clear");
    text(panelLabel, `WARDEN DOWN / ${two(run.bosses)}`);
    text(panelTitle, "次の兵装を選択");
    text(panelCopy, "部隊はそのまま。ひとつ装備して作戦を続けます。");
    rewards.replaceChildren(...run.rewards.map(moduleButton));
    rewards.firstElementChild.focus({ preventScroll: true });
    return;
  } else {
    saveRecord();
    text(panelLabel, "SIGNAL LOST");
    text(panelTitle, "作戦失敗");
    const outcome = run.reason === "warden" ? "大型監視機の突破を阻止できませんでした。" :
      run.reason === "gate" ? "ゲートをくぐり、隊員がいなくなりました。" : "敵との接触で隊員がいなくなりました。";
    text(panelCopy, `${outcome} 第${run.wave}波・${duration(run.elapsed)} ／ スコア ${salvage(run).toLocaleString("ja-JP")} ／ 最大${run.bestChain}連続撃破`);
    text(primaryLabel, "もう一度出撃");
    playCue("damage", { lost: true });
    render();
  }
  primary.focus({ preventScroll: true });
}

function moduleButton(id) {
  const button = document.createElement("button");
  button.type = "button";
  button.className = "reward";
  const title = document.createElement("strong");
  const copy = document.createElement("span");
  text(title, `${MODULES[id].name} Lv.${run.player.modules[id] + 1}`);
  text(copy, MODULES[id].copy);
  button.append(title, copy);
  bindOverlayButton(button, () => {
    if (!selectModule(run, id)) return;
    text(announcement, `${MODULES[id].name}を装備し、作戦を再開しました。`);
    switchMode("playing", { deploy: true });
  });
  return button;
}

function bindOverlayButton(button, action) {
  let pressedIn;
  button.addEventListener("pointerdown", () => { pressedIn = mode; });
  button.addEventListener("pointercancel", () => { pressedIn = undefined; });
  button.addEventListener("click", (event) => {
    // A drag that began before the overlay opened must not choose a button on release.
    const intentional = event.detail === 0 || pressedIn === mode;
    pressedIn = undefined;
    if (intentional) action();
  });
}

function tick(now) {
  if (lastTime) pendingTime += Math.min(0.065, (now - lastTime) / 1000);
  lastTime = now;
  const axis = Math.sign([...held].reduce((sum, code) => sum + movement.get(code), 0));
  while (pendingTime >= STEP && run.phase === "playing") {
    advance(run, STEP, drag ? 0 : axis);
    feedback(run.events);
    pendingTime -= STEP;
  }
  saveRecord();
  render();
  if (run.phase === "playing") {
    if (!muted && !document.hidden) audio.schedule(run);
    frame = requestAnimationFrame(tick);
  } else switchMode(run.phase);
}

function pauseOrResume() {
  if (mode === "playing") switchMode("paused");
  else if (mode === "paused") switchMode("playing");
}

bindOverlayButton(primary, () => {
  const retry = mode !== "paused";
  if (retry) {
    run = createRun();
    saveRecord();
    view.clear();
    text(announcement, "第1波。作戦開始。");
  }
  switchMode("playing", { retry, deploy: retry });
  render();
});
pauseButton.addEventListener("click", pauseOrResume);
soundButton.addEventListener("click", toggleSound);

canvas.addEventListener("pointerdown", (event) => {
  if (mode !== "playing" || drag || event.button !== 0) return;
  drag = { id: event.pointerId };
  canvas.setPointerCapture(event.pointerId);
  steerTo(event);
});
canvas.addEventListener("pointermove", (event) => {
  if (drag?.id === event.pointerId) steerTo(event);
});

function steerTo(event) {
  const bounds = canvas.getBoundingClientRect();
  setAim(run, pointerLane(event.clientX, bounds.left, bounds.width));
}
for (const name of ["pointerup", "pointercancel", "lostpointercapture"]) {
  canvas.addEventListener(name, (event) => {
    if (drag?.id === event.pointerId) drag = null;
  });
}

document.addEventListener("keydown", (event) => {
  if (event.code === "Escape" && (mode === "playing" || mode === "paused")) {
    event.preventDefault();
    if (!event.repeat) pauseOrResume();
  } else if (mode === "playing" && movement.has(event.code) && !event.altKey && !event.ctrlKey && !event.metaKey) {
    event.preventDefault();
    held.add(event.code);
  }
});
document.addEventListener("keyup", (event) => held.delete(event.code));
function idle() {
  if (mode === "playing") switchMode("paused");
  else audio.stop();
}
window.addEventListener("blur", idle);
document.addEventListener("visibilitychange", () => {
  if (document.hidden) idle();
});

// Fetch the soundtrack in the background so it is ready by the first deployment.
if (!muted) addEventListener("load", () => setTimeout(audio.preload, 400), { once: true });

new ResizeObserver(() => {
  view.resize();
  render();
}).observe(canvas);
