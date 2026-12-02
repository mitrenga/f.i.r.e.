#!/usr/bin/env node
/**
 * Akceptace M6: zvuk AY z `app/ayPlayer.js` proti originálu, **zápis
 * registru po zápisu**.
 *
 *   ./tools/dumpmusic.py && ./tools/tracerules.py && ./tools/tracesound.py && ./tools/matchsound.mjs [běh…] [--verbose]
 *
 * `tools/tracesound.py` pustí originál na 128K a zapíše každý zápis na porty
 * AY (`$FFFD` / `$BFFD`) a události kolem něj. Tenhle nástroj měří dvakrát:
 *
 * 1. **Přehrávač sám** (všechny běhy): převod `$C359` / `$C3D7` / `$C544`
 *    nad daty z `data/music.json` dostane tytéž starty skladeb, jaké dostal
 *    originál (hlavička `$C835` musí být jedna z tabulky `$C83B`), a krok po
 *    kroku se porovná 14 zápisů do čipu – registr i hodnota – a po kroku
 *    proměnné přehrávače na adresách originálu (stín registrů, šum, ukazatele
 *    zásobníků, tři kanály po 20 B, hraná hlavička). Ticho `$C353` taky.
 *    Běh `menu` je hudba menu v přerušení, `over` hudba konce hry, ostatní
 *    efekty hry; `pause` pauzu originálu; `bonus` a `burst` jsou hra bez
 *    nepřátel s výbavou ze skriptu (`tracephysics`) kvůli laseru.
 * 2. **Zvuk hry přes worker** (běhy, které mají záznam pravidel
 *    `build/ref/rules_*.json`): `app/gameWorker.js` se přehraje jako
 *    v `matchrules` a z jeho snímků – `effect`, `sound`, `latch` – se krmí
 *    **čerstvý** přehrávač tak, jak to dělá aplikace (`AyPlayer.pass`).
 *    Porovnává se: že originál v tom snímku krok udělal / neudělal, závora
 *    `($F83C)` před krokem, 14 zápisů kroku, příznak `($FFFD)` po něm
 *    a zápisy závory hrou (smrt, začátek života). Přehrávač tu nezačíná
 *    ve stavu, ve kterém ho originálu nechala hudba menu – že na tom
 *    nezáleží, je právě to, co nula rozdílů říká.
 *
 * Nakonec, že převod nečetl mimo úsek `data/music.json`, a pokrytí: které
 * hlavičky hrály, které příkazy stop se provedly, kde ve snímku krok padá
 * a po kolika krocích se hudba menu a konce hry opakuje.
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const { ROOT, hex } = await import(path.join(HERE, 'workerlib.mjs'));
// `FIRE_PLAYER` = jiný soubor přehrávače: zkouška nástroje záměrnou chybou
const { AyPlayer } = await import(process.env.FIRE_PLAYER || path.join(ROOT, 'app/ayPlayer.js'));
const { newStats, matchRun } = await import(path.join(HERE, 'ruleslib.mjs'));

const RUNS = ['menu', 'over', 'pause', 'idle', 'play', 'play2', 'level2', 'level3', 'level4', 'cheat', 'cheat3', 'bonus', 'burst'];
const verbose = process.argv.includes('--verbose');
const only = process.argv.filter((a) => RUNS.includes(a));
const music = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/music.json'), 'utf8'));
// `--rom`: přehrávač dostane celou ROM stroje místo bajtů z dat – měří se,
// kam až do ní čte (`tools/dumpmusic.py` podle toho bere `rom`)
const machineRom = new Uint8Array(fs.readFileSync(path.join(ROOT, 'build/ref/rules_rom128.bin')));
const fullRom = process.argv.includes('--rom') ? machineRom : undefined;
let romTop = 0;

let checks = 0, diffs = 0, shown = 0, missing = 0;
const seen = {headers: new Set(), commands: new Set(), effects: new Set(), held: 0, ended: 0, steps: 0, silences: 0};
const where = {menu: [Infinity, -Infinity], game: [Infinity, -Infinity]};
const loops = {};

function check(ok, what) {
  checks++;
  if (!ok) {
    diffs++;
    if (verbose && shown < 60) {
      shown++;
      console.log('  '+what());
    }
  }
  return ok;
}

/** Hlavička šesti bajtů → její číslo v tabulce `$C83B`, nebo −1. */
function headerOf(player, bytes) {
  for (let n = 0; n < music.count; n++) {
    let same = true;
    for (let i = 0; i < 6; i++) {
      same = same && player.rb(music.headers+6*n+i) === bytes[i];
    }
    if (same) { return n; }
  }
  return -1;
}

function load(run) {
  const base = path.join(ROOT, 'build/ref/sound_'+run);
  if (!fs.existsSync(base+'.json')) {
    missing++;
    console.log(`${run}: chybí build/ref/sound_${run}.json (tools/tracesound.py)`);
    return null;
  }
  const meta = JSON.parse(fs.readFileSync(base+'.json', 'utf8'));
  const bin = fs.readFileSync(base+'.bin');
  const addresses = [];
  for (const [from, to] of meta.vars) {
    for (let a = from; a <= to; a++) { addresses.push(a); }
  }
  return {meta, bin, addresses, record: (i) => bin.subarray(i*meta.record, (i+1)*meta.record)};
}

/** Příkazy stop, které převod provedl (pokrytí). */
function watchCommands(player) {
  const command = player.command.bind(player);
  player.command = (ix, number, hl) => { seen.commands.add(number); return command(ix, number, hl); };
}

/** 14 zápisů kroku proti záznamu. */
function compareWrites(run, what, mine, record) {
  check(mine.length === 14, () => `${run} ${what}: ${mine.length} zápisů místo 14`);
  for (let i = 0; i < 14; i++) {
    const m = mine[i] || [-1, -1];
    check(m[0] === record[2*i] && m[1] === record[2*i+1],
          () => `${run} ${what}: zápis ${i} mám R${m[0]} = ${hex(m[1] & 0xFF)}, originál R${record[2*i]} = ${hex(record[2*i+1])}`);
  }
}

/** 1. přehrávač sám proti všem událostem běhu. */
function matchPlayer(run, ref) {
  const {meta, addresses} = ref;
  const c0 = checks, d0 = diffs;
  const player = new AyPlayer(music, fullRom);
  watchCommands(player);
  check(player.busy === meta.busy, () => `${run}: ($FFFD) na vstupu mám ${hex(player.busy)}, originál ${hex(meta.busy)}`);
  let code = false, inGame = false;
  for (const event of meta.events) {
    switch (event[0]) {
      case 'game': inGame = true; break;
      case 'menu': case 'over': inGame = false; break;
      case 'init': {
        const n = headerOf(player, event[1]);
        if (check(n >= 0, () => `${run}: hlavička ${event[1].map((b) => hex(b)).join(' ')} není v tabulce`)) {
          seen.headers.add(n);
          player.start(n);
        }
        break;
      }
      case 'silence': {
        seen.silences++;
        player.silence();
        const mine = player.take();
        check(mine.length*2 === event[1].length, () => `${run}: ticho má ${mine.length} zápisů, originál ${event[1].length/2}`);
        mine.forEach((m, i) => check(m[0] === event[1][2*i] && m[1] === event[1][2*i+1],
                                     () => `${run}: ticho, zápis ${i}`));
        break;
      }
      case 'code':
        code = true;
        break;
      case 'stray':
        check(false, () => `${run}: zápisy do AY mimo přehrávač`);
        break;
      case 'step': {
        const record = ref.record(event[1]);
        const range = inGame ? where.game : where.menu;
        range[0] = Math.min(range[0], event[2]);
        range[1] = Math.max(range[1], event[2]);
        seen.steps++;
        player.busy = 1;
        player.step();
        compareWrites(run, `krok ${event[1]}`, player.take(), record);
        addresses.forEach((address, i) => {
          const mine = player.rb(address), want = record[28+i];
          check(mine === want, () => `${run} krok ${event[1]}: ${hex(address, 4)} mám ${hex(mine)}, originál ${hex(want)}`);
        });
        check((player.busy === 0) === code, () => `${run} krok ${event[1]}: volání $C8BE mám ${player.busy === 0}, originál ${code}`);
        code = false;
        break;
      }
    }
  }
  check(player.strayReads === 0, () => `${run}: ${player.strayReads} čtení mimo data/music.json`);
  romTop = Math.max(romTop, player.romTop);
  console.log(`${run.padEnd(6)} přehrávač: ${String(meta.steps).padStart(6)} kroků  ${String(checks-c0).padStart(9)} kontrol, ${diffs-d0} rozdílů`);
}

/** Po kolika krocích se skladba opakuje: první návrat stavu přehrávače. */
function loopOf(ref, first) {
  const at = new Map();
  for (let i = first; i < ref.meta.steps; i++) {
    const key = ref.record(i).toString('latin1');
    if (at.has(key)) {
      const from = at.get(key), length = i-from;
      // a že se od té chvíle opakuje všechno, co záznam ještě má
      let same = true;
      for (let j = i; j < ref.meta.steps && same; j++) {
        same = ref.record(j).equals(ref.record(j-length));
      }
      if (same) { return {from: from-first, length}; }
    }
    at.set(key, i);
  }
  return null;
}

/** 2. zvuk hry: worker → `AyPlayer.pass` proti krokům originálu ve hře. */
function matchGame(run, ref) {
  if (!fs.existsSync(path.join(ROOT, 'build/ref/rules_'+run+'.json'))) {
    return;
  }
  const c0 = checks, d0 = diffs;
  // události po snímcích záznamu: `latch` za krokem patří k dalšímu snímku
  const frames = [];
  let current = null, pending = [], inGame = false;
  for (const event of ref.meta.events) {
    if (event[0] === 'game') { inGame = true; continue; }
    if (!inGame) { continue; }
    if (event[0] === 'frame') {
      current = {kind: event[1], latch: pending, request: null, step: null, done: null, starts: 0};
      pending = [];
      frames.push(current);
      // snímek `over` je poslední: za ním už hraje hudba konce hry
      if (event[1] === 'over') { inGame = false; }
    } else if (event[0] === 'latch') {
      pending.push(event[1]);
    } else if (current) {
      if (event[0] === 'request') { current.request = event; }
      if (event[0] === 'step') { current.step = event[1]; }
      if (event[0] === 'done') { current.done = event[1]; }
      if (event[0] === 'init') { current.starts++; }
    }
    if (event[0] === 'menu') { inGame = false; }
  }
  const player = new AyPlayer(music, fullRom);
  watchCommands(player);
  const stats = newStats();
  let count = 0;
  const result = matchRun('rules', run, stats, {quiet: true, onFrame: (state, message, meta, k, kind) => {
    count++;
    const want = frames[k];
    if (!check(!!want && want.kind === kind, () => `${run} snímek ${k}: záznam zvuku má ${want ? want.kind : 'nic'}, pravidla ${kind}`)) {
      return;
    }
    if (kind === 'over' || !message || message.id !== 'frame') {
      return;
    }
    const mineLatch = message.latch === null || message.latch === undefined ? [] : [message.latch];
    check(JSON.stringify(mineLatch) === JSON.stringify(want.latch),
          () => `${run} snímek ${k} (${kind}): závoru hra píše ${JSON.stringify(want.latch)}, worker ${JSON.stringify(mineLatch)}`);
    if (mineLatch.length) { player.latch = mineLatch[0]; }
    check(message.sound === (want.step !== null), () => `${run} snímek ${k} (${kind}): krok zvuku originál ${want.step !== null}, worker ${message.sound}`);
    if (!message.sound || want.step === null || !want.request) {
      return;
    }
    check(message.effect === want.request[1], () => `${run} snímek ${k}: efekt mám ${hex(message.effect)}, originál ${hex(want.request[1])}`);
    check(player.latch === want.request[2], () => `${run} snímek ${k}: závora před krokem mám ${hex(player.latch)}, originál ${hex(want.request[2])}`);
    const before = player.latch;
    const starts = player.start.bind(player);
    let started = 0;
    player.start = (n) => { started++; seen.effects.add(message.effect); return starts(n); };
    player.pass(message.effect);
    player.start = starts;
    if (message.effect !== AyPlayer.NO_EFFECT && !started) { seen.held++; }
    if (before && !player.latch) { seen.ended++; }
    check(started === want.starts, () => `${run} snímek ${k}: start efektu mám ${started}, originál ${want.starts}`);
    compareWrites(run, `snímek ${k} (${kind})`, player.take(), ref.record(want.step));
    check(player.busy === want.done, () => `${run} snímek ${k}: ($FFFD) po kroku mám ${hex(player.busy)}, originál ${hex(want.done)}`);
  }});
  if (!result) {
    missing++;
    return;
  }
  // (pravidla měří `matchrules`; tady jen, že přehrání sedělo, jinak by zvuk neměl o co se opřít)
  check(result.diffs === 0, () => `${run}: přehrání pravidel má ${result.diffs} rozdílů (tools/matchrules.mjs)`);
  check(count === frames.length, () => `${run}: snímků pravidel ${count}, záznam zvuku ${frames.length}`);
  check(player.strayReads === 0, () => `${run}: ${player.strayReads} čtení mimo data/music.json`);
  romTop = Math.max(romTop, player.romTop);
  console.log(`${run.padEnd(6)} hra:       ${String(count).padStart(6)} snímků ${String(checks-c0).padStart(9)} kontrol, ${diffs-d0} rozdílů`);
}

for (const run of only.length ? only : RUNS) {
  const ref = load(run);
  if (!ref) { continue; }
  matchPlayer(run, ref);
  matchGame(run, ref);
  if (run === 'menu' || run === 'over') {
    // kroky skladby: v `over` až od startu hudby konce hry
    let first = 0;
    if (run === 'over') {
      let afterOver = false;
      for (const event of ref.meta.events) {
        if (event[0] === 'over') { afterOver = true; }
        if (afterOver && event[0] === 'step') { first = event[1]; break; }
      }
    }
    loops[run] = {loop: loopOf(ref, first), steps: ref.meta.steps-first};
  }
}

// 3. kam až přehrávač čte ROM: každá hlavička sama, 20 000 kroků, s celou
// ROM stroje – a `rom` v datech musí být právě ty bajty
if (!only.length) {
  const c0 = checks, d0 = diffs;
  const dataRom = music.rom ? Buffer.from(music.rom, 'base64') : Buffer.alloc(0);
  let top = 0;
  for (let n = 0; n < music.count; n++) {
    const player = new AyPlayer(music, machineRom);
    player.start(n);
    for (let i = 0; i < 20000; i++) { player.step(); }
    player.take();
    top = Math.max(top, player.romTop);
    check(player.strayReads === 0, () => `hlavička ${n}: ${player.strayReads} čtení mimo data/music.json`);
  }
  check(dataRom.length === top, () => `data/music.json má ${dataRom.length} bajtů ROM, přehrávač čte ${top} (tools/dumpmusic.py: ROM_TOP = ${hex(top-1, 4)})`);
  for (let a = 0; a < Math.min(top, dataRom.length); a++) {
    check(dataRom[a] === machineRom[a], () => `ROM ${hex(a, 4)}: data ${hex(dataRom[a])}, stroj ${hex(machineRom[a])}`);
  }
  romTop = Math.max(romTop, top);
  console.log(`ROM    každá hlavička sama 20 000 kroků: čte $0000–${hex(top-1, 4)}`.padEnd(40)+` ${String(checks-c0).padStart(9)} kontrol, ${diffs-d0} rozdílů`);
}

const list = (set) => [...set].sort((a, b) => a-b);
console.log(`pokrytí: kroků ${seen.steps}, ticho ${seen.silences}× | hlavičky ${list(seen.headers).join(' ')} z 0–${music.count-1}`
  + ` | příkazy stop ${list(seen.commands).map((n) => hex(0x80 | n)).join(' ')}`
  + ` | efekty hry ${list(seen.effects).map((e) => hex(e)).join(' ')}; zadržených závorou ${seen.held}, dohraných do konce ${seen.ended}`);
const span = (r) => r[0] === Infinity ? '–' : `T ${r[0]}–${r[1]}`;
console.log(`ROM: přehrávač čte bajty $0000–${hex(Math.max(0, romTop-1), 4)}` + (fullRom ? ' (celá ROM stroje, --rom)' : ` z ${music.rom ? Buffer.from(music.rom, 'base64').length : 0} v datech`));
console.log(`krok ve snímku stroje: menu ${span(where.menu)}, hra ${span(where.game)}`);
for (const run of Object.keys(loops)) {
  const {loop, steps} = loops[run];
  console.log(`${run}: ${steps} kroků skladby, ` + (loop
    ? `opakuje se od kroku ${loop.from} po ${loop.length} krocích (${(loop.length/50.02).toFixed(1)} s)`
    : 'v záznamu se neopakuje'));
}
console.log(`matchsound: ${checks} kontrol, **${diffs} rozdílů**`);
process.exit(diffs || missing ? 1 : 0);
