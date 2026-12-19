export const WAVE_TIME = 12;
export const SECTOR_WAVES = 6;

const opening = [
  [[0.35, -0.46, "scout", 2], [3, 0.52, "scout", 2], [6.9, 0, "shell", 1], [9, -0.6, "scout", 2]],
  [[0.3, 0.46, "scout", 3], [3.3, -0.36, "shell", 2], [6.4, 0.48, "dart", 2], [9.4, -0.4, "scout", 3]],
  [[0.2, 0, "shell", 2], [3.1, 0.58, "dart", 3], [6.2, -0.5, "shell", 2], [9.4, 0, "scout", 4]],
  [[0.25, -0.45, "dart", 3], [2.4, 0.55, "shell", 2], [5.4, 0, "shell", 3], [8.9, -0.58, "dart", 3]],
  [[0.2, 0.55, "dart", 3], [2.6, -0.43, "shell", 3], [5.3, 0.48, "shell", 3], [8.7, 0, "dart", 4]],
  [[0.2, -0.52, "shell", 3], [2.4, 0.52, "dart", 3], [7, 0, "warden", 1], [8.7, -0.52, "dart", 2]],
];

const formations = [
  [[0.2, -0.52, "weaver", 3], [1.5, 0.52, "scout", 4], [4.4, -0.28, "shell", 2], [8.1, 0.49, "rush", 3]],
  [[0.3, 0.5, "rush", 3], [1.8, -0.46, "shell", 2], [4.3, -0.49, "rush", 3], [7.6, 0.15, "dart", 4]],
  [[0.25, -0.3, "scout", 4], [2.15, 0.42, "weaver", 3], [4.7, 0.18, "shell", 3], [8.3, -0.46, "dart", 4]],
  [[0.3, 0.48, "weaver", 3], [2.1, -0.57, "rush", 3], [5.2, 0.53, "dart", 4], [8.5, -0.48, "weaver", 3]],
  [[0.2, -0.54, "shell", 3], [0.8, 0.54, "shell", 3], [4.3, 0, "rush", 4], [8.5, 0, "scout", 5]],
];

const between = (value, min, max) => Math.min(max, Math.max(min, value));

export function horde(wave) {
  return wave <= SECTOR_WAVES ? 1.25 + 0.06 * (wave - 1) : Math.min(2.8, 1.7 + 0.045 * (wave - SECTOR_WAVES));
}

const heavy = new Set(["shell", "rush"]);
const swarmTimes = [1.7, 5.6, 10.3, 3.9];
const swarmLanes = [0.36, -0.36, 0, -0.6, 0.6];

function swarms(wave) {
  const groups = wave < 2 ? 1 : Math.min(swarmTimes.length, 1 + Math.floor((wave - 1) / 4));
  const kind = wave < 7 ? "scout" : wave < 13 ? "dart" : ["dart", "weaver", "scout"][wave % 3];
  const size = Math.min(7, 3 + Math.floor(wave / 9));
  return Array.from({ length: groups }, (_, i) => [swarmTimes[i], swarmLanes[(i + wave) % swarmLanes.length], kind, size]);
}

export function waveEnemies(wave) {
  const sector = Math.ceil(wave / SECTOR_WAVES);
  const boss = wave % SECTOR_WAVES === 0;
  const start = (wave - 1) * WAVE_TIME;
  const direction = sector % 2 === 0 ? -1 : 1;
  const pattern = wave <= SECTOR_WAVES ? opening[wave - 1] :
    formations[(wave + Math.floor(sector / 2)) % formations.length];
  const groups = boss && sector > 1 ? [
    ...pattern.slice(0, 3), [6.4, 0, "warden", 1], [8.9, 0.5, sector % 2 ? "weaver" : "rush", 3],
  ] : pattern;
  const gap = Math.max(0.2, 0.36 - (wave - 1) * 0.012);
  return [...groups, ...(boss ? [] : swarms(wave))].flatMap(([time, lane, kind, count]) => {
    const boost = heavy.has(kind) ? 1 + (horde(wave) - 1) * 0.5 : horde(wave);
    const size = kind === "warden" ? 1 : Math.max(1, Math.round(count * boost));
    const columns = size >= 8 && wave > 9 ? 4 : size >= 5 && wave > SECTOR_WAVES ? 3 : size >= 3 ? 2 : 1;
    return Array.from({ length: size }, (_, i) => {
      const column = i % columns;
      return {
        time: start + time + Math.floor(i / columns) * gap,
        lane: between(direction * (lane + (column - (columns - 1) / 2) * 0.17), -0.79, 0.79),
        kind,
        wave,
      };
    });
  }).sort((a, b) => a.time - b.time);
}

export function pressure(wave) {
  if (wave <= SECTOR_WAVES) return 1 + 0.17 * (wave - 1);
  const buildUp = 2.25 ** Math.min(6, wave - SECTOR_WAVES);
  return Math.min(1e13, 1.85 * buildUp * 1.53 ** Math.min(80, Math.max(0, wave - 12)));
}

const upgrade = (stat, op, value) => ({ stat, op, value });
const recruits = (value) => upgrade("units", "add", value);
const doubleTeam = upgrade("units", "multiply", 2);
const missiles = (value, op = "add") => upgrade("missile", op, value);
const lasers = (value, op = "add") => upgrade("laser", op, value);
const rate = (value) => upgrade("rate", "multiply", value);
const range = (value) => upgrade("range", "multiply", value);
const divideTeam = upgrade("units", "divide", 2);
const charge = (base, limit, increment = 2) => ({
  ...recruits(base), chargeLimit: limit, increment,
});

const openingGates = [
  [doubleTeam, recruits(2)],
  [missiles(2), recruits(4)],
  [charge(-4, 8), rate(1.5)],
  [doubleTeam, range(1.35)],
  [rate(1.5), recruits(-4)],
  [charge(-6, 10), lasers(1)],
  [divideTeam, rate(1.5)],
  [doubleTeam, missiles(2, "multiply")],
  [range(1.35), recruits(-6)],
  [lasers(2), charge(-4, 10)],
];

export function gateTime(index) {
  return 0.3 + index * 6.6;
}

export function gateOptions(index) {
  if (index < openingGates.length) return openingGates[index];
  const tier = Math.floor((index - 10) / 8);
  const band = Math.max(1, Math.round(1.32 ** Math.min(90, tier)));
  const team = recruits(26 * band);
  const grow = upgrade("units", "multiply", 1.65);
  // Every other cycle a weapon gate adds a flat amount, so a late start can still catch up.
  const missile = tier % 2 ? missiles(4 * band) : missiles(2, "multiply");
  const laser = tier % 2 ? lasers(2 * band) : lasers(2, "multiply");
  const variants = [
    [rate(1.35), doubleTeam],
    [charge(-8 * band, 64 * band, 9 * band), missile],
    [team, range(1.25)],
    [grow, rate(1.35)],
    [recruits(-14 * band), doubleTeam],
    [laser, grow],
    [range(1.25), charge(-12 * band, 74 * band, 11 * band)],
    [team, divideTeam],
  ];
  const options = variants[(index - 10) % variants.length];
  return tier % 2 ? [...options].reverse() : options;
}

const openingCrates = [[17.1, 0.61, 43], [37.3, -0.57, 86], [56.2, 0.64, 112]];

export function supplyCrate(index) {
  if (index < openingCrates.length) return openingCrates[index];
  const time = 76.2 + (index - 3) * 18.4;
  return [time, index % 2 ? -0.59 : 0.59, Math.round(105 * pressure(1 + Math.floor(time / WAVE_TIME)))];
}
