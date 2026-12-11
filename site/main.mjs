import { advance, createPreview, createRun, MAX_X, RUN_TIME, salvage, setAim, STEP, WAVE_COUNT } from "./engine.mjs";
import { createView, gateMark, num, statNames } from "./view.mjs";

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
const waveLabel = byId("wave-label");
const stageLabel = byId("stage-label");
const panelLabel = byId("panel-label");
const panelTitle = byId("panel-title");
const panelCopy = byId("panel-copy");
const panelControl = byId("panel-control");
const primaryLabel = byId("primary-label");

const view = createView(canvas);
const preview = createPreview();
let run = createRun();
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

progress.max = RUN_TIME;
canvas.tabIndex = -1;

function text(element, value) {
  if (element.textContent !== value) element.textContent = value;
}

function updateHud() {
  text(waveLabel, `${two(run.wave)} / ${two(WAVE_COUNT)}`);
  progress.value = run.elapsed;
  text(units, two(run.player.units));
  text(power, `×${num(run.player.power)}`);
  text(rate, `${num(run.player.rate)}/秒`);
  text(range, `×${num(run.player.range)}`);
  text(score, String(salvage(run)).padStart(5, "0"));
  text(stageLabel, run.enemies.some((enemy) => enemy.kind === "warden") ? "WARNING // WARDEN" : `GATEWAY // ${two(run.wave)}`);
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
        text(announcement, `${statNames[event.effect.stat]} ${gateMark(event.effect)}：${num(run.player[event.effect.stat])}`);
        break;
      case "damage": tone(124, 54, 0.17, 0.07, "triangle"); break;
      case "burst": tone(144, 75, 0.09, 0.04, "triangle"); break;
      case "shot": tone(540, 160, 0.06, 0.024); break;
      case "charge": tone(620, 780, 0.07, 0.025); break;
      case "weapon":
        tone(410, 1070, 0.23, 0.07, "triangle");
        text(announcement, "補給箱を回収。拡散砲を装備しました。");
        break;
      case "supply": text(announcement, "金色の補給箱を撃つと武器が強化されます。"); break;
      case "warden": text(announcement, "大型監視機の中心を狙え。"); break;
      case "warden-shift": text(announcement, "反対側に移動する監視機を追え。"); break;
      case "wave": text(announcement, `第${event.wave}波`); break;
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
  if (mode === "paused") {
    text(panelLabel, "STANDBY");
    text(panelTitle, "一時停止");
    text(panelCopy, "準備ができたら作戦を再開できます。");
    text(primaryLabel, "再開する");
  } else {
    const won = mode === "won";
    text(panelLabel, won ? "MISSION COMPLETE" : "SIGNAL LOST");
    text(panelTitle, won ? "作戦成功" : "作戦失敗");
    const outcome = won ? "全6波を突破し、大型監視機を撃破しました。" :
      run.reason === "warden" ? "大型監視機の突破を阻止できませんでした。" :
      run.reason === "gate" ? "ゲートをくぐり、隊員がいなくなりました。" : "敵との接触で隊員がいなくなりました。";
    text(panelCopy, `${outcome} スコア：${salvage(run)}`);
    text(primaryLabel, "もう一度出撃");
    tone(won ? 520 : 220, won ? 920 : 68, 0.38, 0.085, "triangle");
  }
  primary.focus({ preventScroll: true });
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

primary.addEventListener("click", () => {
  if (mode !== "paused") {
    run = createRun();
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
  drag = { id: event.pointerId, x: event.clientX, start: run.player.aim };
  canvas.setPointerCapture(event.pointerId);
});
canvas.addEventListener("pointermove", (event) => {
  if (drag?.id !== event.pointerId) return;
  setAim(run, drag.start + (event.clientX - drag.x) * (2 * MAX_X) / canvas.clientWidth);
});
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
window.addEventListener("blur", clearInput);
document.addEventListener("visibilitychange", () => {
  if (document.hidden && mode === "playing") switchMode("paused");
});

new ResizeObserver(() => {
  view.resize();
  render();
}).observe(canvas);
