#!/usr/bin/env node
/**
 * Akceptace M5: nepřátelé z `app/gameWorker.js` proti originálu druh po
 * druhu a v místech, kam běžná hra nedojde – a výpis pokrytí.
 *
 *   ./tools/dumplevels.py && ./tools/traceentities.py --jobs 6 && ./tools/matchentities.mjs [běh…] [--verbose] [--blocks]
 *
 * `tools/traceentities.py` pouští originál celý a bez záplat kódu ze
 * záplatovaných startů (vlastní skript úrovní na místě skriptu originálu,
 * výbava před prvním průchodem, cheat, pozdější úroveň) – popis běhů je
 * v jeho hlavičce. Měří se totéž co v `matchrules.mjs` (M4) a týmž kódem
 * (`tools/ruleslib.mjs`): proměnné hry na adresách originálu po každém
 * průchodu včetně stránky nepřátel a jejich střel, kreslicí operace každého
 * snímku, čtení mimo data pravidel.
 *
 * Pokrytí:
 * - **bloky kódu** `$EE64`–`$F318` originálu: které instrukce běhy provedly
 *   (z háčku před každou instrukcí), neprovedené vypsané po blocích
 *   (`--blocks` vypíše i jejich instrukce)
 * - **příkazy drah**: které bajty drah worker přečetl – po příkazech
 *   (krok, skok `$80`, střela `$81`, efekt `$82`, zápis `$83`) proti všem
 *   příkazům, které v datech drah jsou
 * - **druhy**: který zničitelný druh padl střelou a který laserem a za
 *   kolik bodů; který nezničitelný zabil loď
 * - místa mimo dosah: druhy 16–18 za 65 280 bodů, osmá střela nepřítele,
 *   desátý nepřítel, zásah pod štítem, čtvrtý boss a druhé kolo na 128K
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const { ROOT, hex } = await import(path.join(HERE, 'workerlib.mjs'));
const { levels, newStats, matchRun } = await import(path.join(HERE, 'ruleslib.mjs'));

const codePath = path.join(ROOT, 'build/ref/entities_code.json');
if (!fs.existsSync(codePath)) {
  console.log('chybí build/ref/entities_code.json (tools/traceentities.py)');
  process.exit(1);
}
const code = JSON.parse(fs.readFileSync(codePath, 'utf8'));
const RUNS = code.runs;
const verbose = process.argv.includes('--verbose');
const showBlocks = process.argv.includes('--blocks');
const only = process.argv.slice(2).filter((a) => RUNS.includes(a));
const stats = newStats();

// data pravidel originálu (dráhy se čtou odsud; vlastní skript úrovní
// přepisuje jen skript, ne dráhy)
const data = Buffer.from(levels.bytes, 'base64');
const byteAt = (address) => data[address-levels.base];
const wordAt = (address) => byteAt(address) | (byteAt(address+1) << 8);
const recordOf = (kind) => wordAt(levels.types+2*(kind-1));
const KINDS = Array.from({length: levels.typeCount}, (_, i) => i+1);
const pointsOf = (kind) => wordAt(recordOf(kind)+3);
const records = new Set(KINDS.map(recordOf));

// ------------------------------------------------------------- co se stalo
const pcs = new Set();
const read = new Set();
const kills = new Map();        // druh → {shot, laser, points: Set}
const killers = new Set();      // druhy, které zabily loď (zásah bez štítu a bez cheatu)
const touched = new Set();      // druhy, které se lodi dotkly
let current = null, eighth = 0, shielded = 0, pickedUp = 0, round2 = 0, boss4 = 0, bulletHits = 0;
const groups = new Map();

function onWorker(worker, meta) {
  const sandbox = worker.sandbox;
  const {levelByte, newEnemy, enemyStep, addScore, enemyShoots, hitShip, collectBonus, bulletsStep} = sandbox;
  let killed = null, inBullets = false;
  sandbox.levelByte = (address) => { read.add(address & 0xFFFF); return levelByte(address); };
  sandbox.newEnemy = (kind, line, column) => {
    const result = newEnemy(kind, line, column);
    const enemies = sandbox.state.enemies;
    enemies[enemies.length-1].kind = kind;
    return result;
  };
  sandbox.addScore = (points) => { killed = points; return addScore(points); };
  sandbox.enemyShoots = (enemy, address, kind) => {
    if (sandbox.state.bullets.length === 7) { eighth++; }
    return enemyShoots(enemy, address, kind);
  };
  sandbox.hitShip = () => {
    const s = sandbox.state;
    if (s.shield) { shielded++; }
    if (inBullets) { bulletHits++; }
    if (current && !inBullets) {
      touched.add(current.kind);
      if (!s.shield && !s.immortal) { killers.add(current.kind); }
    }
    return hitShip();
  };
  sandbox.collectBonus = () => { pickedUp++; return collectBonus(); };
  sandbox.bulletsStep = () => { inBullets = true; try { return bulletsStep(); } finally { inBullets = false; } };
  sandbox.enemyStep = (enemy) => {
    const s = sandbox.state;
    const boss = s.boss, shots = s.shots.length;
    current = enemy;
    killed = null;
    const result = enemyStep(enemy);
    if (killed !== null && !boss) {
      const kind = enemy.kind;
      if (!kills.has(kind)) { kills.set(kind, {shot: 0, laser: 0, points: new Set()}); }
      const entry = kills.get(kind);
      entry[sandbox.state.shots.length < shots ? 'shot' : 'laser']++;
      entry.points.add(killed);
    }
    current = null;
    return result;
  };
}

function onPass(state, message, meta) {
  if (meta.run === 'boss4') {
    // druhé kolo: boss úrovně 4 padl a skript jde od začátku
    if (state.checkpoint === levels.script && !state.boss) { round2++; }
  }
}

// ------------------------------------------------------------------- běhy
for (const run of only.length ? only : RUNS) {
  const bossesBefore = stats.bosses;
  const result = matchRun('entities', run, stats, {verbose, quiet: !verbose, onWorker, onPass});
  if (!result) {
    continue;
  }
  result.meta.pcs.forEach((pc) => pcs.add(pc));
  if (run === 'boss4') { boss4 = stats.bosses-bossesBefore; }
  const group = run.replace(/\d+$/, '');
  const g = groups.get(group) || {runs: 0, frames: 0, checks: 0, diffs: 0, ends: {}};
  g.runs++;
  g.frames += result.meta.count;
  g.checks += result.checks;
  g.diffs += result.diffs;
  const end = result.meta.end || 'počet snímků';
  g.ends[end] = (g.ends[end] || 0)+1;
  groups.set(group, g);
}
const endName = {over: 'konec hry', menu: 'skok do menu', game: 'další hra'};
for (const [group, g] of groups) {
  console.log(`${group.padEnd(7)} ${String(g.runs).padStart(3)} běhů ${String(g.frames).padStart(7)} snímků  ${String(g.checks).padStart(9)} kontrol, ${g.diffs} rozdílů`
              + `  (konec: ${Object.keys(g.ends).map((e) => (endName[e] || e)+' '+g.ends[e]).join(', ')})`);
}

// ---------------------------------------------------------------- pokrytí
const list = (values) => [...values].sort((a, b) => a-b).join(' ') || '–';
const full = !only.length;

// bloky kódu
const missingCode = code.code.filter(([address]) => !pcs.has(address));
const blocks = [];
code.code.forEach(([address, text], i) => {
  if (pcs.has(address)) {
    return;
  }
  const last = blocks[blocks.length-1];
  if (last && last.to === i-1) {
    last.to = i;
    last.lines.push([address, text]);
  } else {
    blocks.push({from: i, to: i, lines: [[address, text]]});
  }
});
console.log(`kód ${hex(code.range[0], 4)}–${hex(code.range[1], 4)}: provedeno ${code.code.length-missingCode.length} z ${code.code.length} instrukcí`
            + `, neprovedených bloků ${blocks.length}`);
blocks.forEach((block) => {
  const [first] = block.lines;
  const lastLine = block.lines[block.lines.length-1];
  console.log(`  ${hex(first[0], 4)}–${hex(lastLine[0], 4)}  ${block.lines.length} instr.  ${first[1]}${block.lines.length > 1 ? ' … '+lastLine[1] : ''}`);
  if (showBlocks) {
    block.lines.forEach(([address, text]) => console.log(`      ${hex(address, 4)} ${text}`));
  }
});

// příkazy drah: všechny, které v datech jsou (po skocích; dráha bez smyčky
// končí tam, kde začíná záznam dalšího druhu), a ty, které worker přečetl
const NAMES = {0x80: 'skok', 0x81: 'střela', 0x82: 'efekt', 0x83: 'zápis'};
const SIZES = {0x80: 3, 0x81: 4, 0x82: 2, 0x83: 3};
const commands = new Map();     // adresa → {name, kinds: Set}
for (const kind of KINDS) {
  let address = recordOf(kind)+5;
  const seen = new Set();
  while (!seen.has(address) && !(records.has(address) && address !== recordOf(kind)+5)
         && address >= levels.base && address < levels.script) {
    seen.add(address);
    const c = byteAt(address);
    if (!commands.has(address)) { commands.set(address, {name: NAMES[c] || 'krok', kinds: new Set()}); }
    commands.get(address).kinds.add(kind);
    address = c === 0x80 ? wordAt(address+1) : address+(SIZES[c] || 3);
  }
}
const byName = {};
const unread = [];
for (const [address, command] of commands) {
  const entry = byName[command.name] = byName[command.name] || [0, 0];
  entry[1]++;
  if (read.has(address)) {
    entry[0]++;
  } else {
    unread.push([address, command]);
  }
}
console.log(`příkazy drah: ${Object.keys(byName).map((n) => `${n} ${byName[n][0]} z ${byName[n][1]}`).join(', ')}`
            + ` – celkem ${commands.size-unread.length} z ${commands.size}`);
unread.sort((a, b) => a[0]-b[0]).forEach(([address, command]) => {
  if (verbose || showBlocks) {
    console.log(`  nepřečtený ${command.name} ${hex(address, 4)} (druhy ${list(command.kinds)})`);
  }
});
if (unread.length && !(verbose || showBlocks)) {
  const unreadKinds = new Set();
  unread.forEach(([, command]) => command.kinds.forEach((k) => unreadKinds.add(k)));
  console.log(`  nepřečtených ${unread.length} (druhy ${list(unreadKinds)}; --blocks je vypíše)`);
}

// druhy
const destructible = KINDS.filter((k) => pointsOf(k) !== 0xFFFF);
const late = KINDS.filter((k) => kills.has(k) && pointsOf(k) === 0xFFFF);
const shot = destructible.filter((k) => kills.has(k) && kills.get(k).shot);
const lasered = destructible.filter((k) => kills.has(k) && kills.get(k).laser);
const wrongPoints = destructible.filter((k) => kills.has(k) && ![...kills.get(k).points].every((p) => p === pointsOf(k)));
console.log(`druhy: vytvořeno ${stats.seen.kinds.size} z ${levels.typeCount} | zničitelných ${destructible.length}:`
            + ` střelou padlo ${shot.length} (chybí ${list(destructible.filter((k) => !shot.includes(k)))}),`
            + ` laserem ${lasered.length} (chybí ${list(destructible.filter((k) => !lasered.includes(k)))})`
            + ` | body mimo tabulku: ${list(wrongPoints)}`);
console.log(`  po zápisu dráhy do bodů (65 280): ${late.map((k) => `${k} za ${list(kills.get(k).points)} (střelou ${kills.get(k).shot}×, laserem ${kills.get(k).laser}×)`).join(', ') || '–'}`);
console.log(`  loď zabily druhy ${list(killers)} | dotkly se jí ${list(touched)}`);
console.log(`místa mimo dosah: osmá střela nepřítele nevystřelena ${eighth}× | desátý nepřítel (skok do menu) ${stats.left}×`
            + ` | zásah pod štítem ${shielded}× | zásah střelou nepřítele ${bulletHits}× | bonus sebrán ${pickedUp}×`
            + ` | boss 4 na 128K ${boss4}×, průchodů druhého kola ${round2}`);
console.log(`celkem: průchodů ${stats.passes} | nepřátel ${stats.created}, naráz až ${stats.maxEnemies} | střel nepřátel ${stats.shotsFired}`
            + ` (druhy ${list(stats.seen.bullets)}), naráz až ${stats.maxBullets} | sestřelů ${stats.kills} | zásahů bosse ${stats.bossHits}`
            + ` | smrtí ${stats.deaths}, konců hry ${stats.overs} | zásahů pod cheatem ${stats.cheated}`);
console.log(`efekty: ${[...stats.seen.effects].sort((a, b) => a-b).map((e) => hex(e)).join(' ')}`);

// co má úplný běh doložit
let open = 0;
if (full) {
  const want = [
    [stats.seen.kinds.size === levels.typeCount, 'všechny druhy vytvořené'],
    [shot.length === destructible.length, 'každý zničitelný druh sestřelen střelou'],
    [lasered.length === destructible.length, 'každý zničitelný druh sestřelen laserem'],
    [wrongPoints.length === 0, 'body podle tabulky'],
    [[16, 17, 18].every((k) => kills.has(k) && kills.get(k).points.has(0xFF00)), 'druhy 16–18 za 65 280 bodů'],
    [eighth > 0, 'osmá střela nepřítele'],
    [stats.left > 0, 'desátý nepřítel'],
    [shielded > 0, 'zásah pod štítem'],
    [boss4 > 0 && round2 > 0, 'čtvrtý boss a druhé kolo na 128K'],
  ];
  want.filter(([ok]) => !ok).forEach(([, what]) => { open++; console.log(`NEDOLOŽENO: ${what}`); });
}
console.log(`matchentities: ${stats.checks} kontrol, **${stats.diffs} rozdílů**${full ? `, nedoložených míst ${open}` : ''}`);
process.exit(stats.diffs || stats.missing || open ? 1 : 0);
