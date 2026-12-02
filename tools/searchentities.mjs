#!/usr/bin/env node
/**
 * Hledá výchozí polohy pro běhy `tools/traceentities.py` (M5): kam druh
 * nepřítele postavit, aby ho stojící loď sestřelila střelou (MULTI 3) a aby zásah patřil laseru
 * (LASER 3 – paprsek je rychlejší než střela, ale střela se zkouší dřív),
 * a aby sám a daleko od lodi prošel co nejvíc příkazů své dráhy.
 *
 *   ./tools/searchentities.mjs [shot] [laser] [far] [druh…]   # vypíše tabulky PLACE, LASER_PLACE, FAR_PLACE (≈ 6 min)
 *
 * Hledá se ve **workeru** (`app/gameWorker.js`), který je s originálem
 * změřený – je rychlý. Výsledek je jen návrh startu: co se doopravdy
 * stane, říká až běh originálu (`traceentities.py`) a `matchentities.mjs`.
 * Klávesy běhu originálu jdou po snímcích, tady po průchodech, takže se
 * bere poloha, která vyjde i s FIRE posunutým o průchod.
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const { ROOT, newWorker } = await import(path.join(HERE, 'workerlib.mjs'));
const { levels, global } = await import(path.join(HERE, 'ruleslib.mjs'));

const SCRIPT = levels.script;
const rom = new Uint8Array(0x3000);
const data = Buffer.from(levels.bytes, 'base64');
const wordAt = (address) => data[address-levels.base] | (data[address-levels.base+1] << 8);
const recordOf = (kind) => wordAt(levels.types+2*(kind-1));
const KINDS = Array.from({length: levels.typeCount}, (_, i) => i+1);
const destructible = KINDS.filter((k) => wordAt(recordOf(k)+3) !== 0xFFFF).concat([16, 17, 18]).sort((a, b) => a-b);

/** Skript úrovní jako v `traceentities.py`: čekej 20, nepřítel, čekej dokola. */
function levelsWith(kind, line, column) {
  const bytes = Buffer.from(data);
  const script = [0x00, 20, kind, line, column];
  const loop = SCRIPT+script.length;
  script.push(0x00, 255, 0xFD, loop & 0xFF, loop >> 8);
  script.forEach((value, i) => { bytes[SCRIPT-levels.base+i] = value; });
  return Object.assign({}, levels, {bytes: bytes.toString('base64')});
}

/** Jeden běh: co se stalo s druhem na dané poloze. */
function play(kind, line, column, options) {
  const worker = newWorker();
  const sandbox = worker.sandbox;
  const {levelByte, addScore, enemyStep} = sandbox;
  const read = new Set();
  let killed = false, by = '';
  sandbox.levelByte = (address) => { read.add(address & 0xFFFF); return levelByte(address); };
  sandbox.addScore = (points) => { killed = true; return addScore(points); };
  // čím padl: střela zásahem ze seznamu zmizí, paprsek laseru ne
  sandbox.enemyStep = (enemy) => {
    const shots = sandbox.state.shots.length;
    const result = enemyStep(enemy);
    if (killed && !by) { by = sandbox.state.shots.length < shots ? 'shot' : 'laser'; }
    return result;
  };
  worker.send({id: 'init', session: 1,
               initData: {headless: true, lives: 3, seed: 0, rom, messages: global.messages,
                          levels: levelsWith(kind, line, column), immortal: !!options.immortal}});
  worker.take();
  sandbox.state.multi = options.multi || 1;
  sandbox.state.laser = options.laser || 0;
  for (let pass = 0; pass < options.passes && !killed; pass++) {
    const fire = !!options.fire && pass >= 43+(options.late || 0) && (pass+options.phase) % 2 === 0;
    worker.send({id: 'controls', left: false, right: false, up: false, down: false, fire, select: false});
    worker.send({id: 'tick'});
    const out = worker.take();
    if (out.some((message) => message.id === 'gameOver')) {
      break;
    }
  }
  return {killed, by, read: [...read].filter((a) => a < SCRIPT && a >= recordOf(kind)+5).length};
}

const LINES = [], COLUMNS = [];
for (let line = 2; line <= 60; line += 2) { LINES.push(line); }
for (let column = 120; column >= 5; column -= 5) { COLUMNS.push(column); }
// nejdřív linka lodi a běžný příchod zprava
const order = [];
[30].concat(LINES.filter((l) => l !== 30).sort((a, b) => Math.abs(a-30)-Math.abs(b-30)))
  .forEach((line) => COLUMNS.forEach((column) => order.push([line, column])));

function findKill(kind, options) {
  for (const [line, column] of order) {
    // FIRE o průchod dřív i později a v obou fázích klepání
    if ([-1, 0, 1].every((late) => [0, 1].every((phase) =>
      play(kind, line, column, Object.assign({passes: 330, fire: true, phase, late}, options)).by === options.by))) {
      return [line, column];
    }
  }
  return null;
}

const show = (name, table) => {
  console.log(`${name} = {`);
  Object.keys(table).forEach((kind) => console.log(`    ${kind}: ${table[kind] ? '('+table[kind].join(', ')+')' : 'None'},`));
  console.log('}');
};

const place = {}, laserPlace = {}, farPlace = {};
const names = process.argv.slice(2).filter((a) => !/^\d+$/.test(a));
const wanted = (name) => !names.length || names.includes(name);
// čísla = jen tyhle druhy
const kindsOnly = process.argv.slice(2).filter((a) => /^\d+$/.test(a)).map(Number);
if (kindsOnly.length) { destructible.splice(0, destructible.length, ...kindsOnly); }
for (const kind of wanted('shot') ? destructible : []) {
  const shot = findKill(kind, {multi: 3, by: 'shot'});
  if (!shot || shot[0] !== 30 || shot[1] !== 120) { place[kind] = shot; }
}
if (wanted('shot')) { show('PLACE', place); }
for (const kind of wanted('laser') ? destructible : []) {
  const laser = findKill(kind, {laser: 3, by: 'laser'});
  if (!laser || laser[0] !== 30 || laser[1] !== 120) { laserPlace[kind] = laser; }
}
if (wanted('laser')) { show('LASER_PLACE', laserPlace); }
// sám a daleko: poloha (hrubší síť), ze které přečte nejvíc bajtů své dráhy;
// vypíše se jen tam, kde je lepší než obvyklá (linka 54, sloupec 110)
for (const kind of wanted('far') ? KINDS : []) {
  const usual = play(kind, 54, 110, {passes: 640, immortal: true}).read;
  let best = null, bestRead = usual;
  for (let line = 6; line <= 60; line += 6) {
    for (let column = 120; column >= 15; column -= 15) {
      const result = play(kind, line, column, {passes: 640, immortal: true});
      if (result.read > bestRead) { bestRead = result.read; best = [line, column]; }
    }
  }
  if (best) { farPlace[kind] = best; }
}
if (wanted('far')) { show('FAR_PLACE', farPlace); }
