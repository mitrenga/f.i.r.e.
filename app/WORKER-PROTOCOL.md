# Protokol mezi `gameModel.js` a `gameWorker.js`

Worker drží hru a tiká. Model do něj posílá jen vstupy a kreslí to, co
dostane zpátky (R-037: kreslí se na zprávu `frame`, smyčka modelu je
záloha).

## Stav: M4 – celá hra kromě zvuku

Worker má hlavní smyčku originálu (`$ED05`) volným přepisem: loď, střely,
laser, výbavu se SELECT, štít, zprávy, smrt a start dalšího života (M3,
`tools/matchphysics.mjs`) a **pravidla** (M4): funkce `enemies()` je
`$EF6E` + `$EE64` originálu – skript úrovní, nepřátelé na drahách, jejich
střely, zásahy, bonusy, body, bossové, kontrolní bod. Skript, tabulka druhů
a dráhy jsou bajty originálu z `data/levels.json` čtené adresami originálu.
Proti celým partiím originálu ho měří `tools/matchrules.mjs` (proměnné
i operace).

## ★ Snímek je seznam kreslicích operací

Originál hrací plochu každý průchod smaže a nakreslí znovu a do panelu jen
připisuje (`../sources/docs/disasm_notes.md` §4). Worker proto neposílá
stav světa, ale **to, s čím originál volá své kreslicí rutiny, v pořadí,
v jakém je volá** – `frame.ops`. Model je předá `PlayfieldRenderer.draw`
a ten je provede nad videopamětí, kterou nechal minulý snímek. Tytéž
operace zapisuje z běžícího originálu `tools/tracegame.py`, takže renderer
je změřený proti originálu nezávisle na workeru (`tools/matchscroll.mjs`,
`matchpanel.mjs`).

| operace | argumenty | rutina originálu |
|---|---|---|
| `start` | – | `$ECAA`: smazaná plocha a řádek 16, barva pruhu |
| `score` | devět číslic (řetězec) | `$F656` |
| `clear` | – | `$FA1C` |
| `stars` | 64 poloh 0–255 (po přičtení kroku) | `$FA5D` |
| `sprites` | velké objekty, malé objekty – trojice `[číslo, linka, sloupec]` | `$F913` + `$FA88` |
| `message` | barva řádku 0–3, index znaku nebo −1, kód znaku, atribut kurzoru | `$F67F` |
| `ground` | sedm slov vzoru pruhu | `$F4B2` |
| `bonuses` | SPEED, MULTI, LASER, SHIELD (0 / 1), kurzor SELECT 0–4 | `$F42C` |
| `attributes` | barva plochy `($FB6A)` | `$F9F4` |
| `laser` | paprsky `[linka, od, do]`, ke každému bajt šumu | `$F8EA` |
| `print` | proud tisku `$EC70` | pauza originálu – remake ji nepoužívá |

Pořadí průchodu je pořadí originálu: `clear`, `stars`, `sprites` (objekty,
jak stály **před** logikou průchodu), pak logika a po ní `message`,
`ground` (ne u bosse), `bonuses`, `score` (jen když průchod přičetl body –
za každého sestřeleného jednou), `attributes`, `laser`. První snímek po
`init` je `start`, `score`, `attributes`, `laser`.

★ **Smrt** (`$ED3A`): průchod, který najde zásah z minulého průchodu, pošle
`clear`, `stars`, `sprites`, `attributes`, `message` – první z **60 kroků**
blikání; dalších 59 tiků je jen `attributes`, `message` (plocha se
nepřekresluje). Tik po nich je **start života**: `attributes`, `laser`
(první snímek má ještě černou plochu po smrti) – nebo zpráva `gameOver`.
Každý z těch tiků je v originálu 2 snímky jako průchod.

## ★ Jedny hodiny: průchod hlavní smyčky

Hlavní smyčka originálu `$ED05` trvá **přesně dva snímky** (čeká na obraz
plovoucí sběrnicí `$ED0E` a zvuk průchodu čeká na přerušení `$F83D`;
`../sources/docs/hw_notes.md`, `tools/tracecadence.py`: 596 z 600 průchodů
2,00 snímku). Hra tedy jede 25 průchodů za sekundu bez ohledu na to, co je
na obrazovce. Worker tiká každých **`PASS_MS` = 40 ms** (originál 39,98 ms
na 128K) **rekurzivním `setTimeout` s akumulátorem** (R-046), nejvýš čtyři
průchody naráz po výpadku.

**Číslo relace**: `init` nese `session` (dává ho `gameApp.js`
`startWorkerSession`) a worker ho vrací v každé zprávě. Aplikace předá
modelu jen zprávy s číslem poslední relace a při změně modelu číslo zvedne,
takže snímek minulé hry nedojde do nového `GameModel`.

## Model → worker

| zpráva | pole | význam |
|---|---|---|
| `init` | `session`, `initData: {headless, lives, seed, messages, rom, levels, immortal, start, pointer}` | start nové hry. `messages` jsou texty řádku `Message:` z `data/global.json`: `lives` (start života pro 1, 2 a 3 životy), `bonuses` (SPEED, MULTI, LASER, SHIELD po výběru), `shield` (konec štítu), `death`, `cheat`. `levels` je `data/levels.json` celý (bajty v base64) – bez něj hra nemá nepřátele. `immortal` je ★ cheat originálu `($FFFB)` = `$63`: zásah jen vypíše `YOU'D BE KILLED NOW!` a **body se nepřičítají** (`?devImmortal=1`). `start` je adresa, od které jde skript úrovní (výchozí `levels.script`; `?devLevel=`, měření), `pointer` ukazatel generátoru `($FB38)` (měření; výchozí `$04D2` jako po nahrání). `rom` jsou bajty ROM `$0000`–`$2FFF` pro generátor (níž) – bez nich náhradní tabulka. `lives` ★ 3 (`$ECAD`, `data/global.json`). `seed` (8 bitů) je to, co originál bere z `LD A,R` na `$EA61` do `($FB37)`; model dává `Date.now() & 0xFF`, v `$devMode` jde přebít `?devSeed=`. `headless: true` tiká jen na zprávu `tick` (`tools/runworker.mjs`). |
| `controls` | `left`, `right`, `up`, `down`, `fire`, `select` (boolean) | úplný stav ovládání; posílá se při každé změně a **celý**; neznámé klíče se zahodí. |
| `pause` | – | zastaví hodiny. |
| `continue` | – | rozjede je; bez předchozí `pause` neudělá nic. |
| `tick` | – | jeden průchod v režimu `headless`. |
| `reset` | – | zahodí stav a zastaví hodiny. |

★ **Ovládání originálu je šest kláves** z tabulky `$FB59`, čtených naráz do
bitů `($FB65)` (`$F7F2`): bit 5 LEFT, 4 RIGHT, 3 UP, 2 DOWN, 1 FIRE,
0 SELECT. Joystick originál nečte. Pauza (`CAPS` + `SPACE` v originálu,
panel remaku na `Escape`) do workeru jako ovládání nechodí.

## Worker → model

| zpráva | pole | význam |
|---|---|---|
| `frame` | `session`, `pass`, `lives`, `score`, `controls`, `keys`, `seed`, `effect`, `sound`, `latch`, `ops` | stav po tiku a kreslicí operace snímku (výš). `pass` je čítač tiků – z něj se odečítá třetí číslo ukazatele FPS (R-045). `keys` jsou bity `($FB65)` složené z `controls`. `effect` je ★ `($EF67)`: zvuk, o který průchod žádá (1 střela a začátek života, 2 laser, 4 smrt, 8 bonus, `$83` výběr, `$84` konec štítu, `$85` výbuch, `$86` střela nepřítele, 7 zásah bosse, `$8A` konec bosse, další ze skriptu úrovní a drah; `$63` = nic). `sound` říká, že snímek končí zvukem průchodu (★ `$F83D`: průchod a krok smrti ano, začátek života ne) – model tehdy udělá **jeden krok přehrávače AY** s tímhle efektem (`app/ayPlayer.js`, `AyPlayer.pass`). `latch` je zápis hry do závory zvuku ★ `($F83C)` před tím krokem: `0` na začátku života (`$F6FD`), `1` při smrti (`$ED47` – efekt smrti nic nezadrží), jinak `null`; závoru jinak drží přehrávač sám (efekt s bitem 7 nejde přerušit, dokud jeho stopa neskončí). |
| `gameOver` | `session`, `pass`, `score`, `lives`, `left` | ★ `$ED7A`: po smrti s posledním životem (`left: false`); worker přestane tikat a model přejde na `GameOverModel`. `left: true` je ★ `$EFC0`: skript úrovní chtěl desátého nepřítele a originál skočil do menu bez konce hry – model přejde stejně jako po EXIT GAME. |

## Náhoda

★ Semínko `($FB37)` z `R` jednou při vstupu; generátor `$FB3A` čte **bajty
ROM** (`$0500 + semínko` a ukazatel `($FB38)` po `$0001`–`$2FFF`). Na 128K
je to ROM 1, která se od ROM 48K v tom rozsahu liší ve 20 bajtech. Worker
je dostane v `init` jako `rom` (pole nebo `Uint8Array` indexované adresou);
`tools/matchphysics.mjs` mu dává ROM stroje, na kterém běžel záznam, a hra
pak sedí na originál. **Aplikace `rom` neposílá** (operátor 2026-12-02:
kopii ROM kvůli náhodě remake nenese – rozdíl hráč nepozná); worker pak čte
náhradní tabulku (`romByte`): hvězdy, vzor pruhu, směr náhodných střel
a barva bliknutí při zásahu bosse nejsou posloupnost originálu, ale stejné
semínko dá stejnou hru.

★ Šum laseru bere originál z registru `R` (`$F908`); worker ho bere
z vlastního generátoru mimo hru (`noiseByte`, `../ZADANI.md` §10) – hra na
něm nezávisí.

## Měření

`tools/matchphysics.mjs` načte worker jako prohlížeč, dosadí si jeho
funkci `enemies` (události záznamu: `collectBonus()`, `hitShip()`) a po
každém tiku čte `state` – převede ho na bajty na adresách originálu
a porovná se záznamem `tools/tracephysics.py`. `tools/matchrules.mjs` dělá
totéž s celým workerem proti celým partiím (`tools/tracerules.py`); pro
pokrytí si obaluje `newEnemy`, `enemyShoots` a `collectBonus`. Jména polí
`state` a těch funkcí jsou proto součást měření: kdo je mění, mění
i `tools/workerlib.mjs` (`memoryOf`, `rulesMemoryOf`).
