#!/usr/bin/env node
/**
 * Hrací plocha a pruh pod ní **kódem, který jde do prohlížeče**, proti
 * videopaměti běžícího originálu, bajt po bajtu a průchod po průchodu.
 *
 *   ./tools/tracegame.py && ./tools/matchscroll.mjs [--verbose] [rzx|idle|fire|fly|pause]
 *
 * ★ Originál **nemá krajinu a nic neroluje jako bitmapu**: každý průchod
 * hlavní smyčky plochu smaže a nakreslí znovu – hvězdy, pak objekty (loď,
 * nepřátelé i to, co stojí na zemi, jsou sprity jednoho seznamu) – a pruh
 * řádku 16 pootočí o dva pixely. „Posuv" je tedy pohyb hvězd, objektů
 * a vzoru pruhu, krok po kroku; tady se měří celý.
 *
 * `tools/tracegame.py` zapsal ke každému průchodu, s čím hra kreslicí rutiny
 * volala, a videopaměť ve chvíli, kdy čeká na obraz. `app/playfieldRenderer.js`
 * tytéž operace provede svými převody nad `data/sprites.json` a musí vyjít
 * tatáž videopaměť: **řádky 0–16**, bitmapa i atributy, včetně sloupců 0, 1,
 * 30 a 31, které hra nemaže a které nejsou vidět. Řádky panelu měří
 * `tools/matchpanel.mjs`.
 */
import { matchRows, rowOf } from './gamelib.mjs';

matchRows('matchscroll', 'řádky 0–16: plocha, hvězdy, sprity, laser, pruh', (offset) => rowOf(offset) <= 16);
