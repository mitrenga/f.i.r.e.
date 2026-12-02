#!/usr/bin/env node
/**
 * Akceptace M4: pravidla hry z `app/gameWorker.js` proti celým partiím
 * originálu, průchod po průchodu.
 *
 *   ./tools/dumplevels.py && ./tools/tracerules.py && ./tools/matchrules.mjs [běh…] [--verbose]
 *
 * `tools/tracerules.py` pustí originál **celý** (nepřátelé `$EF6E` a jejich
 * střely `$EE64` nezáplatované): partii z nahrávky RZX na 48K a skripty
 * kláves na 128K, část z nich ze záplatovaného startu (pozdější úroveň,
 * cheat). Po každém průchodu hlavní smyčky, kroku smrti a na začátku života
 * uloží proměnné hry včetně stránky `$FC00` se záznamy nepřátel a střel.
 *
 * Tenhle nástroj spustí worker tak, jak ho načte prohlížeč, dá mu semínko
 * a ukazatel generátoru originálu, bajty ROM stroje záznamu a data pravidel
 * z `data/levels.json`, a tiká: před každým průchodem pošle klávesy, které
 * originál přečetl (`($FB65)`), po něm převede stav workeru na bajty na
 * adresách originálu (`tools/workerlib.mjs`) a porovná. Žádné události se
 * nedosazují – co se stane, plyne z kláves a ze semínka.
 *
 * Porovnávají se i **kreslicí operace** každého snímku (bez bajtu šumu
 * laseru a bez tisku pauzy originálu – pauza remaku je panel aplikace)
 * a nakonec, že worker nečetl data pravidel mimo úsek z `data/levels.json`.
 *
 * Stav, který zbyl v paměti po dřívější hře a první hra po nahrání ho nemá
 * (závora FIRE, sudý / lichý průchod, barvy, zbytky po bossovi), si nástroj
 * vezme z prvního snímku záznamu – nahrávka RZX nemusí začínat první hrou.
 */
import path from 'node:path';
import url from 'node:url';

const HERE = path.dirname(url.fileURLToPath(import.meta.url));
const { hex } = await import(path.join(HERE, 'workerlib.mjs'));
const { levels, newStats, matchRun } = await import(path.join(HERE, 'ruleslib.mjs'));

const RUNS = ['rzx', 'idle', 'play', 'play2', 'level2', 'level3', 'level4', 'cheat', 'cheat3'];
const verbose = process.argv.includes('--verbose');
const only = process.argv.filter((a) => RUNS.includes(a));
const stats = newStats();

for (const run of only.length ? only : RUNS) {
  matchRun('rules', run, stats, {verbose});
}
const {seen, passes, created, maxEnemies, shotsFired, maxBullets, kills, bossHits, bosses, bonuses, deaths, overs,
       cheated, left, bestScore, checks, diffs, missing} = stats;

const list = (set) => [...set].sort((a, b) => a-b).join(' ');
console.log(`pokrytí: průchodů ${passes} | druhů nepřátel ${seen.kinds.size} z ${levels.typeCount} (chybí ${
  Array.from({length: levels.typeCount}, (_, i) => i+1).filter((n) => !seen.kinds.has(n)).join(' ') || '–'})`
  + ` | nepřátel ${created}, naráz až ${maxEnemies} | střel nepřátel ${shotsFired} (druhy ${list(seen.bullets)}), naráz až ${maxBullets}`
  + ` | sestřelů ${kills} | zásahů bosse ${bossHits}, bossů ${bosses} | bonusů ${bonuses} | smrtí ${deaths}, konců hry ${overs}`
  + ` | zásahů pod cheatem ${cheated} | odchodů do menu kvůli desátému nepříteli ${left} | úrovně ${list(seen.levels)} | nejvyšší skóre ${bestScore}`);
console.log(`efekty: ${[...seen.effects].sort((a, b) => a-b).map((e) => hex(e)).join(' ')}`);
console.log(`zprávy: ${[...seen.messages].filter((m) => m).join(' | ')}`);
console.log(`matchrules: ${checks} kontrol, **${diffs} rozdílů**`);
process.exit(diffs || missing ? 1 : 0);
