#!/usr/bin/env node
/**
 * Panel hry **kódem, který jde do prohlížeče**, proti videopaměti běžícího
 * originálu, bajt po bajtu a průchod po průchodu.
 *
 *   ./tools/tracegame.py && ./tools/matchpanel.mjs [--verbose] [rzx|idle|fire|fly|pause]
 *
 * Panel (řádky 17–23) se rozbalí jednou při vstupu do programu (`$68B0`,
 * `app/screenUnpacker.js`, měří `matchscreen.mjs`) a hra do něj pak jen píše:
 *
 * - **skóre** – devět číslic fontem hry (`$F656`)
 * - **zpráva** – 21 znaků, jeden za průchod, s kurzorem a se čtyřmi barvami
 *   řádku dokola (`$F67F`)
 * - **výbava** – atributy `SPEED` `MULTI` `LASER` `SHIELD` a kurzor SELECT
 *   (`$F42C`)
 *
 * Operace a videopaměť jsou ze záznamu `tools/tracegame.py`; provádí je
 * `app/playfieldRenderer.js`. Měří se **řádky 17–23**, bitmapa i atributy,
 * po každém průchodu; řádky 0–16 měří `tools/matchscroll.mjs`.
 */
import { matchRows, rowOf } from './gamelib.mjs';

matchRows('matchpanel', 'řádky 17–23: skóre, zpráva, výbava', (offset) => rowOf(offset) >= 17);
