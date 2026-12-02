#!/usr/bin/env node
/**
 * Akceptace M3: logika hry z `app/gameWorker.js` proti paměti originálu,
 * průchod po průchodu.
 *
 *   ./tools/tracephysics.py && ./tools/matchphysics.mjs [běh…] [--verbose]
 *
 * `tools/tracephysics.py` pustí originál (128K, skript kláves, **bez
 * nepřátel** – `RET` na `$EF6E` a `$EE64`) a po každém průchodu hlavní
 * smyčky, po každém kroku smrti a na začátku každého života uloží proměnné
 * hry. Tenhle nástroj spustí worker tak, jak ho načte prohlížeč (klasický
 * skript v atrapě prostředí workeru), dá mu semínko originálu a bajty ROM,
 * které čte generátor `$FB3A` (`build/ref/physics_rom.bin`), a tiká: před
 * každým průchodem pošle klávesy, které originál v tom průchodu přečetl
 * (`($FB65)`), po něm převede stav workeru na bajty na adresách originálu
 * (`memoryOf`) a porovná je se záznamem.
 *
 * Worker je **volný přepis** (`ZADANI.md` §8), takže se neporovnává paměť
 * jako blok, ale proměnné přes mapování: u seznamů (střely `$F542`, paprsky
 * `$FF88`, objekty `$FD80` / `$FDC0`) jen živá část po zarážku – co originál
 * nechá za ní po smazané položce, stav hry není.
 *
 * K paměti se porovnají i **kreslicí operace**: co worker pošle ve zprávě
 * `frame`, proti tomu, s čím originál ve stejném snímku volal své kreslicí
 * rutiny (háčky `tools/tracegame.py`). Jediné, co se nebere, je bajt šumu
 * laseru – originál ho čte z registru `R` (`ZADANI.md` §10). Že z operací
 * vznikne obraz originálu, dokládají `matchscroll` a `matchpanel` (M2).
 *
 * Události, které by jinak dělali nepřátelé (sebraný bonus, zásah lodi),
 * jsou v záznamu zapsané číslem průchodu; do workeru jdou ve stejném místě
 * průchodu – přes jeho funkci `enemies`, kterou si nástroj dosadí.
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const { newWorker, memoryOf, hex } = await import(path.join(HERE, 'workerlib.mjs'));

const RUNS = ['idle', 'fly', 'bonus', 'burst', 'death'];
const verbose = process.argv.includes('--verbose');
const only = process.argv.filter((a) => RUNS.includes(a));

const global = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/global.json'), 'utf8'));
const romFile = path.join(ROOT, 'build/ref/physics_rom.bin');
let checks = 0, diffs = 0, shown = 0, missing = 0;
const seen = {speed: new Set(), multi: new Set(), laser: new Set(), shots: new Set(), beams: new Set(),
              cursor: new Set(), keys: new Set(), messages: new Set()};
let shieldPasses = 0, heldSelects = 0, keySelects = 0, shielded = 0;

for (const run of only.length ? only : RUNS) {
  const base = path.join(ROOT, 'build/ref/physics_'+run);
  if (!fs.existsSync(base+'.json') || !fs.existsSync(romFile)) {
    missing++;
    console.log(`${run}: chybí build/ref/physics_${run}.json (tools/tracephysics.py)`);
    continue;
  }
  const meta = JSON.parse(fs.readFileSync(base+'.json', 'utf8'));
  const ref = fs.readFileSync(base+'.bin');
  const rom = new Uint8Array(fs.readFileSync(romFile));
  // adresa → posun ve snímku
  const offsetOf = new Map();
  let offset = 0;
  for (const [from, to] of meta.ranges) {
    for (let a = from; a <= to; a++) {
      offsetOf.set(a, offset++);
    }
  }
  const events = new Map(meta.events);
  let c = 0, d = 0, bad = 0, eventsDone = 0;

  const worker = newWorker();
  const sandbox = worker.sandbox;
  let currentPass = 0;
  // ★ co by udělali nepřátelé, v místě, kde je hlavní smyčka volá
  sandbox.enemies = () => {
    const event = events.get(currentPass);
    if (event === 'bonus') {
      sandbox.collectBonus();
      eventsDone++;
    } else if (event === 'dead') {
      shielded += sandbox.state.shield ? 1 : 0;
      sandbox.hitShip();
      eventsDone++;
    }
  };
  worker.send({id: 'init', session: 1,
               initData: {headless: true, lives: global.lives, seed: meta.seed, rom: rom,
                          messages: global.messages}});
  let out = worker.take();
  let over = false;

  for (let k = 0; k < meta.count; k++) {
    const [kind, keys, passNo] = meta.frames[k];
    if (k > 0) {
      currentPass = passNo;
      if (kind === 'pass') {
        worker.send({id: 'controls', left: !!(keys & 0x20), right: !!(keys & 0x10), up: !!(keys & 0x08),
                     down: !!(keys & 0x04), fire: !!(keys & 0x02), select: !!(keys & 0x01)});
      }
      const cursorBefore = sandbox.state.cursor;
      worker.send({id: 'tick'});
      out = worker.take();
      // výběr bonusu: klávesou SELECT, nebo drženým FIRE (`$F752`)
      if (kind === 'pass' && cursorBefore && out[0] && out[0].effect === 0x83) {
        if (keys & 0x01) { keySelects++; } else { heldSelects++; }
      }
    }
    const state = sandbox.state;
    const message = out[out.length-1];
    let frameDiffs = 0;
    const fail = (what) => {
      d++;
      frameDiffs++;
      if (verbose && shown < 60) {
        shown++;
        console.log(`  ${run} snímek ${k} (${kind}, průchod ${passNo}): ${what}`);
      }
    };
    // tik odpovídá druhu snímku
    c++;
    if (kind === 'over') {
      over = true;
      if (!message || message.id !== 'gameOver') {
        fail('worker neohlásil konec hry');
      }
    } else if (!message || message.id !== 'frame' || out.length !== 1) {
      fail('worker neposlal právě jeden snímek');
    } else {
      const names = message.ops.map((op) => op[0]).join(' ');
      const want = {life: /^(start score )?attributes laser$/,
                    pass: /^clear stars sprites message (ground )?bonuses attributes laser$/,
                    death: /^(clear stars sprites )?attributes message$/}[kind];
      if (!want.test(names)) {
        fail(`operace snímku „${names}"`);
      }
    }
    // kreslicí operace snímku proti originálu
    // (poslední průchod běhu ukončeného počtem snímků je už nemá: operace se
    // uzavírají až dalším čekáním na obraz)
    if (kind !== 'over' && message && message.id === 'frame' && (k < meta.ops.length || k < meta.count-1)) {
      const [opsKind, wantOps] = meta.ops[k] || ['', []];
      c++;
      if (opsKind !== (kind === 'death' ? 'death' : 'pass') || wantOps.length !== message.ops.length) {
        fail(`operací ${message.ops.length}, originál ${wantOps.length} (${opsKind})`);
      } else {
        message.ops.forEach((op, i) => {
          const strip = (o) => JSON.stringify(o[0] === 'laser' ? o.slice(0, 2) : o);
          c++;
          if (strip(op) !== strip(wantOps[i])) {
            fail(`operace ${op[0]}: mám ${strip(op).substring(0, 150)}, originál ${strip(wantOps[i]).substring(0, 150)}`);
          }
          if (op[0] === 'laser') {
            c++;
            if (op[2].length !== op[1].length || op[2].some((v) => v < 0 || v > 255)) {
              fail('laser: bajt šumu ke každému paprsku');
            }
          }
        });
      }
    }
    const mine = memoryOf(state, kind, message && message.id === 'frame' ? message : null);
    for (const [address, [value, what]] of mine) {
      if (!offsetOf.has(address)) {
        throw new Error(`adresa ${hex(address, 4)} není v záznamu`);
      }
      const want = ref[k*meta.size+offsetOf.get(address)];
      c++;
      if (value !== want) {
        fail(`${hex(address, 4)} ${what}: mám ${hex(value)}, originál ${hex(want)}`);
      }
    }
    if (frameDiffs) {
      bad++;
    }
    if (kind === 'pass') {
      seen.speed.add(state.speed);
      seen.multi.add(state.multi);
      seen.laser.add(state.laser);
      seen.shots.add(state.shots.length);
      seen.beams.add(state.beams.length);
      seen.cursor.add(state.cursor);
      seen.keys.add(keys);
      shieldPasses += state.shield ? 1 : 0;
    }
    seen.messages.add(state.message.text.trim());
  }
  // události záznamu se do workeru dostaly všechny
  c++;
  if (eventsDone !== meta.events.length) {
    d++;
    console.log(`  ${run}: událostí ${eventsDone} z ${meta.events.length}`);
  }
  const kinds = {};
  meta.frames.forEach((f) => { kinds[f[0]] = (kinds[f[0]] || 0)+1; });
  console.log(`${run.padEnd(6)} ${String(meta.count).padStart(5)} snímků (${Object.keys(kinds).map((n) => n+' '+kinds[n]).join(', ')})`
              + `${over ? ', konec hry' : ''}  ${c} kontrol, ${d} rozdílů` + (bad ? ` v ${bad} snímcích` : ''));
  checks += c;
  diffs += d;
}

const list = (set) => [...set].sort((a, b) => a-b).join(' ');
console.log(`pokrytí: SPEED ${list(seen.speed)} | MULTI ${list(seen.multi)} | LASER ${list(seen.laser)} | střel naráz ${list(seen.shots)}`
            + ` | paprsků naráz ${list(seen.beams)} | kurzor ${list(seen.cursor)} | kombinací kláves ${seen.keys.size}`
            + ` | průchodů se štítem ${shieldPasses} | výběr klávesou SELECT ${keySelects}, drženým FIRE ${heldSelects}`
            + ` | zásah pod štítem ${shielded}`);
console.log(`zprávy: ${[...seen.messages].filter((m) => m).join(' | ')}`);
console.log(`matchphysics: ${checks} kontrol, **${diffs} rozdílů**`);
process.exit(diffs || missing ? 1 : 0);
