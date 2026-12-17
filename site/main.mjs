import { SECTOR_WAVES, WAVE_TIME } from "./course.mjs";
import { advance, createPreview, createRun, MODULES, salvage, selectModule, setAim, STEP } from "./engine.mjs";
import { compact, createView, gateMark, num, pointerLane, statNames } from "./view.mjs";

const byId = (id) => document.getElementById(id);
const canvas = byId("field");
const arena = byId("arena");
const overlay = byId("overlay");
const primary = byId("primary");
const pauseButton = byId("pause");
const soundButton = byId("sound");
const announcement = byId("announcement");
const progress = byId("progress");
const units = byId("units");
const power = byId("power");
const rate = byId("rate");
const range = byId("range");
const score = byId("score");
const elapsed = byId("elapsed");
const bestWave = byId("best-wave");
const waveLabel = byId("wave-label");
const stageLabel = byId("stage-label");
const panelLabel = byId("panel-label");
const panelTitle = byId("panel-title");
const panelCopy = byId("panel-copy");
const panelControl = byId("panel-control");
const primaryLabel = byId("primary-label");
const rewards = byId("rewards");

const RECORD_KEY = "gatewave-endless-record";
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
let audio = null;
let sound = false;
const held = new Set();
const movement = new Map([
  ["ArrowLeft", -1], ["ArrowRight", 1], ["KeyA", -1], ["KeyD", 1],
]);
const two = (value) => String(value).padStart(2, "0");

progress.max = SECTOR_TIME;
canvas.tabIndex = -1;

function text(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function loadRecord() {
  try {
    const saved = JSON.parse(localStorage.getItem(RECORD_KEY));
    if (Number.isSafeInteger(saved?.wave) && saved.wave > 0) return { wave: saved.wave };
  } catch (error) {
    console.warn("Could not read the Gatewave record.", error);
  }
  return { wave: 0 };
}

function saveRecord() {
  if (run.wave <= record.wave) return;
  record = { wave: run.wave };
  if (storageFailed) return;
  try {
    localStorage.setItem(RECORD_KEY, JSON.stringify(record));
  } catch (error) {
    storageFailed = true;
    console.warn("Could not save the Gatewave record.", error);
  }
}

function duration(time) {
  const seconds = Math.floor(time);
  return `${two(Math.floor(seconds / 60))}:${two(seconds % 60)}`;
}

function updateHud() {
  text(waveLabel, two(run.wave));
  progress.value = run.elapsed % SECTOR_TIME;
  text(units, run.player.units < 10000 ? two(run.player.units) : compact(run.player.units));
  if (units.dataset.value !== String(run.player.units)) {
    units.dataset.value = String(run.player.units);
    units.title = run.player.units.toLocaleString("ja-JP");
  }
  text(power, `×${num(run.player.power)}`);
  text(rate, `${num(run.player.rate)}/秒`);
  text(range, `×${num(run.player.range)}`);
  const points = salvage(run);
  text(score, points < 100000 ? String(points).padStart(5, "0") : compact(points));
  text(elapsed, duration(run.elapsed));
  text(bestWave, record.wave ? two(record.wave) : "–");
  text(stageLabel, run.enemies.some((enemy) => enemy.kind === "warden") ? "WARNING // WARDEN" :
    `GATEWAY // ${two(Math.ceil(run.wave / SECTOR_WAVES))}`);
}

function render() {
  view.draw(mode === "intro" ? preview : run, mode === "intro");
  updateHud();
}

function tone(freq, end, duration, volume, type = "sine") {
  if (!sound || audio?.state !== "running") return;
  const oscillator = audio.createOscillator();
  const gain = audio.createGain();
  const now = audio.currentTime;
  oscillator.type = type;
  oscillator.frequency.setValueAtTime(freq, now);
  oscillator.frequency.exponentialRampToValueAtTime(end, now + duration);
  gain.gain.setValueAtTime(volume, now);
  gain.gain.exponentialRampToValueAtTime(0.001, now + duration);
  oscillator.connect(gain).connect(audio.destination);
  oscillator.start(now);
  oscillator.stop(now + duration);
}

async function toggleSound() {
  if (sound) {
    sound = false;
  } else {
    try {
      const Audio = window.AudioContext || window.webkitAudioContext;
      if (!Audio) throw new Error("Web Audio is not available.");
      audio ??= new Audio();
      await audio.resume();
      sound = true;
      tone(420, 680, 0.16, 0.05);
    } catch (error) {
      console.warn("Could not enable game audio.", error);
      text(announcement, "このブラウザでは効果音を有効にできません。");
      soundButton.title = "効果音を有効にできません";
    }
  }
  soundButton.setAttribute("aria-pressed", String(sound));
}

function feedback(events) {
  view.events(events, run.elapsed);
  for (const event of events) {
    switch (event.kind) {
      case "gate":
        tone(event.change < 0 ? 240 : 440, event.change < 0 ? 110 : 910, 0.18, 0.065, "triangle");
        text(announcement, `${statNames[event.effect.stat]} ${gateMark(event.effect)}：${compact(run.player[event.effect.stat])}`);
        break;
      case "damage": tone(124, 54, 0.17, 0.07, "triangle"); break;
      case "burst":
        tone(144, 75, 0.09, 0.04, "triangle");
        if (event.chain >= 2) {
          const pitch = [392, 494, 587, 784, 988][Math.min(event.chain, 6) - 2];
          tone(pitch, pitch * 1.02, 0.16, 0.038);
        }
        break;
      case "shot": tone(540, 160, 0.06, 0.024); break;
      case "charge": tone(620, 780, 0.07, 0.025); break;
      case "weapon":
        tone(410, 1070, 0.23, 0.07, "triangle");
        text(announcement, "補給箱を回収。拡散砲を装備しました。");
        break;
      case "supply": text(announcement, "金色の補給箱を撃つと武器が強化されます。"); break;
      case "warden":
        tone(196, 98, 0.55, 0.08, "triangle");
        text(announcement, "大型監視機の中心を狙え。");
        break;
      case "warden-shift": text(announcement, "反対側に移動する監視機を追え。"); break;
      case "warden-down":
        tone(410, 1070, 0.26, 0.075, "triangle");
        text(announcement, "大型監視機を撃破しました。");
        break;
      case "wave":
        saveRecord();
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

function switchMode(next) {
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
    canvas.focus({ preventScroll: true });
    lastTime = 0;
    pendingTime = 0;
    frame = requestAnimationFrame(tick);
    return;
  }

  clearInput();
  cancelAnimationFrame(frame);
  panelControl.hidden = true;
  primary.hidden = mode === "choosing";
  rewards.hidden = mode !== "choosing";
  if (mode === "paused") {
    text(panelLabel, "STANDBY");
    text(panelTitle, "一時停止");
    text(panelCopy, "準備ができたら作戦を再開できます。");
    text(primaryLabel, "再開する");
  } else if (mode === "choosing") {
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
    tone(220, 68, 0.38, 0.085, "triangle");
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
    tone(420, 810, 0.2, 0.06, "triangle");
    switchMode("playing");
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
  render();
  if (run.phase === "playing") frame = requestAnimationFrame(tick);
  else switchMode(run.phase);
}

function pauseOrResume() {
  if (mode === "playing") switchMode("paused");
  else if (mode === "paused") switchMode("playing");
}

bindOverlayButton(primary, () => {
  if (mode !== "paused") {
    run = createRun();
    saveRecord();
    view.clear();
    text(announcement, "第1波。作戦開始。");
    tone(340, 620, 0.16, 0.055, "triangle");
  }
  switchMode("playing");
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
window.addEventListener("blur", () => {
  if (mode === "playing") switchMode("paused");
});
document.addEventListener("visibilitychange", () => {
  if (document.hidden && mode === "playing") switchMode("paused");
});

new ResizeObserver(() => {
  view.resize();
  render();
}).observe(canvas);
