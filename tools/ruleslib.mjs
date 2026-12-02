/**
 * Společné pro `matchrules.mjs` (M4) a `matchentities.mjs` (M5): jeden záznam
 * celé hry originálu (`build/ref/<předpona>_<běh>.{bin,json}`) přehraný proti
 * `app/gameWorker.js` průchod po průchodu – proměnné hry na adresách
 * originálu, kreslicí operace každého snímku a čtení dat pravidel mimo
 * `data/levels.json`. Popis měření je v hlavičce `matchrules.mjs`.
 *
 * Záplaty startu ze záznamu (`meta.patch`), vždycky jen na **datech**:
 * - `poke` – [[adresa, [bajty…]], …] přepsané v datech pravidel (vlastní
 *   skript úrovní); worker dostane `levels` s týmiž bajty
 * - výbava a životy zapsané před prvním průchodem – worker si je, stejně
 *   jako zbytky po dřívější hře, vezme z prvního snímku záznamu
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const { ROOT, newWorker, memoryOf, rulesMemoryOf, hex } = await import(path.join(HERE, 'workerlib.mjs'));

export const global = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/global.json'), 'utf8'));
export const levels = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/levels.json'), 'utf8'));

/** Počitadla pokrytí přes všechny běhy. */
export function newStats() {
  return {checks: 0, diffs: 0, shown: 0, missing: 0,
          seen: {kinds: new Set(), bullets: new Set(), levels: new Set(), effects: new Set(), messages: new Set()},
          maxEnemies: 0, maxBullets: 0, kills: 0, bossHits: 0, bosses: 0, bonuses: 0, deaths: 0, overs: 0,
          cheated: 0, passes: 0, created: 0, shotsFired: 0, bestScore: 0, left: 0};
}

/** `data/levels.json` s bajty přepsanými podle `poke` záznamu. */
function levelsFor(meta) {
  const poke = meta.patch && meta.patch.poke;
  if (!poke || !poke.length) {
    return levels;
  }
  const data = Buffer.from(levels.bytes, 'base64');
  for (const [address, bytes] of poke) {
    bytes.forEach((value, i) => {
      const offset = address+i-levels.base;
      if (offset < 0 || offset >= data.length) {
        throw new Error(`záplata ${hex(address+i, 4)} je mimo data pravidel`);
      }
      data[offset] = value;
    });
  }
  return Object.assign({}, levels, {bytes: data.toString('base64')});
}

/**
 * Přehraje jeden záznam proti workeru.
 * @param {string} prefix - `rules` nebo `entities`
 * @param {string} run - jméno běhu
 * @param {Object} stats - `newStats()`, doplní se
 * @param {Object} [options] - `verbose`; `quiet` (řádek běhu se nevypíše);
 * `onWorker(worker, meta)` hned po vzniku workeru (měření si dosadí funkce);
 * `onPass(state, message, meta, k)` po každém snímku `pass`;
 * `onFrame(state, message, meta, k, kind)` po každém snímku záznamu
 * @returns {Object|null} {meta, checks, diffs, score, over, state} nebo
 * null, když záznam chybí
 */
export function matchRun(prefix, run, stats, options = {}) {
  const verbose = !!options.verbose;
  const seen = stats.seen;
  const base = path.join(ROOT, 'build/ref/'+prefix+'_'+run);
  if (!fs.existsSync(base+'.json')) {
    stats.missing++;
    console.log(`${run}: chybí build/ref/${prefix}_${run}.json (tools/trace${prefix}.py)`);
    return null;
  }
  const meta = JSON.parse(fs.readFileSync(base+'.json', 'utf8'));
  const ref = fs.readFileSync(base+'.bin');
  const rom = new Uint8Array(fs.readFileSync(path.join(ROOT, `build/ref/rules_rom${meta.machine}.bin`)));
  const offsetOf = new Map();
  let offset = 0;
  for (const [from, to] of meta.ranges) {
    for (let a = from; a <= to; a++) {
      offsetOf.set(a, offset++);
    }
  }
  const at = (k, address) => ref[k*meta.size+offsetOf.get(address)];
  let c = 0, d = 0, bad = 0;

  const runLevels = levelsFor(meta);
  const worker = newWorker();
  const sandbox = worker.sandbox;
  if (options.onWorker) { options.onWorker(worker, meta); }
  // pokrytí: co hra vytvořila a co se stalo
  const newEnemy = sandbox.newEnemy, enemyShoots = sandbox.enemyShoots, collectBonus = sandbox.collectBonus;
  sandbox.newEnemy = (kind, line, column) => { seen.kinds.add(kind); stats.created++; return newEnemy(kind, line, column); };
  sandbox.enemyShoots = (enemy, address, kind) => {
    const before = sandbox.state.bullets.length;
    const next = enemyShoots(enemy, address, kind);
    if (sandbox.state.bullets.length > before) { seen.bullets.add(kind); stats.shotsFired++; }
    return next;
  };
  sandbox.collectBonus = () => { stats.bonuses++; return collectBonus(); };
  worker.send({id: 'init', session: 1,
               initData: {headless: true, lives: global.lives, seed: meta.seed, pointer: meta.pointer, rom: rom,
                          messages: global.messages, levels: runLevels,
                          start: meta.start || undefined, immortal: !!(meta.patch && meta.patch.cheat)}});
  let out = worker.take();
  // ★ zbytky po dřívější hře (hlavička)
  {
    const s = sandbox.state;
    s.latch = at(0, 0xF732);
    s.blink = at(0, 0xFFFE);
    s.colour = at(0, 0xFB6A);
    s.message.colour = at(0, 0xF680);
    s.bossHits = at(0, 0xEF6B);
    s.bossNext = at(0, 0xEF6C) | (at(0, 0xEF6D) << 8);
    // ★ záplaty startu: životy a výbava zapsané před prvním průchodem
    s.lives = at(0, 0xEDDD);
    s.speed = at(0, 0xF7B6);
    s.multi = at(0, 0xF540);
    s.laser = at(0, 0xF53E);
    s.shield = at(0, 0xF388);
    s.cursor = at(0, 0xF387);
    // první snímek už barvu plochy nakreslil
    out[0].ops.forEach((op) => { if (op[0] === 'attributes') { op[1] = s.colour; } });
  }
  let over = false, score = 0;

  for (let k = 0; k < meta.count; k++) {
    const [kind, keys, passNo] = meta.frames[k];
    const before = sandbox.state;
    const wasBoss = before.boss, hitsBefore = before.bossHits;
    if (k > 0) {
      if (kind === 'pass') {
        worker.send({id: 'controls', left: !!(keys & 0x20), right: !!(keys & 0x10), up: !!(keys & 0x08),
                     down: !!(keys & 0x04), fire: !!(keys & 0x02), select: !!(keys & 0x01)});
      }
      worker.send({id: 'tick'});
      out = worker.take();
    }
    const state = sandbox.state;
    const message = out[out.length-1];
    let frameDiffs = 0;
    const fail = (what) => {
      d++;
      frameDiffs++;
      if (verbose && stats.shown < 60) {
        stats.shown++;
        console.log(`  ${run} snímek ${k} (${kind}, průchod ${passNo}): ${what}`);
      }
    };
    c++;
    if (kind === 'over') {
      over = true;
      stats.overs++;
      if (!message || message.id !== 'gameOver' || message.left) {
        fail('worker neohlásil konec hry');
      }
    } else if (!message || message.id !== 'frame' || out.length !== 1) {
      fail('worker neposlal právě jeden snímek');
    } else {
      const names = message.ops.map((op) => op[0]).join(' ');
      const want = {life: /^(start score )?attributes laser$/,
                    pass: /^clear stars sprites message (ground )?bonuses (score )*attributes laser$/,
                    death: /^(clear stars sprites )?attributes message$/}[kind];
      if (!want.test(names)) {
        fail(`operace snímku „${names}"`);
      }
    }
    if (kind !== 'over' && message && message.id === 'frame' && (k < meta.ops.length || k < meta.count-1)) {
      const [opsKind, allOps] = meta.ops[k] || ['', []];
      // pauza originálu tiskne do plochy; remake má panel aplikace
      const wantOps = allOps.filter((op) => op[0] !== 'print');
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
        });
      }
    }
    const mine = rulesMemoryOf(state, memoryOf(state, kind, message && message.id === 'frame' ? message : null));
    for (const [address, [value, what]] of mine) {
      if (!offsetOf.has(address)) {
        throw new Error(`adresa ${hex(address, 4)} není v záznamu`);
      }
      const want = at(k, address);
      c++;
      if (value !== want) {
        fail(`${hex(address, 4)} ${what}: mám ${hex(value)}, originál ${hex(want)}`);
      }
    }
    if (frameDiffs) {
      bad++;
    }
    if (options.onFrame) { options.onFrame(state, message, meta, k, kind); }
    // pokrytí
    if (kind === 'pass') {
      stats.passes++;
      stats.maxEnemies = Math.max(stats.maxEnemies, state.enemies.length);
      stats.maxBullets = Math.max(stats.maxBullets, state.bullets.length);
      seen.levels.add(levels.levels.indexOf(state.checkpoint)+1);
      if (message && message.id === 'frame') {
        seen.effects.add(message.effect);
        const scores = message.ops.filter((op) => op[0] === 'score').length;
        if (wasBoss && !state.boss) {
          stats.bosses++;
        } else if (wasBoss) {
          stats.bossHits += (hitsBefore-state.bossHits) & 0xFF;
        } else {
          stats.kills += scores;
        }
      }
      if (state.immortal && state.dead) { stats.cheated++; }
      if (options.onPass) { options.onPass(state, message, meta, k); }
    }
    if (kind === 'death' && k > 0 && meta.frames[k-1][0] !== 'death') { stats.deaths++; }
    seen.messages.add(state.message.text.trim());
    score = state.score;
  }
  // ★ `$EFC0`: běh, který originál ukončil skokem do menu kvůli desátému
  // nepříteli, ukončí další tik workeru zprávou `gameOver` s `left`
  if (meta.end === 'menu' && sandbox.state.enemies.length === 9) {
    stats.left++;
    worker.send({id: 'tick'});
    const leaving = worker.take();
    c++;
    if (leaving.length !== 1 || leaving[0].id !== 'gameOver' || !leaving[0].left) {
      d++;
      console.log(`  ${run}: originál odešel do menu, worker ne`);
    }
  }
  c++;
  if (sandbox.state.strayReads) {
    d++;
    console.log(`  ${run}: ${sandbox.state.strayReads} čtení mimo data/levels.json`);
  }
  stats.bestScore = Math.max(stats.bestScore, score);
  const kinds = {};
  meta.frames.forEach((f) => { kinds[f[0]] = (kinds[f[0]] || 0)+1; });
  if (!options.quiet) console.log(`${run.padEnd(6)} ${String(meta.count).padStart(6)} snímků (${Object.keys(kinds).map((n) => n+' '+kinds[n]).join(', ')})`
              + `${over ? ', konec hry' : ''}, skóre ${score}  ${c} kontrol, ${d} rozdílů` + (bad ? ` v ${bad} snímcích` : ''));
  stats.checks += c;
  stats.diffs += d;
  return {meta, checks: c, diffs: d, score, over, state: sandbox.state};
}
