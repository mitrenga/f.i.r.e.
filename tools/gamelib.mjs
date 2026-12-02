/**
 * Společné pro `matchsprites.mjs`, `matchscroll.mjs` a `matchpanel.mjs`:
 * načtení dat, renderer z `app/` a přehrání záznamu `tools/tracegame.py`.
 */
import fs from 'node:fs';
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
export const ROOT = path.join(HERE, '..');
await import(path.join(ROOT, 'app/svision/tools/nodeEnv.mjs'));
const { ScreenComposer } = await import(path.join(ROOT, 'app/screenComposer.js'));
const { PlayfieldRenderer } = await import(path.join(ROOT, 'app/playfieldRenderer.js'));

export { ScreenComposer, PlayfieldRenderer };

export const RUNS = ['rzx', 'idle', 'fire', 'fly', 'pause'];

export function json(file) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, file), 'utf8'));
}

/** Renderer nad daty z `data/` – tentýž objekt, který staví aplikace. */
export function newRenderer() {
  const composer = new ScreenComposer(json('data/screen.json'));
  return new PlayfieldRenderer(composer, json('data/sprites.json'));
}

/** Znakový řádek (0–23) bajtu videopaměti. */
export function rowOf(offset) {
  if (offset >= 0x1800) {
    return (offset-0x1800) >> 5;
  }
  return ((offset >> 11) << 3) | ((offset >> 5) & 7);
}

export function where(offset) {
  if (offset >= 0x1800) {
    const cell = offset-0x1800;
    return `atribut řádek ${cell >> 5} sloupec ${cell & 31}`;
  }
  return `bitmapa řádek ${rowOf(offset)} linka ${(offset >> 8) & 7} sloupec ${offset & 31}`;
}

/**
 * Přehraje záznam běhu: operace každého snímku provede rendererem z `app/`
 * a zavolá `onFrame(index, frame, screen, want)` s videopamětí remaku
 * a originálu.
 * @returns {Object|null} hlavička záznamu, nebo null, když záznam chybí
 */
export function replay(run, onFrame) {
  const base = path.join(ROOT, 'build/ref/game_'+run);
  if (!fs.existsSync(base+'.json')) {
    return null;
  }
  const meta = JSON.parse(fs.readFileSync(base+'.json', 'utf8'));
  const ref = fs.readFileSync(base+'.bin');
  const renderer = newRenderer();
  const screen = ScreenComposer.newScreen();
  // ★ panel se rozbalí jednou při vstupu (`$68B0`) a hra do něj pak jen píše
  renderer.composer.panel(screen);
  for (let k = 0; k < meta.count; k++) {
    renderer.draw(screen, meta.frames[k].ops);
    onFrame(k, meta.frames[k], screen, ref.subarray(k*6912, (k+1)*6912));
  }
  return meta;
}

/**
 * Společné tělo `matchscroll` a `matchpanel`: všechny běhy, bajty videopaměti
 * vybrané `mine(offset)`.
 */
export function matchRows(name, what, mine) {
  const verbose = process.argv.includes('--verbose');
  const only = process.argv.filter((a) => RUNS.includes(a));
  const offsets = [];
  for (let i = 0; i < 6912; i++) {
    if (mine(i)) {
      offsets.push(i);
    }
  }
  let checks = 0, diffs = 0, shown = 0, missing = 0;
  for (const run of only.length ? only : RUNS) {
    let c = 0, d = 0, bad = 0;
    const meta = replay(run, (k, frame, screen, want) => {
      let frameDiffs = 0;
      for (const i of offsets) {
        c++;
        if (screen[i] !== want[i]) {
          d++;
          frameDiffs++;
          if (verbose && shown < 40) {
            shown++;
            console.log(`  ${run} snímek ${k} (${frame.kind}): ${where(i)}  mám $${screen[i].toString(16)} originál $${want[i].toString(16)}`);
          }
        }
      }
      if (frameDiffs) {
        bad++;
      }
    });
    if (!meta) {
      missing++;
      console.log(`${run}: chybí build/ref/game_${run}.json (tools/tracegame.py)`);
      continue;
    }
    console.log(`${run.padEnd(6)} ${String(meta.count).padStart(6)} snímků × ${offsets.length} B  ${c} kontrol, ${d} rozdílů`
                + (bad ? ` v ${bad} snímcích` : ''));
    checks += c;
    diffs += d;
  }
  console.log(`${name} (${what}): ${checks} kontrol, **${diffs} rozdílů**`);
  process.exit(diffs || missing ? 1 : 0);
}
