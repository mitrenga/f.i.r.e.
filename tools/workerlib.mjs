/**
 * Společné pro `matchphysics.mjs` a `matchrules.mjs`: worker z `app/` tak,
 * jak ho načte prohlížeč, a jeho stav převedený na bajty na adresách
 * originálu.
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import vm from 'node:vm';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
export const ROOT = path.join(HERE, '..');
await import(path.join(ROOT, 'app/svision/tools/nodeEnv.mjs'));

export const hex = (v, n = 2) => '$'+v.toString(16).toUpperCase().padStart(n, '0');

/**
 * `app/gameWorker.js` jako klasický skript v atrapě prostředí workeru.
 * Funkce a `state` workeru jsou vlastnosti `sandbox` – nástroj je čte
 * a může si je dosadit.
 */
export function newWorker() {
  const messages = [];
  const sandbox = {
    postMessage: (message) => messages.push(JSON.parse(JSON.stringify(message))),
    setTimeout, clearTimeout, Date, Math, console, atob,
    importScripts: () => { throw new Error('gameWorker.js nic neimportuje'); }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  // `FIRE_WORKER` = jiný soubor workeru: zkouška nástroje záměrnou chybou
  const file = process.env.FIRE_WORKER || path.join(ROOT, 'app/gameWorker.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, {filename: file});
  return {
    sandbox,
    send(message) { sandbox.onmessage({data: message}); },
    take() { return messages.splice(0, messages.length); }
  };
}

/**
 * Stav workeru jako bajty na adresách originálu.
 * @param {Object} s - `state` workeru
 * @param {string} kind - druh snímku záznamu
 * @param {Object|null} frame - zpráva `frame`, kterou tik poslal
 * @returns {Map<number, [number, string]>} adresa → [bajt, co to je]
 */
export function memoryOf(s, kind, frame) {
  const mem = new Map();
  const put = (address, value, what) => mem.set(address, [value & 0xFF, what]);
  put(0xEDDD, s.lives, 'životy');
  // ★ efekt bere zvuk na konci průchodu (`$F83D`) – snímek je před ním
  put(0xEF67, frame && (kind === 'pass' || kind === 'death') ? frame.effect : s.effect, 'efekt');
  put(0xEF6A, s.boss, 'boss');
  put(0xF387, s.cursor, 'kurzor SELECT');
  put(0xF388, s.shield, 'štít');
  s.ground.forEach((word, i) => {
    put(0xF471+2*i, word, `pruh ${i}`);
    put(0xF472+2*i, word >> 8, `pruh ${i}`);
  });
  put(0xF53E, s.laser, 'LASER');
  put(0xF53F, s.beams.length, 'paprsků');
  put(0xF540, s.multi, 'MULTI');
  put(0xF541, s.shots.length, 'střel');
  s.shots.forEach((shot, i) => {
    put(0xF542+2*i, shot[0], `střela ${i} linka`);
    put(0xF543+2*i, shot[1], `střela ${i} sloupec`);
  });
  String(s.score).padStart(9, '0').split('').forEach((digit, i) => put(0xF5C4+i, digit.charCodeAt(0), 'skóre'));
  for (let i = 0; i < 21; i++) {
    put(0xF669+i, s.message.text.charCodeAt(i), `zpráva ${i}`);
  }
  put(0xF67E, s.message.index, 'čítač zprávy');
  put(0xF680, s.message.colour, 'barva zprávy');
  put(0xF6B2, s.message.attribute, 'kurzor zprávy');
  put(0xF6E9, s.dead ? 1 : 0, 'příznak smrti');
  put(0xF732, s.latch, 'závora FIRE');
  put(0xF733, 0xFD83+3*s.big.length, 'konec objektů 24×16');
  put(0xF734, (0xFD83+3*s.big.length) >> 8, 'konec objektů 24×16');
  put(0xF735, 0xFDC0+3*s.small.length, 'konec objektů 16×8');
  put(0xF736, (0xFDC0+3*s.small.length) >> 8, 'konec objektů 16×8');
  put(0xF7B6, s.speed, 'SPEED');
  put(0xFB37, s.random.seed, 'generátor: semínko');
  put(0xFB38, s.random.pointer, 'generátor: ukazatel');
  put(0xFB39, s.random.pointer >> 8, 'generátor: ukazatel');
  if (kind === 'pass') {
    put(0xFB65, s.keys, 'klávesy');
  }
  put(0xFB6A, s.colour, 'barva plochy');
  [s.ship].concat(s.big).forEach((object, i) => {
    for (let j = 0; j < 3; j++) {
      put(0xFD80+3*i+j, object[j], `objekt 24×16 č. ${i}`);
    }
  });
  put(0xFD83+3*s.big.length, 0, 'zarážka objektů 24×16');
  s.small.forEach((object, i) => {
    for (let j = 0; j < 3; j++) {
      put(0xFDC0+3*i+j, object[j], `objekt 16×8 č. ${i}`);
    }
  });
  put(0xFDC0+3*s.small.length, 0, 'zarážka objektů 16×8');
  s.stars.forEach((value, i) => put(0xFF08+i, value, `hvězda ${i >> 1}`));
  s.beams.forEach((beam, i) => {
    for (let j = 0; j < 3; j++) {
      put(0xFF88+3*i+j, beam[j], `paprsek ${i}`);
    }
  });
  put(0xFF88+3*s.beams.length, 0xFF, 'zarážka paprsků');
  put(0xFFFE, s.blink, 'sudý / lichý průchod');
  return mem;
}

/**
 * K `memoryOf`: stav pravidel (M4) – skript úrovní, kontrolní bod, boss,
 * nepřátelé a jejich střely. Ze stránky `$FC00` se berou jen živé záznamy:
 * co originál nechá za posledním po smazaném, stav hry není.
 * @param {Object} s - `state` workeru
 * @param {Map<number, [number, string]>} mem - výsledek `memoryOf`, doplní se
 * @returns {Map<number, [number, string]>} `mem`
 */
export function rulesMemoryOf(s, mem) {
  const put = (address, value, what) => mem.set(address, [value & 0xFF, what]);
  put(0xEDDE, s.checkpoint, 'kontrolní bod');
  put(0xEDDF, s.checkpoint >> 8, 'kontrolní bod');
  put(0xEF63, s.script, 'skript úrovní');
  put(0xEF64, s.script >> 8, 'skript úrovní');
  put(0xEF68, s.enemies.length, 'nepřátel');
  put(0xEF69, s.wait, 'čekání skriptu');
  put(0xEF6B, s.bossHits, 'zásahy bosse');
  put(0xEF6C, s.bossNext, 'skript po bossovi');
  put(0xEF6D, s.bossNext >> 8, 'skript po bossovi');
  put(0xEE63, s.bullets.length, 'střel nepřátel');
  s.enemies.forEach((enemy, i) => {
    enemy.forEach((value, j) => put(0xFC00+14*i+j, value, `nepřítel ${i} bajt ${j}`));
  });
  s.bullets.forEach((bullet, i) => {
    bullet.forEach((value, j) => put(0xFCC0+9*i+j, value, `střela nepřítele ${i} bajt ${j}`));
  });
  put(0xFFFB, s.immortal ? 0x63 : 0x00, 'cheat');
  return mem;
}
