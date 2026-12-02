#!/usr/bin/env node
/**
 * Celá smyčka workeru bez prohlížeče: nastartuje, tiká a drží protokol.
 *
 *   ./tools/runworker.mjs
 *
 * `app/gameWorker.js` se spustí v atrapě prostředí workeru (`postMessage`,
 * `onmessage`, `setTimeout`) přesně tak, jak ho načte prohlížeč – je to
 * klasický skript bez `import` / `export`. Kontroluje se
 * (`app/WORKER-PROTOCOL.md`):
 *
 * - `init` odpoví snímkem s číslem relace, životy a semínkem (8 bitů)
 * - režim `headless`: každý `tick` je právě jeden průchod, čítač `pass`
 *   roste po jedné
 * - `controls` se projeví celé, bity `keys` jsou `($FB65)` originálu
 *   (LEFT 5 … SELECT 0), neznámý klíč se zahodí
 * - `reset` hodiny zastaví, další `tick` nic nepošle
 * - **hodiny**: bez `headless` worker tiká sám rekurzivním `setTimeout`
 *   po `PASS_MS` = 40 ms (1 s skutečného času: 25 průchodů ± 2), `pause`
 *   je zastaví a `continue` zase rozjede
 * - **scéna M2**: každý snímek nese kreslicí operace v pořadí originálu
 *   a `app/playfieldRenderer.js` je provede; stejné semínko dá stejnou hru;
 *   loď jde za ovládáním a zastaví se na mezích `$F4E0`; zpráva se vypíše
 *   do pole panelu
 * - **střelba M3**: FIRE, kterým hra začala, nevystřelí; stisk dá jednu
 *   střelu (malý sprite 1), ta letí 5 sloupců za průchod a mizí u sloupce
 *   120; snímek nese efekt průchodu. Logiku samu měří proti paměti
 *   originálu `tools/matchphysics.mjs`
 * - **pravidla M4**: s daty `data/levels.json` přiletí nepřátelé; hra bez
 *   kláves skončí po třech životech zprávou `gameOver`; stejné semínko dá
 *   stejnou partii; s cheatem (`immortal`) loď neumírá a body se
 *   nepřičítají; `start` pustí skript úrovní od pozdější úrovně. Pravidla
 *   sama měří proti celým partiím originálu `tools/matchrules.mjs`
 * - **scéna proti originálu**: co nezávisí na generátoru náhody – zpráva
 *   znak po znaku, barvy jejího řádku, animace lodi, barva plochy, výbava –
 *   se porovná se záznamem běhu originálu bez kláves
 *   (`build/ref/game_idle.json`, `tools/tracegame.py`) průchod po průchodu,
 *   dokud v něm hra nezačne dělat to, co worker ještě neumí (M3–M5)
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import vm from 'node:vm';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
await import(path.join(ROOT, 'app/svision/tools/nodeEnv.mjs'));
const { ScreenComposer } = await import(path.join(ROOT, 'app/screenComposer.js'));
const { PlayfieldRenderer } = await import(path.join(ROOT, 'app/playfieldRenderer.js'));
const json = (file) => JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));

let checks = 0, diffs = 0;
function check(ok, what) {
  checks++;
  if (!ok) { diffs++; console.log('  ROZDÍL: '+what); }
}

function newWorker() {
  const messages = [];
  const sandbox = {
    postMessage: (message) => messages.push(JSON.parse(JSON.stringify(message))),
    setTimeout, clearTimeout, Date, Math, console, atob,
    importScripts: () => { throw new Error('gameWorker.js nic neimportuje'); }
  };
  sandbox.self = sandbox;
  vm.createContext(sandbox);
  const file = path.join(ROOT, 'app/gameWorker.js');
  vm.runInContext(fs.readFileSync(file, 'utf8'), sandbox, {filename: file});
  return {
    send(message) { sandbox.onmessage({data: message}); },
    take() { return messages.splice(0, messages.length); }
  };
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function main() {
  // --- the protocol, headless
  let worker = newWorker();
  worker.send({id: 'init', session: 7, initData: {headless: true, lives: 3, seed: 0x1A5}});
  let out = worker.take();
  check(out.length === 1 && out[0].id === 'frame', 'init odpoví jedním snímkem');
  check(out[0].session === 7, 'snímek nese číslo relace');
  check(out[0].pass === 0 && out[0].lives === 3 && out[0].score === 0, 'start: průchod 0, 3 životy, skóre 0');
  check(out[0].seed === 0xA5, 'semínko je 8 bitů ($FB37)');
  for (let i = 1; i <= 200; i++) {
    worker.send({id: 'tick'});
    out = worker.take();
    check(out.length === 1 && out[0].pass === i && out[0].session === 7, `tick ${i}: jeden průchod`);
  }
  const bits = {left: 0x20, right: 0x10, up: 0x08, down: 0x04, fire: 0x02, select: 0x01};
  Object.keys(bits).forEach((action) => {
    const message = {id: 'controls', left: false, right: false, up: false, down: false, fire: false, select: false, bogus: true};
    message[action] = true;
    worker.send(message);
    worker.send({id: 'tick'});
    out = worker.take();
    check(out.length === 1 && out[0].keys === bits[action], `ovládání ${action} = bit $${bits[action].toString(16)}`);
    check(out[0].controls[action] === true && !('bogus' in out[0].controls), `stav ovládání ${action}`);
  });
  worker.send({id: 'controls', left: true, up: true, fire: true});
  worker.send({id: 'tick'});
  out = worker.take();
  check(out[0].keys === 0x2B, 'víc kláves naráz (left + up + fire a select z minula)');
  worker.send({id: 'reset'});
  worker.send({id: 'tick'});
  check(worker.take().length === 0, 'po reset worker mlčí');
  console.log(`protokol (headless)                    ${checks} kontrol, ${diffs} rozdílů`);

  // --- the clock
  const c0 = checks, d0 = diffs;
  worker = newWorker();
  worker.send({id: 'init', session: 8, initData: {lives: 3, seed: 1}});
  await sleep(1000);
  out = worker.take();
  const passes = out[out.length-1].pass;
  check(passes >= 23 && passes <= 27, `1 s = 25 průchodů ± 2 (bylo ${passes})`);
  check(out.every((m, i) => i === 0 || m.pass === out[i-1].pass+1), 'průchody jdou po jedné');
  worker.send({id: 'pause'});
  await sleep(200);
  worker.take();
  await sleep(300);
  check(worker.take().length === 0, 'pause zastaví hodiny');
  worker.send({id: 'continue'});
  await sleep(400);
  out = worker.take();
  check(out.length >= 7 && out.length <= 11, `continue je rozjede (400 ms = ${out.length} průchodů)`);
  check(out.length > 0 && out[0].pass > passes, 'čítač pokračuje');
  worker.send({id: 'reset'});
  await sleep(100);
  worker.take();
  await sleep(200);
  check(worker.take().length === 0, 'reset zastaví hodiny');
  console.log(`hodiny (setTimeout, PASS_MS)           ${checks-c0} kontrol, ${diffs-d0} rozdílů`);

  // --- the scene of M2
  const c1 = checks, d1 = diffs;
  const global = json('data/global.json');
  const composer = new ScreenComposer(json('data/screen.json'));
  const renderer = new PlayfieldRenderer(composer, json('data/sprites.json'));
  const init = (seed) => ({id: 'init', session: 1,
                           initData: {headless: true, lives: 3, seed: seed, messages: global.messages}});
  const names = (frame) => frame.ops.map((op) => op[0]).join(' ');
  const run = (seed, ticks, controls) => {
    const w = newWorker();
    w.send(init(seed));
    if (controls) {
      w.send(Object.assign({id: 'controls'}, controls));
    }
    const frames = w.take();
    for (let i = 0; i < ticks; i++) {
      w.send({id: 'tick'});
      frames.push(...w.take());
    }
    return frames;
  };
  let frames = run(0x5A, 300);
  check(names(frames[0]) === 'start score attributes laser', 'první snímek: start, skóre, barva plochy, laser');
  check(frames.slice(1).every((f) => names(f) === 'clear stars sprites message ground bonuses attributes laser'),
        'každý průchod: operace v pořadí originálu');
  const screen = ScreenComposer.newScreen();
  composer.panel(screen);
  let threw = false;
  try {
    frames.forEach((f) => renderer.draw(screen, f.ops));
  } catch (error) {
    threw = true;
    console.log('  '+error.message);
  }
  check(!threw, 'renderer provede všechny operace');
  const want = ScreenComposer.newScreen();
  composer.panel(want);
  composer.printAt(want, PlayfieldRenderer.MESSAGE_ADDRESS, '                     ');
  let same = true;
  for (let line = 0; line < 8; line++) {
    for (let column = 0; column < 21; column++) {
      const i = PlayfieldRenderer.MESSAGE_ADDRESS-0x4000+line*0x100+column;
      same = same && screen[i] === want[i];
    }
  }
  check(same, 'po 300 průchodech je pole zprávy smazané (čítač 100)');
  const typed = ScreenComposer.newScreen();
  composer.panel(typed);
  frames.slice(0, 40).forEach((f) => renderer.draw(typed, f.ops));
  composer.printAt(want, PlayfieldRenderer.MESSAGE_ADDRESS, global.messages.lives[2].padEnd(21, ' '));
  same = true;
  for (let line = 0; line < 8; line++) {
    for (let column = 0; column < 21; column++) {
      const i = PlayfieldRenderer.MESSAGE_ADDRESS-0x4000+line*0x100+column;
      same = same && typed[i] === want[i];
    }
  }
  check(same, `po 40 průchodech je v poli „${global.messages.lives[2]}"`);
  const stars = frames[300].ops[1][1].filter((p) => p !== 0).length;
  check(stars > 40, `po 300 průchodech je na ploše většina hvězd (${stars} z 64)`);
  check(JSON.stringify(run(0x5A, 300)) === JSON.stringify(frames), 'stejné semínko = stejná hra');
  check(JSON.stringify(run(0x5B, 300).map((f) => f.ops)) !== JSON.stringify(frames.map((f) => f.ops)), 'jiné semínko = jiná hra');
  const ship = (f) => f.ops.find((op) => op[0] === 'sprites')[1][0];
  const limits = [[{right: true}, 2, 0x63], [{left: true}, 2, 0x08], [{up: true}, 1, 0x00], [{down: true}, 1, 0x38]];
  limits.forEach(([controls, field, limit]) => {
    const f = run(1, 200, controls);
    check(ship(f[200])[field] === limit, `mez lodi ${Object.keys(controls)[0]}: ${limit}`);
    // ★ the first pass takes the ship from its starting column 1 to the limit 8
    check(f.slice(3).every((x, i) => Math.abs(ship(x)[field]-ship(f[i+2])[field]) <= 1), `loď ${Object.keys(controls)[0]} po jednom kroku za průchod`);
  });
  console.log(`scéna M2 (operace, renderer, meze lodi) ${checks-c1} kontrol, ${diffs-d1} rozdílů`);

  // --- the shots of M3
  const c3 = checks, d3 = diffs;
  const small = (f) => { const op = f.ops.find((o) => o[0] === 'sprites'); return op ? op[2] : []; };
  frames = run(7, 60, {fire: true});
  check(frames.every((f) => small(f).length === 0), 'FIRE držený od startu hry nevystřelí (závora $F732)');
  check(frames.every((f) => typeof f.effect === 'number'), 'každý snímek nese efekt průchodu');
  check(frames[0].effect === 0x63 && frames[1].effect === 1, 'efekt 1 zazní prvním průchodem života');
  // M6: zvuk průchodu a zápis závory `($F83C)` hrou
  check(frames[0].sound === false && frames[0].latch === 0, 'začátek života: bez kroku zvuku, závora 0');
  check(frames.slice(1).every((f) => f.sound === true && f.latch === null), 'každý průchod končí krokem zvuku a závoru nepíše');
  {
    const w = newWorker();
    w.send(init(7));
    const all = w.take();
    const tick = (n, controls) => {
      if (controls) { w.send(Object.assign({id: 'controls'}, controls)); }
      for (let i = 0; i < n; i++) { w.send({id: 'tick'}); all.push(...w.take()); }
    };
    tick(5);
    tick(40, {fire: true});
    const shots = all.map((f) => small(f));
    const first = shots.findIndex((l) => l.length > 0);
    // ★ the list drawn in a pass is the one made at the end of the pass before
    check(first === 7, `střela je na obraze průchod po stisku (snímek ${first})`);
    check(first > 0 && shots[first][0][0] === 1 && shots[first][0][2] === 8+1+5, 'střela je malý sprite 1, sloupec lodi + 1 + 5');
    check(shots.slice(first).every((l, i) => l.length === 0 || l[0][2] === 14+5*i), 'střela letí 5 sloupců za průchod');
    check(shots.filter((l) => l.length > 0).length === 22, 'držený FIRE vystřelí jednou; střela zmizí u sloupce 120');
    check(all[6].effect === 1, 'výstřel žádá efekt 1');
    let ok = true;
    try {
      all.forEach((f) => renderer.draw(screen, f.ops));
    } catch (error) {
      ok = false;
      console.log('  '+error.message);
    }
    check(ok, 'renderer provede snímky se střelami');
  }
  console.log(`střelba M3 (závora, střela, efekt)      ${checks-c3} kontrol, ${diffs-d3} rozdílů`);

  // --- the rules of M4
  const c4 = checks, d4 = diffs;
  {
    const levels = json('data/levels.json');
    const game = (extra, ticks) => {
      const w = newWorker();
      w.send({id: 'init', session: 3,
              initData: Object.assign({headless: true, lives: 3, seed: 0x11, messages: global.messages,
                                       levels: levels}, extra)});
      const all = w.take();
      for (let i = 0; i < ticks && all[all.length-1].id !== 'gameOver'; i++) {
        w.send({id: 'tick'});
        all.push(...w.take());
      }
      w.send({id: 'tick'});
      return {all: all, after: w.take()};
    };
    const big = (f) => { const op = f.ops && f.ops.find((o) => o[0] === 'sprites'); return op ? op[1] : []; };
    const idleGame = game({}, 3000);
    const last = idleGame.all[idleGame.all.length-1];
    check(idleGame.all.some((f) => big(f).length > 1), 's daty úrovní přiletí nepřátelé');
    check(last.id === 'gameOver' && last.left === false && last.session === 3, 'hra bez kláves skončí zprávou gameOver');
    check(idleGame.after.length === 0, 'po gameOver worker mlčí');
    const lives = idleGame.all.filter((f) => f.id === 'frame').map((f) => f.lives);
    check(lives[0] === 3 && lives[lives.length-1] === 1 && lives.every((n, i) => i === 0 || n === lives[i-1] || n === lives[i-1]-1),
          'životy jdou 3, 2, 1');
    check(JSON.stringify(game({}, 3000).all) === JSON.stringify(idleGame.all), 'stejné semínko = stejná partie');
    let drawn = true;
    try {
      idleGame.all.forEach((f) => { if (f.ops) { renderer.draw(screen, f.ops); } });
    } catch (error) {
      drawn = false;
      console.log('  '+error.message);
    }
    check(drawn, 'renderer provede celou partii');
    const cheat = game({immortal: true}, idleGame.all.length+500);
    const cheatLast = cheat.all[cheat.all.length-1];
    check(cheatLast.id === 'frame' && cheatLast.lives === 3 && cheatLast.score === 0,
          'cheat: loď neumírá a body se nepřičítají');
    const later = game({start: levels.levels[1]}, 200);
    check(JSON.stringify(later.all.map((f) => f.ops)) !== JSON.stringify(idleGame.all.slice(0, later.all.length).map((f) => f.ops)),
          'start od úrovně 2 je jiná hra');
  }
  console.log(`pravidla M4 (nepřátelé, konec hry, cheat) ${checks-c4} kontrol, ${diffs-d4} rozdílů`);

  // --- the scene against a recording of the original
  const c2 = checks, d2 = diffs;
  const file = path.join(ROOT, 'build/ref/game_idle.json');
  if (!fs.existsSync(file)) {
    console.log('scéna proti originálu: chybí build/ref/game_idle.json (tools/tracegame.py) — přeskočeno');
  } else {
    const idle = JSON.parse(fs.readFileSync(file, 'utf8'));
    const find = (f, name) => f.ops.find((op) => op[0] === name);
    // as far as the original does nothing the worker cannot do yet
    let limit = 0;
    while (limit < idle.count && idle.frames[limit].kind === 'pass'
           && (!find(idle.frames[limit], 'bonuses') || find(idle.frames[limit], 'bonuses').slice(1).every((v) => v === 0))
           && find(idle.frames[limit], 'attributes')[1] === 7) {
      limit++;
    }
    frames = run(0, limit-1);
    check(limit >= 150, `záznam bez kláves jde ${limit} průchodů, než hra udělá něco z M3–M5`);
    let passes = 0;
    for (let k = 0; k < limit; k++) {
      passes++;
      ['message', 'bonuses', 'attributes', 'laser', 'score'].forEach((name) => {
        check(JSON.stringify(find(frames[k], name)) === JSON.stringify(find(idle.frames[k], name)),
              `průchod ${k}: ${name} ${JSON.stringify(find(frames[k], name))} proti ${JSON.stringify(find(idle.frames[k], name))}`);
      });
      if (k > 0) {
        check(JSON.stringify(ship(frames[k])) === JSON.stringify(ship(idle.frames[k])),
              `průchod ${k}: loď ${JSON.stringify(ship(frames[k]))} proti ${JSON.stringify(ship(idle.frames[k]))}`);
      }
    }
    console.log(`scéna proti originálu (${passes} průchodů)      ${checks-c2} kontrol, ${diffs-d2} rozdílů`);
  }

  console.log(`runworker: ${checks} kontrol, **${diffs} rozdílů**`);
  process.exit(diffs ? 1 : 0);
}

main().catch((error) => { console.error(error); process.exit(2); });
