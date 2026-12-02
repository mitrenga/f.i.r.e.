#!/usr/bin/env node
/**
 * Sprity **kódem, který jde do prohlížeče**, proti kreslicí rutině originálu,
 * bajt po bajtu.
 *
 *   ./tools/dumpsprites.py && ./tools/tracesprites.py && ./tools/matchsprites.mjs [--verbose]
 *
 * `tools/tracesprites.py` zavolal v simulátoru rutiny originálu `$F913`
 * a `$FA88` pro každý kus každého spritu (82 velkých × 4, 7 malých × 4), pro
 * mřížku okrajových poloh (spodek plochy, linky mimo obraz, přetočení
 * tabulky adres, sloupce přes okraj řádku) a pro plné seznamy objektů přes
 * sebe. `app/playfieldRenderer.js` nakreslí totéž z `data/sprites.json`;
 * porovnává se **celá bitmapa** (6144 B) každého případu.
 *
 * K tomu kontrola, že hra nekreslí nic, co v datech není: nejvyšší čísla
 * spritů ze všech záznamů her (`tools/tracegame.py`) se musí vejít do počtu
 * spritů v datech.
 */
import fs from 'node:fs';
import path from 'node:path';
import { ROOT, RUNS, ScreenComposer, json, newRenderer, where } from './gamelib.mjs';

const verbose = process.argv.includes('--verbose');
let checks = 0, diffs = 0, shown = 0;

const data = json('data/sprites.json');
const renderer = newRenderer();
const meta = json('build/ref/sprites.json');
const ref = fs.readFileSync(path.join(ROOT, 'build/ref/sprites.bin'));

let bad = 0;
for (let k = 0; k < meta.count; k++) {
  const [big, small] = meta.cases[k];
  const screen = ScreenComposer.newScreen();
  renderer.sprites(screen, big, small);
  const want = ref.subarray(k*6144, (k+1)*6144);
  let caseDiffs = 0;
  for (let i = 0; i < 6144; i++) {
    checks++;
    if (screen[i] !== want[i]) {
      diffs++;
      caseDiffs++;
      if (verbose && shown < 40) {
        shown++;
        console.log(`  případ ${k} ${JSON.stringify(meta.cases[k])}: ${where(i)}  mám $${screen[i].toString(16)} originál $${want[i].toString(16)}`);
      }
    }
  }
  if (caseDiffs) {
    bad++;
  }
}
console.log(`kreslicí rutina $FA88: ${meta.count} případů × 6144 B  ${checks} kontrol, ${diffs} rozdílů`
            + (bad ? ` v ${bad} případech` : ''));

// --- what the games draw is in the data
let games = 0;
for (const run of RUNS) {
  const file = path.join(ROOT, 'build/ref/game_'+run+'.json');
  if (!fs.existsSync(file)) {
    continue;
  }
  games++;
  const game = JSON.parse(fs.readFileSync(file, 'utf8'));
  checks += 2;
  if (game.maxBig > data.big.count) {
    diffs++;
    console.log(`${run}: hra kreslí velký sprite ${game.maxBig}, data mají ${data.big.count}`);
  }
  if (game.maxSmall > data.small.count) {
    diffs++;
    console.log(`${run}: hra kreslí malý sprite ${game.maxSmall}, data mají ${data.small.count}`);
  }
}
console.log(`čísla spritů v ${games} záznamech her proti počtu v datech  ${games*2} kontrol`);
console.log(`matchsprites: ${checks} kontrol, **${diffs} rozdílů**`);
process.exit(diffs ? 1 : 0);
