![](/images/app-icon-256x256.png)

F.I.R.E.
=====================
The 1988 ZX Spectrum shoot 'em up, being rebuilt for modern web browsers.

## About
F.I.R.E. — Fast, Ingenious and Risky Elimination — was written in 1988 by
František Fuka (Fuxoft) for the ZX Spectrum. This is a faithful remake of its
**128K version** (AY sound), based on the original tape — not an emulator and
not a binary copy. It is built on the [svision](https://github.com/mitrenga/svision)
library, on its ZX Spectrum platform.

**Status: the whole game is there, not yet play-tested in a browser.** The
tape with its ARNOLD protection is taken apart, and the application has the
menu on the original's own menu screen, LOAD TAPE driven by a conversion of
the original's loader, and the game itself: the ship with its shots and its
laser, the equipment chosen by SELECT and the shield, 72 kinds of enemies
flying their paths through the script of four levels with their bosses, the
enemies' shots, the score, the checkpoint after a death and the game over —
at the original's 25 passes a second. The sound is the original's AY player,
converted routine by routine and run over the original's own data: the
effects of the game over the endless hum of the engine.

The original has no landscape and scrolls nothing as a bitmap — every pass
it wipes the play area and draws it again out of 64 stars and a list of
sprites. The remake does the same.

Supported:
- keyboard (redefinable keys)
- gamepad
- touchscreen
- PWA application

Everything is checked against the running original, byte for byte:

| tool | what it compares | checks | differences |
|---|---|---|---|
| `tools/matchimage.py` | the memory image put together from the tape | 214 512 | 0 |
| `tools/matchloading.py` | the loading picture | 27 572 | 0 |
| `tools/matchscreen.mjs` | the menu screen after each of 598 interrupts | 4 134 574 | 0 |
| `tools/matchtape.mjs` | the loader: countdown, picture, screens | 2 143 286 | 0 |
| `tools/matchsprites.mjs` | every piece of every sprite, the edges of the screen | 19 900 426 | 0 |
| `tools/matchscroll.mjs` | the play area and the ground after each of 18 766 passes | 91 878 336 | 0 |
| `tools/matchpanel.mjs` | the panel after each of those passes | 37 832 256 | 0 |
| `tools/matchphysics.mjs` | the game's variables and drawing operations after each of 17 858 steps of the original run without its enemies | 3 978 834 | 0 |
| `tools/matchrules.mjs` | whole games of the original, with no patches of its code: a recording through all four bosses, scripted games, starts from levels 2–4 | 54 558 093 | 0 |
| `tools/matchentities.mjs` | every kind of enemy on its own, in 182 runs covering all 606 instructions of the enemies' code and all 299 commands of their paths | 23 131 767 | 0 |
| `tools/matchsound.mjs` | the AY chip, write by write, in 13 runs | 20 012 052 | 0 |
| `tools/runworker.mjs` | the worker's protocol, clock and scene | 1 453 | 0 |


## Controls
| key | action |
|---|---|
| ← → ↑ ↓ | move |
| space | FIRE |
| enter | SELECT |
| Esc | pause |

All keys can be redefined in the menu. The original's own keys are W, E, T, R
(left, right, up, down), Y (FIRE) and SPACE (SELECT). A touchscreen gets a
stick on one half of the screen and FIRE and SELECT on the other; gamepads
are supported.


## Requirements
- PHP 8.1+
- nginx
- MySQL / MariaDB
- Node.js + terser, for building the bundle (`npm i -g terser`)
- es-check, for the ES2018 compatibility gate in `svtool verify` (`npm i -g es-check`)
- Python 3, only for the tools that extract and verify the data of the original


## Install
(`~/` below refers to the project root, not your home directory.)
- clone this repository
- clone library repository https://github.com/mitrenga/svision **next to it** —
  `~/app/svision` is a relative symlink to `../../svision`
- check symlink ~/app/svision
- configure nginx (example: ~/config/nginx.conf)
- create path ~/js with permissions 0777
- create database (script: ~/config/createDB.sql) — the hall of fame needs it;
  the game itself starts without it
- create configuration file ~/config/config.php (example: ~/config/config.php.sample)
- build the production bundle: ~/app/svision/tools/svtool build bundle


## Developer mode
`$devMode = true;` in `~/config/config.php` serves the sources under `app/`
directly, without a bundle, and bypasses the service worker;
`['serviceWorker' => true]` keeps the service worker; `false` or not set is
production (minified bundle + service worker). `$devModeName` is a label
shown in the top border of the screen, so a development instance is
recognizable at a glance.


## Build & tooling
The `svtool` CLI (`~/app/svision/tools/svtool`) builds and checks the deploy. Run it from the project root:
- `svtool build bundle` — minified production bundle `js/bundle.<version>.min.js` (requires terser)
- `svtool build debug-bundle` — the same concatenation left unminified, for debugging on a device whose console cannot be opened
- `svtool verify` — check the `js/` deploy is complete, matches the current sources, and stays within ES2018
- `svtool info` — show the app version, deploy state and the most recent database records
- `svtool clean` — remove everything generated from `js/`


## Game data
The data of the game are in `data/` — `screen.json`, `sprites.json`,
`global.json`, `levels.json`, `music.json`, `tape.json` and `loading.json`,
described in [data/README.md](data/README.md). The server sends them to the
application in a single request (`db/appData.php`). Each file is written by
one tool from `tools/` ([tools/README.md](tools/README.md)), never by hand,
so the game runs from this repository as it is. The protocol between the
game and its worker is in [app/WORKER-PROTOCOL.md](app/WORKER-PROTOCOL.md).

Regenerating or verifying the data needs the original tape image, which is
copyrighted and **not part of this repository**. It goes to
`sources/tape/F.I.R.E. (1988)(Ultrasoft)[128K].tzx` (45 944 bytes, SHA1
`15e745af…`). The program itself and the BASIC loader with its protection are
not in the data: LOAD TAPE plays them as noise. Neither is the author's
address of 1988 from the scrolling message of the menu. The tools need
Python 3 with the SkoolKit vendored in svision, and Node.js for the `*.mjs`
tools, which load the game's own code from `app/`.


## Repository layout
| path | contents |
|---|---|
| `app/` | the game — ES modules; the worker is a classic script |
| `data/` | the data extracted from the original |
| `tools/` | extraction (`dump*`, `mk*`), recording (`trace*`) and verification (`match*`) tools |
| `db/` | PHP endpoints: game data, hall of fame, statistics |
| `config/` | nginx, database, bundle configuration |
| `images/` | icons |


## Credits
- **F.I.R.E.** © 1988 František Fuka (Fuxoft) — program, graphics, sound and
  music. This is an unofficial fan remake, not affiliated with the author.
- The ARNOLD loader prints its title with the ZX Spectrum ROM font © Amstrad
  plc; Amstrad permits its redistribution for non-commercial use.
- Built on the [svision](https://github.com/mitrenga/svision) library.


## License
The remake's source code is licensed under CC BY-NC-SA 4.0, see the
[LICENSE](LICENSE) file. The license does not cover the original game — its
graphics, texts, music and the data extracted from it belong to their
author.
