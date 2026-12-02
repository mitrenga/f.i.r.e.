#!/usr/bin/env node
/**
 * LOAD TAPE: co remake zahraje a nakreslí, proti kazetě a zavaděči ARNOLD.
 *
 *   ./tools/mksnapshot.sh && ./tools/mktape.py && ./tools/traceloader.py && ./tools/matchtape.mjs
 *
 * - `data/tape.json` (`tools/mktape.py`): délky šesti bloků a tři hlavičky
 *   jsou z TZX (`firelib.tzx_blocks()` přes `python3`), časování je ROM
 * - `data/loading.json`: blok `SCREEN` = bajty pásky, stránka `$FC00`
 *   a nápis = paměť zavaděče (`build/ref/loader.json`)
 * - ★ **převod zavaděče** `app/arnoldLoader.js` proti originálu:
 *   - obrazovka s nápisem `FUXOFT PRESENTS...` (`$FEB0`), 6912 B
 *   - **háček odpočtu `$FD3B` volání po volání** přes všechny čtyři bloky,
 *     které zavaděč čte (698 880 + 608 volání): po každém stav `$FC16`–`$FC1E`,
 *     čítač hran `$FC1F` a čtyři buňky rohu s atributy
 *   - **rozbalení obrázku** převodem rutiny z bloku `SCREEN`
 *     (`app/screenUnpacker.js`): pořadí i hodnoty všech 6912 zápisů do
 *     videopaměti, a obrazovka po něm
 *   - obrazovka a stav odpočtu **na konci nahrávání** (čekání stubu na
 *     klávesu) – referenci `tools/traceloader.py` sám porovnal se simulovaným
 *     nahráním pulz po pulzu
 * - je-li `build/loading/` (`tools/traceloading.py`, nahrání pulz po pulzu
 *   snímek po snímku): roh každého snímku během obou bloků musí být stav,
 *   kterým převod prochází, ve stejném pořadí – nebo stav uprostřed kreslení
 *   jedné číslice
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';
import { execFileSync } from 'node:child_process';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
await import(path.join(ROOT, 'app/svision/tools/nodeEnv.mjs'));
const { ArnoldLoader } = await import(path.join(ROOT, 'app/arnoldLoader.js'));
const { ScreenUnpacker } = await import(path.join(ROOT, 'app/screenUnpacker.js'));
const { ZXFonts8x8 } = await import(path.join(ROOT, 'app/svision/js/platform/canvas2D/zx/zxFonts8x8.js'));

const ROM = {pilot: 2168, pulses: {0: 8063, 255: 3223}, sync: [667, 735], zero: 855, one: 1710};
// the cells of the countdown as tools/traceloader.py lists them: four
// columns of eight lines, then the four attributes
const CELLS = [];
for (let col = 0; col < 4; col++) { for (let line = 0; line < 8; line++) { CELLS.push((line << 8) | col); } }
for (let col = 0; col < 4; col++) { CELLS.push(0x1800+col); }

let checks = 0, diffs = 0;
function count(ok) { checks++; if (!ok) { diffs++; } return ok; }
function hex(bytes) { return Buffer.from(bytes).toString('hex'); }
function section(title, c0, d0) {
  console.log(`${title.padEnd(64)} ${String(checks-c0).padStart(8)} kontrol, ${diffs-d0} rozdílů`);
}

function compareScreen(mine, file) {
  const want = fs.readFileSync(path.join(ROOT, 'build/ref', file));
  for (let i = 0; i < 6912; i++) { count(mine[i] === want[i]); }
}

function main() {
  const tape = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/tape.json'), 'utf8'));
  const loading = JSON.parse(fs.readFileSync(path.join(ROOT, 'data/loading.json'), 'utf8'));
  const ref = JSON.parse(fs.readFileSync(path.join(ROOT, 'build/ref/loader.json'), 'utf8'));
  const raw = JSON.parse(execFileSync('python3', ['-c',
    'import sys, json; sys.path.insert(0, "' + HERE + '"); import firelib as L; '
    + 'print(json.dumps([bytes(b["raw"]).hex() for b in L.tzx_blocks()]))'],
    {maxBuffer: 1 << 26})).map((h) => Buffer.from(h, 'hex'));

  // --- data/tape.json
  let c0 = checks, d0 = diffs;
  count(tape.blocks.length === raw.length);
  tape.blocks.forEach((block, i) => {
    count(block.length === raw[i].length);
    count(block.flag === raw[i][0]);
    count(block.pilot === ROM.pilot && block.pilotPulses === ROM.pulses[block.flag]);
    count(block.sync[0] === ROM.sync[0] && block.sync[1] === ROM.sync[1]);
    count(block.zero === ROM.zero && block.one === ROM.one);
    if (block.header) {
      count(block.bytes === hex(raw[i]));
    } else {
      count(block.bytes === undefined);
    }
  });
  section('data/tape.json proti kazetě (délky, časování, hlavičky)', c0, d0);

  // --- data/loading.json
  c0 = checks; d0 = diffs;
  const screenBlock = ScreenUnpacker.base64(loading.screen);
  count(screenBlock.length === raw[3].length);
  for (let i = 0; i < raw[3].length; i++) { count(screenBlock[i] === raw[3][i]); }
  const page = ScreenUnpacker.base64(loading.page);
  const refPage = Buffer.from(ref.page, 'base64');
  count(page.length === 256);
  for (let i = 0; i < 256; i++) { count(page[i] === (i < 0x8A ? refPage[i] : 0)); }
  count(loading.address === tape.blocks[2].param1);
  section('data/loading.json = blok SCREEN a paměť zavaděče', c0, d0);

  // --- the loader's title
  c0 = checks; d0 = diffs;
  const fonts = new ZXFonts8x8({}, false);
  const loader = new ArnoldLoader(loading, (char) => fonts.glyphBytes(char));
  loader.init();
  compareScreen(loader.screen, 'loader_presents.scr');
  section('obrazovka FUXOFT PRESENTS... ($FEB0)', c0, d0);

  // --- the hook, call by call, through the four blocks the loader reads
  const states = [];          // the distinct corners of the bodies, in order
  let shown = 0;
  ref.blocks.forEach((block) => {
    c0 = checks; d0 = diffs;
    const mine = tape.blocks[block.block-1];
    count(mine.length === block.bytes && mine.flag === block.flag);
    if (block.flag === 0) {
      loader.startHeader();
    } else {
      const header = Buffer.from(tape.blocks[block.block-2].bytes, 'hex').subarray(1, 18);
      count(hex(header) === block.header);
      loader.startBody(header);
    }
    const counts = Buffer.from(block.counts, 'base64');
    let next = 0, want = null, last = null;
    for (let k = 1; k <= block.calls; k++) {
      loader.edge();
      if (next < block.changes.length && block.changes[next][0] === k) {
        want = block.changes[next++];
      }
      const state = hex(loader.page.subarray(0x16, 0x1F));
      const cells = hex(CELLS.map((o) => loader.screen[o]));
      const ok = count(loader.page[0x1F] === counts[k-1]) & count(state === want[1]) & count(cells === want[2]);
      if (!ok && shown++ < 5) {
        console.log(`  blok ${block.block} volání ${k}: mám ${state} ${loader.page[0x1F]} ${cells}`);
        console.log(`  ${' '.repeat(String(k).length+16)}chci ${want[1]} ${counts[k-1]} ${want[2]}`);
      }
      if (block.flag !== 0 && cells !== last) {
        states.push(cells);
        last = cells;
      }
    }
    section(`blok ${block.block}: háček $FD3B, ${block.calls} volání`, c0, d0);

    if (block.block === 4) {
      // --- the picture: the block inverted, the routine at its head
      c0 = checks; d0 = diffs;
      const writes = loader.unpackPicture(screenBlock.subarray(1, screenBlock.length-1));
      count(writes.offsets.length === ref.writes.length);
      for (let i = 0; i < ref.writes.length; i++) {
        count(writes.offsets[i] === ref.writes[i][0]);
        count(writes.values[i] === ref.writes[i][1]);
      }
      loader.reveal(writes, 0, writes.offsets.length);
      compareScreen(loader.screen, 'loader_picture.scr');
      section('rozbalení obrázku: pořadí zápisů a obrazovka ($FF22)', c0, d0);
    }
  });

  // --- the end of the tape
  c0 = checks; d0 = diffs;
  loader.stub();
  compareScreen(loader.screen, 'loader_end.scr');
  count(hex(loader.page.subarray(0x16, 0x20)) === ref.endState);
  section('konec nahrávání: obrazovka a stav odpočtu ($5B0B)', c0, d0);

  // --- the frames of the load simulated pulse by pulse
  const dir = path.join(ROOT, 'build/loading');
  if (fs.existsSync(dir)) {
    c0 = checks; d0 = diffs;
    const frames = fs.readdirSync(dir).filter((n) => /^load\d+\.scr$/.test(n)).sort();
    let at = 0, exact = 0, drawing = 0, used = 0;
    // a corner caught while a digit is being drawn: where the two states
    // differ (one column, top line first), the first lines are already the
    // next state's and the rest still the last one's
    const between = (cells, a, b) => {
      if (b === undefined || cells === b) { return false; }
      let old = false;
      for (let i = 0; i < cells.length; i += 2) {
        const mine = cells.substr(i, 2), was = a.substr(i, 2), will = b.substr(i, 2);
        if (was === will) {
          if (mine !== was) { return false; }
        } else if (mine === will && !old) {
          continue;
        } else if (mine === was) {
          old = true;
        } else {
          return false;
        }
      }
      return true;
    };
    frames.forEach((name) => {
      const scr = fs.readFileSync(path.join(dir, name));
      // only frames with the countdown's attributes on (bright white)
      if (scr[0x1800] !== 0x47 || scr[0x1803] !== 0x47) { return; }
      const cells = hex(CELLS.map((o) => scr[o]));
      let found = -1;
      for (let j = at; j < Math.min(states.length, at+400); j++) {
        if (states[j] === cells) { found = j; exact++; break; }
        if (between(cells, states[j], states[j+1])) { found = j; drawing++; break; }
      }
      used++;
      if (count(found >= 0)) { at = found; }
    });
    section(`snímky nahrání pulz po pulzu (${used} snímků: ${exact} stav, ${drawing} uprostřed kreslení)`, c0, d0);
  } else {
    console.log('build/loading/ není (tools/traceloading.py) – snímky nahrání pulz po pulzu neporovnány');
  }

  console.log(`matchtape: ${checks} kontrol, **${diffs} rozdílů**`);
  process.exit(diffs ? 1 : 0);
}

main();
