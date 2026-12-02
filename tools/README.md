# Nástroje projektu

Prefixy podle `../../METHODOLOGY.md`: `dump*` (data z originálu),
`trace*` (záznam z běhu), `match*` (porovnání), `mk*` (artefakty),
`run*` (běh kódu aplikace bez prohlížeče), `*lib` (sdílené).

Spouští se z kořene projektu. SkoolKit je **sdílený** ve
`app/svision/sources/skoolkit` (R-008). Nové nástroje v Node jsou `*.mjs`
a jako první si berou `app/svision/tools/nodeEnv.mjs` (R-001).

| nástroj | co dělá |
|---|---|
| `firelib.py` | **jedno místo, kde je napsané, co je na kazetě** a jak se z ní skládá obraz paměti (`memory_image()`, `code_image()`) |
| `tapinfo.py` | vypíše kazetu blok po bloku a zavaděč v BASICu |
| `mksnapshot.sh` | kazeta → `build/atusr*.z80`, `atkey*.z80`, `fire128.z80` / `fire.z80` + `.bin` |
| `matchimage.py` | obraz paměti bez pulzů × simulované nahrání × druhá kazeta × snapshot |
| `matchloading.py` | úvodní obrázek: kazeta × `.scr` × simulátor |
| `traceloading.py` | co je vidět při nahrávání pulz po pulzu, snímek po snímku (≈ 5 min) |
| `playtrace.py` | běh originálu se skriptem kláves a modelem plovoucí sběrnice → snímky, mapa pokrytí |
| `playrzx.py` | přehrání nahrávky RZX (rozpracováno) |
| `tracecadence.py` | kadence hlavní smyčky |
| `mkasm.py` | disassembly → `sources/asm/` |
| `dumpscreen.py` | font, logo, zabalený panel, texty menu a běžící text → `data/screen.json` |
| `mkglobal.py` | životy, klávesy originálu, zprávy řádku `Message:`, TOP FIVE → `data/global.json` |
| `dumpsprites.py` | sprity 24×16 a 16×8, všechny čtyři kusy každého → `data/sprites.json` |
| `mktape.py` | bloky kazety a data zavaděče → `data/tape.json`, `data/loading.json` |
| `tracemenu.py` | menu originálu: videopaměť na konci každé obsluhy přerušení → `build/ref/menu.*` |
| `matchscreen.mjs` | **menu složené kódem, který jde do prohlížeče** (`app/screenComposer.js`), proti tomu záznamu — všech 6912 B po každé obsluze |
| `traceloader.py` | zavaděč ARNOLD z kódu originálu: háček odpočtu volání po volání, zápisy rozbalení obrázku, obrazovky → `build/ref/loader*` |
| `matchtape.mjs` | **LOAD TAPE**: data kazety a převod zavaděče (`app/arnoldLoader.js`, `app/screenUnpacker.js`) proti tomu záznamu a proti snímkům nahrání pulz po pulzu |
| `tracesprites.py` | rutiny originálu `$F913` + `$FA88` v simulátoru: každý kus každého spritu, okraje, plné seznamy → `build/ref/sprites.*` |
| `matchsprites.mjs` | **sprity kódem aplikace** (`app/playfieldRenderer.js`) proti tomu, celá bitmapa každého případu |
| `tracegame.py` | hra originálu průchod po průchodu: s čím se volají kreslicí rutiny + videopaměť při čekání na obraz; partie RZX a čtyři skripty kláves → `build/ref/game_*` (≈ 2 min, 130 MB) |
| `matchscroll.mjs` | **hrací plocha a pruh** (řádky 0–16) kódem aplikace proti té videopaměti, snímek po snímku |
| `matchpanel.mjs` | **panel** (řádky 17–23: skóre, zpráva, výbava) totéž |
| `gamelib.mjs` | společné těm třem: data, renderer, přehrání záznamu |
| `tracephysics.py` | proměnné hry originálu po každém průchodu, kroku smrti a začátku života + kreslicí operace snímku; originál **bez nepřátel** (`RET` na `$EF6E`, `$EE64`), bonusy a zásahy skriptem → `build/ref/physics_*` (≈ 1,5 min, 13 MB) |
| `matchphysics.mjs` | **logika hry kódem aplikace** (`app/gameWorker.js`) proti tomu: proměnné přes mapování na adresy originálu a kreslicí operace, snímek po snímku |
| `workerlib.mjs` | společné těm dvěma `match*` nad workerem: worker v atrapě prostředí a jeho stav jako bajty na adresách originálu |
| `dumplevels.py` | tabulka druhů nepřátel, dráhy a skript úrovní → `data/levels.json`; `--list` je vypíše čitelně |
| `tracerules.py` | **celé partie originálu bez záplat kódu**: nahrávka RZX (48K) a skripty kláves na 128K, část ze záplatovaného startu (pozdější úroveň, cheat); proměnné po každém průchodu včetně stránky nepřátel `$FC00` + kreslicí operace → `build/ref/rules_*` (≈ 8 min při bězích vedle sebe) |
| `matchrules.mjs` | **pravidla kódem aplikace** (`app/gameWorker.js` s `data/levels.json`) proti tomu: nic se nedosazuje, hra plyne z kláves a semínka; vypíše pokrytí (druhy nepřátel, střely, bossové, úrovně) |
| `ruleslib.mjs` | společné pro `matchrules.mjs` a `matchentities.mjs`: jeden záznam celé hry přehraný proti workeru (proměnné, kreslicí operace, čtení mimo data), záplaty startu ze záznamu |
| `traceentities.py` | **každý druh nepřítele sám a místa mimo dosah běžné hry**: originál bez záplat kódu ze záplatovaných startů (vlastní skript úrovní na `$E00F`, výbava před prvním průchodem, cheat, úroveň 4) + adresy provedených instrukcí `$EE64`–`$F318` → `build/ref/entities_*` (182 běhů, `--jobs 6` ≈ 4 min, 96 MB) |
| `matchentities.mjs` | **nepřátelé kódem aplikace** proti tomu a pokrytí: bloky kódu nepřátel, příkazy drah, sestřel každého zničitelného druhu střelou i laserem, místa mimo dosah; `--blocks` vypíše neprovedené instrukce a nepřečtené příkazy |
| `searchentities.mjs` | hledá ve workeru výchozí polohy pro `traceentities.py` (tabulky `PLACE`, `LASER_PLACE`, `FAR_PLACE`; ≈ 6 min) |
| `dumpmusic.py` | data přehrávače AY → `data/music.json`: úsek `$C3E6`–`$D308` s adresou začátku (kód přehrávače vynulovaný), 25 bajtů začátku ROM, výchozí `($FFFD)`; `--list` vypíše hlavičky skladeb |
| `tracesound.py` | **zvuk AY originálu zápis po zápisu** (porty `$FFFD` / `$BFFD`) s událostmi kolem: start skladby, ticho, krok přehrávače + jeho proměnné, žádost průchodu o efekt, závora; běhy `menu`, `over`, `pause` a běhy `tracerules.py` na 128K (snímky sedí na `rules_*.json`) → `build/ref/sound_*.{json,bin}` |
| `matchsound.mjs` | **akceptace M6**: `app/ayPlayer.js` proti tomu – přehrávač sám (zápisy a proměnné po každém kroku) a zvuk hry přes worker (`effect`, `sound`, `latch` snímků → `AyPlayer.pass`); k tomu kam až čte ROM a po kolika krocích se skladby opakují |
| `runworker.mjs` | worker bez prohlížeče: protokol, hodiny, scéna M2, střelba M3, pravidla M4 a části nezávislé na náhodě proti záznamu originálu |
| `mkicons.py` | prozatímní ikony aplikace z loga |

Celá M1 od kazety:

    ./tools/mksnapshot.sh
    ./tools/dumpscreen.py && ./tools/mkglobal.py && ./tools/mktape.py
    ./tools/tracemenu.py && ./tools/matchscreen.mjs
    ./tools/traceloader.py && ./tools/matchtape.mjs
    ./tools/runworker.mjs

Celá M2:

    ./tools/dumpsprites.py && ./tools/mkglobal.py
    ./tools/tracesprites.py && ./tools/matchsprites.mjs
    ./tools/tracegame.py && ./tools/matchscroll.mjs && ./tools/matchpanel.mjs
    ./tools/runworker.mjs

Celá M3:

    ./tools/mkglobal.py
    ./tools/tracephysics.py && ./tools/matchphysics.mjs
    ./tools/runworker.mjs

Celá M4:

    ./tools/mkglobal.py && ./tools/dumplevels.py
    ./tools/tracerules.py && ./tools/matchrules.mjs
    ./tools/matchphysics.mjs && ./tools/runworker.mjs

Celá M6:

    ./tools/tracerules.py && ./tools/dumpmusic.py
    ./tools/tracesound.py          # 11 běhů originálu, každý zvlášť: --run JMENO (nejdelší ≈ 15 min)
    ./tools/matchsound.mjs
    ./tools/matchrules.mjs && ./tools/runworker.mjs

Celá M5:

    ./tools/dumplevels.py
    ./tools/traceentities.py --jobs 6 && ./tools/matchentities.mjs
    ./tools/matchrules.mjs
