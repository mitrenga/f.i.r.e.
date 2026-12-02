#!/usr/bin/env node
/**
 * Menu originálu složené **kódem, který jde do prohlížeče**, proti videopaměti
 * běžícího originálu, bajt po bajtu a přerušení po přerušení.
 *
 *   ./tools/mksnapshot.sh && ./tools/dumpscreen.py && ./tools/tracemenu.py && ./tools/matchscreen.mjs [--verbose]
 *
 * `app/screenComposer.js` složí z `data/screen.json` obrazovku menu (panel
 * rozbalený převodem `$68B6`, smazání `$EC3D`, logo `$EBA7`, texty `$EC70`
 * vlastním fontem `$F5CF`) a pak ji **krokuje obsluhou přerušení** `$EB23`
 * (barvy a bitmapa řádku 16, běžící text). `tools/tracemenu.py` uložil
 * videopaměť originálu na konci každé obsluhy; porovnává se **všech 6912
 * bajtů** po každé obsluze, od které je menu celé.
 *
 * ★ Běžící text se měří s **textem originálu** (z paměti, `build/ref/menu.json`),
 * ne s textem v `data/screen.json`: z toho je vystřižená tehdejší adresa
 * a telefon autora (`ZADANI.md` §10, `tools/dumpscreen.py`). Že se data liší
 * jen tím výstřižkem, je kontrola navíc.
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
await import(path.join(ROOT, 'app/svision/tools/nodeEnv.mjs'));
const { ScreenComposer } = await import(path.join(ROOT, 'app/screenComposer.js'));

const verbose = process.argv.includes('--verbose');
// ★ co `tools/dumpscreen.py` z běžícího textu vystřihuje (poloha – údaj sám tu není)
const ADDRESS_AT = 135, ADDRESS_LEN = 63;

let checks = 0, diffs = 0;

function where(offset) {
  if (offset >= 0x1800) {
    const cell = offset-0x1800;
    return `atribut řádek ${cell >> 5} sloupec ${cell & 31}`;
  }
  const row = ((offset >> 11) << 3) | ((offset >> 5) & 7);
  return `bitmapa řádek ${row} linka ${(offset >> 8) & 7} sloupec ${offset & 31}`;
}

function main() {
  const data = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/screen.json'), 'utf8'));
  const meta = JSON.parse(fs.readFileSync(path.join(ROOT, 'build/ref/menu.json'), 'utf8'));
  const ref = fs.readFileSync(path.join(ROOT, 'build/ref/menu.bin'));

  // --- data: the scrolling text is the original's, less the address
  checks++;
  const expected = data.scroll.address ? meta.text : meta.text.slice(0, ADDRESS_AT)+meta.text.slice(ADDRESS_AT+ADDRESS_LEN);
  if (data.scroll.text !== expected) {
    diffs++;
    console.log('data/screen.json: běžící text není text originálu (bez adresy)');
  }
  checks++;
  if (data.scroll.phase !== meta.startPhase) {
    diffs++;
    console.log(`data/screen.json: fáze ${data.scroll.phase}, originál ${meta.startPhase}`);
  }
  console.log(`data/screen.json proti paměti originálu (text, fáze)       2 kontroly, ${diffs} rozdílů`);

  // --- the menu, interrupt by interrupt
  const composer = new ScreenComposer(data);
  const screen = ScreenComposer.newScreen();
  const scroll = composer.menu(screen);
  scroll.text = meta.text;
  let shown = 0, frames = 0, bad = 0;
  const d0 = diffs, c0 = checks;
  for (let k = 1; k <= meta.count; k++) {
    composer.menuInterrupt(screen, scroll);
    if (k < meta.first) {
      continue;
    }
    frames++;
    const want = ref.subarray((k-1)*6912, k*6912);
    let frameDiffs = 0;
    for (let i = 0; i < 6912; i++) {
      checks++;
      if (screen[i] !== want[i]) {
        diffs++;
        frameDiffs++;
        if (verbose && shown < 40) {
          shown++;
          console.log(`  obsluha ${k}: ${where(i)}  mám $${screen[i].toString(16)} originál $${want[i].toString(16)}`);
        }
      }
    }
    if (frameDiffs) {
      bad++;
    }
    // the state of the message: the counter and how far the text got
    checks += 2;
    const [phase, pointer] = meta.states[k-1];
    if (scroll.phase !== phase) { diffs++; }
    if (scroll.pointer !== pointer-0x7060) { diffs++; }
  }
  console.log(`menu po obsluhách ${meta.first}–${meta.count} (${frames} obrazovek × 6912 B + stav textu)  `
              + `${checks-c0} kontrol, ${diffs-d0} rozdílů` + (bad ? ` v ${bad} obrazovkách` : ''));
  console.log(`matchscreen: ${checks} kontrol, **${diffs} rozdílů**`);
  process.exit(diffs ? 1 : 0);
}

main();
