// begin code

/**
 * F.I.R.E. game worker.
 *
 * It keeps the game state, the clock and the protocol (WORKER-PROTOCOL.md);
 * the model only sends it the controls and draws what comes back.
 *
 * ★ **One clock: the pass of the main loop.** The original's main loop
 * (`$ED05`) takes exactly two frames — it waits for the picture on the
 * floating bus (`$ED0E`) and its sound waits for the interrupt (`$F83D`) —
 * so the game runs at 25 passes a second whatever is on the screen
 * (sources/docs/hw_notes.md, tools/tracecadence.py). The worker ticks every
 * `PASS_MS`, by a recursive `setTimeout` with an accumulator (R-046). A step
 * of the death's flashing (`$ED59`) takes two frames as well, so it is a
 * tick too.
 *
 * ★ **The randomness is seeded from the start.** The original takes its seed
 * from the refresh register once on entry (`$EA61`: `LD A,R` into `$FB37`)
 * and its generator (`$FB3A`) walks the bytes of the Spectrum's ROM. A
 * browser has no refresh register, so the seed comes with `init`; the same
 * seed gives the same game (METHODOLOGY.md).
 *
 * ★ **A frame is a list of drawing operations** (M2). The original wipes
 * and redraws its play area every pass, so the worker sends what the
 * original's drawing routines are called with, in the original's order, and
 * app/playfieldRenderer.js carries them out (WORKER-PROTOCOL.md;
 * tools/matchscroll.mjs and matchpanel.mjs measure the renderer against the
 * original with the operations recorded from it).
 *
 * ★ **M3: the game without the enemies.** The main loop (`$ED05`), the
 * ship, the shots, the laser, the equipment with SELECT, the shield, the
 * death and the start of the next life are here, written anew after the
 * original's routines (ZADANI.md §8: a free rewrite, measured through a map
 * of the variables). tools/matchphysics.mjs replays recordings of the
 * original (tools/tracephysics.py) against this file and compares the
 * original's variables after every pass.
 *
 * ★ **M4: the rules.** `enemies()` is the original's `$EF6E` and `$EE64`:
 * the script of the levels, the enemies on their paths, their shots, the
 * hits, the bonuses, the score, the bosses and the checkpoint a life starts
 * from. The script, the table of the kinds and the paths are the original's
 * bytes (data/levels.json, tools/dumplevels.py) read by the original's
 * addresses — the paths share their tails and jump into one another. The
 * records of the enemies (14 bytes) and of their shots (9 bytes) keep the
 * original's layout, because a path may write into its enemy's record
 * (`$83`). tools/matchrules.mjs replays whole games of the original
 * (tools/tracerules.py) against this file.
 *
 * ★ **The generator reads the ROM.** `$FB3A` walks the bytes of the
 * Spectrum's ROM (on the 128K the 48 BASIC ROM, which differs from the 48K's
 * own in 20 bytes of the range). `init` brings them as `rom`; without them
 * a stand-in is used (romByte). **The game plays with the stand-in**
 * (operator 2026-12-02): chance decides only the stars, the pattern of the
 * ground, the direction of one kind of the enemies' shots and the colour of
 * the flash of a boss hit, and a player cannot tell the two sequences apart
 * — so the remake carries no copy of the ROM for it. The tools give the
 * worker the real ROM and measure with it.
 */

// ★ a pass is two frames of the 128K: 2 × 70 908 T at 3.5469 MHz = 39.98 ms;
// `setTimeout` takes whole milliseconds
var PASS_MS = 40;
// catch up after a stall, but never run away with it
var MAX_PASSES = 4;
// ★ `($EF67)` when no effect is asked for (`$EE47`)
var NO_EFFECT = 0x63;
// ★ `$ED57`: the play area flashes 60 times when the ship dies
var DEATH_STEPS = 60;

var state = null;
var timer = 0;
var lastTime = false;
var accumulator = 0;

function reset() {
  clearTimeout(timer);
  timer = 0;
  lastTime = false;
  accumulator = 0;
  state = {
    session: null,
    running: false, paused: false, headless: false,
    pass: 0,
    // the seed the game started with
    seed: 0,
    // ★ `$EDDD` and `$F5C4`: three lives, the score from nought
    lives: 3,
    score: 0,
    // ★ the six keys of `$FB59`, bits 5-0 of `($FB65)`
    controls: {left: false, right: false, up: false, down: false, fire: false, select: false},
    // ★ `($FB65)` as the last pass read it
    keys: 0,
    // ★ `($FB37)`, the seed, and `($FB38)`, the generator's pointer into the
    // ROM (`$04D2` in the program as loaded)
    random: {seed: 0, pointer: 0x04D2},
    // the bytes of the ROM `$0000`-`$2FFF` the generator reads, or null
    rom: null,
    // the laser's noise — outside the game: nothing depends on it
    noise: 1,
    // ★ `$FF08`: 64 stars, a step and a position each; all zero at the start
    // of a life (`$ECE1`)
    stars: [],
    // ★ `$F471`: the seven words of the strip's pattern
    ground: [],
    // ★ `$FD80`: the ship — sprite, line, column (`$F716`-`$F71E`)
    ship: [1, 0x1E, 1],
    // ★ `($F7B6)`: how many steps the ship makes a pass (SPEED, 1-3)
    speed: 1,
    // ★ `($F540)`: how many shots may fly at once (MULTI, 1-3), and the
    // shots `$F542` — [line, column], the oldest first; `($F541)` is their
    // number
    multi: 1,
    shots: [],
    // ★ `($F53E)`: how many beams may fly at once (LASER, 0-3), and the
    // beams `$FF88` — [line, from, to] in byte columns, the oldest first;
    // `($F53F)` is their number
    laser: 0,
    beams: [],
    // ★ `($F388)`: the shield, counted down every other pass from `$FE`
    shield: 0,
    // ★ `($F387)`: the cursor of SELECT, 0 = nothing to choose, 1-4
    cursor: 0,
    // ★ `($F732)`: the latch of FIRE — 0 ready, then the passes it has been
    // held (15 = it selects), `$FF` = stays. `$C9` in the program as loaded,
    // so the FIRE that starts the game does not shoot.
    latch: 0xC9,
    // ★ `($FFFE)`: the pass counter's lowest bit — every other pass
    blink: 0,
    // ★ `($FB6A)`: the colour of the play area
    colour: 0x07,
    // ★ `($EF6A)`: `$FF` while a boss is on — the stars and the ground stand
    boss: 0,
    // ★ `($F6E9)`: the ship has been hit; the next pass finds it (`$ED3A`)
    dead: false,
    // ★ `$ED57`: the steps of the flashing still to go (B), 0 = alive; and
    // the life to start when they are over (`$ED76`)
    dying: 0,
    restart: false,
    // ★ `($EF67)`: the effect asked for in this pass; the sound at the end
    // of the pass takes it (`$EE1E`)
    effect: NO_EFFECT,
    // ★ `($F83C)` as the game itself writes it, for the next frame: 0 at
    // the start of a life (`$F6FD`), 1 at a death (`$ED47`) — the latch of
    // the effect playing, which is otherwise the sound's own (app/ayPlayer.js)
    soundLatch: null,
    // ★ `$F669`, `($F67E)`, `($F6B2)`, `($F680)`: the message of the panel
    message: {text: '', index: 0, attribute: 0x49, colour: 0},
    // the original's texts (data/global.json)
    messages: {},
    // ★ `$FD83` and `$FDC0`: the objects 24×16 behind the ship and the
    // objects 16×8 — [sprite, line, column], listed anew every pass
    // (`$F7E1`, `$F7CD`, `$F7B9`)
    big: [], small: [],
    // the objects as `$F913` saw them at the start of the pass being drawn
    listBig: [], listSmall: [],
    // ★ the script of the levels, the kinds of the enemies and their paths
    // (data/levels.json): {base, types, script, bossHits, bossScore, data}
    levels: null,
    // ★ `($EDDE)`: where the script goes on after a death — the start of the
    // level, moved on by every boss; `($EF63)`: where the script is;
    // `($EF69)`: the passes to its next step
    checkpoint: 0, script: 0, wait: 1,
    // ★ `$FC00`, `($EF68)`: the enemies, nine at most, 14 bytes each
    // (ENEMY_*); `$FCC0`, `($EE63)`: their shots, seven at most, 9 bytes
    // each (BULLET_*)
    enemies: [], bullets: [],
    // ★ `($EF6B)`: the hits the boss still takes; `($EF6C)`: where the
    // script goes on when it is gone (what the program holds as loaded,
    // until the first boss)
    bossHits: 0x01, bossNext: 0x000D,
    // ★ `($FFFB)` = `$63`: the original's cheat — no death, and no score
    immortal: false,
    // the operations of the frame being built (the score is printed from
    // within the rules)
    ops: null
  };
} // reset

// ---------------------------------------------------------------- randomness

/**
 * A byte of the Spectrum's ROM — the original's table of randomness. When
 * `init` brought no ROM (the game itself, see above), a stand-in:
 * deterministic, so a seed still gives one game, but not the original's
 * sequence.
 * @param {number} address - `$0001`-`$2FFF`.
 * @returns {number} A byte.
 */
function romByte(address) {
  if (state.rom) {
    return state.rom[address] & 0xFF;
  }
  var x = (address*0x9E37+0x79B9) & 0xFFFF;
  x ^= x >> 7;
  x = (x*0x6255) & 0xFFFF;
  return (x ^ (x >> 9)) & 0xFF;
} // romByte

/**
 * ★ `$FB3A`: the seed `($FB37)` goes down by one and picks the ROM byte at
 * `$0500 + seed`; the pointer `($FB38)` walks the ROM from `$0001` to
 * `$2FFF` round and round; the result is the sum of the two bytes.
 * @returns {number} A byte.
 */
function random() {
  var r = state.random;
  r.seed = (r.seed-1) & 0xFF;
  r.pointer = (r.pointer+1) & 0xFFFF;
  if ((r.pointer >> 8) === 0x30) {
    r.pointer = 0x0001;
  }
  return (romByte(0x0500+r.seed)+romByte(r.pointer)) & 0xFF;
} // random

/**
 * The laser's byte of noise. The original draws a beam with the refresh
 * register (`$F908`: `LD A,R`) — with how many instructions have just run.
 * A rewrite has no such thing, so the byte comes from a generator of its
 * own; the game does not depend on it (ZADANI.md §10).
 * @returns {number} 0-127, as the register gives.
 */
function noiseByte() {
  state.noise = (state.noise*0x4E6D+0x3039) & 0xFFFFFF;
  return (state.noise >> 8) & 0x7F;
} // noiseByte

// ---------------------------------------------------------------- the message

/**
 * ★ `$F6C5` (a message, typed with a block cursor) and `$F6BB` (the field
 * wiped with spaces, invisibly): 21 characters, typed from the first.
 * @param {string} text - The message; '' wipes the field.
 */
function setMessage(text) {
  var m = state.message;
  text = text || '';
  m.attribute = text === '' ? 0x49 : 0x3F;
  m.index = 0;
  m.text = (text+'                     ').substring(0, 21);
} // setMessage

/**
 * ★ `$F67F`: the next of the four colours of the message row, and the next
 * character. The counter runs on past the end of the message; at 100 the
 * field is wiped (and the count starts again).
 * @param {Array[]} ops - The operations of the frame.
 */
function messageStep(ops) {
  var m = state.message;
  m.colour = (m.colour-1) & 0x03;
  if (m.index === 0x64) {
    setMessage('');
    ops.push(['message', m.colour, -1, 0, 0]);
    return;
  }
  var index = m.index;
  m.index = index+1;
  if (m.index >= 0x16) {
    ops.push(['message', m.colour, -1, 0, 0]);
  } else {
    ops.push(['message', m.colour, index, m.text.charCodeAt(index), m.attribute]);
  }
} // messageStep

// ------------------------------------------------------------------ the scene

/**
 * ★ `$ECD8`-`$ED02`: the start of a life. `$F6EA` takes the equipment away
 * and puts the ship at its place, the ground is drawn anew by the generator
 * (`$F47F`), the stars go, the message tells the number of lives. What it
 * leaves alone carries over from the life before: the latch of FIRE, the
 * odd / even pass, the colour of the play area (black after a death, until
 * the first pass) and of the message row.
 */
function startLife() {
  state.shield = 0;
  state.cursor = 0;
  state.laser = 0;
  state.beams = [];
  state.shots = [];
  state.dead = false;
  state.boss = 0;
  // ★ `$F70A`: effect 1 (the shot) sounds at the start of a life, and
  // `$F6FD` opens the latch of the sound for it
  state.effect = 1;
  state.soundLatch = 0;
  state.multi = 1;
  state.speed = 1;
  state.ship = [1, 0x1E, 1];
  // ★ `$F6FA`-`$F724`: no enemies, no shots of theirs, no boss; the script
  // of the level from the checkpoint, its first step in this pass
  state.enemies = [];
  state.bullets = [];
  state.wait = 1;
  state.script = state.checkpoint;
  setMessage('');
  state.big = [];
  state.small = [];
  state.ground = [0xFFFF];
  for (var k = 0; k < 6; k++) {
    var low = random();
    state.ground.push(low | (random() << 8));
  }
  state.stars = [];
  for (k = 0; k < 128; k++) {
    state.stars.push(0);
  }
  var texts = state.messages.lives || [];
  setMessage(texts[state.lives-1]);
} // startLife

/**
 * ★ `$F4E0`: the ship. Every step of the speed moves it a line (two pixels)
 * up or down and a column (two pixels) left or right; lines 0-56, columns
 * 8-99.
 */
function moveShip() {
  var keys = state.keys;
  var dy = 0, dx = 0;
  for (var step = 0; step < state.speed; step++) {
    if (keys & 0x20) { dx--; }
    if (keys & 0x10) { dx++; }
    if (keys & 0x08) { dy--; }
    if (keys & 0x04) { dy++; }
  }
  var line = (state.ship[1]+dy) & 0xFF;
  if (line & 0x80) {
    line = 0;
  }
  if (line >= 0x38) {
    line = 0x38;
  }
  var column = (state.ship[2]+dx) & 0xFF;
  if (column < 0x08) {
    column = 0x08;
  }
  if (column >= 0x63) {
    column = 0x63;
  }
  state.ship[1] = line;
  state.ship[2] = column;
} // moveShip

/**
 * ★ `$F38F`: SELECT takes what the cursor stands on — SPEED, MULTI and
 * LASER a step up (three at most), the shield anew — and the cursor goes.
 */
function selectBonus() {
  var cursor = state.cursor;
  if (cursor === 0) {
    return;
  }
  state.cursor = 0;
  state.effect = 0x83;
  var texts = state.messages.bonuses || [];
  setMessage(texts[cursor-1]);
  switch (cursor) {
    case 1:
      if (state.speed < 3) { state.speed++; }
      break;
    case 2:
      if (state.multi < 3) { state.multi++; }
      break;
    case 3:
      if (state.laser < 3) { state.laser++; }
      break;
    default:
      state.shield = 0xFE;
      break;
  }
} // selectBonus

/**
 * ★ `$F421`: a bonus picked up — the cursor of SELECT goes a field on, to
 * SHIELD at most; effect 8 (`$F1CA`).
 */
function collectBonus() {
  if (state.cursor !== 4) {
    state.cursor++;
  }
  state.effect = 8;
} // collectBonus

/**
 * ★ `$F1D2`, `$EECB`: the ship is hit — unless the shield is on. The next
 * pass finds it.
 */
function hitShip() {
  if (state.shield === 0) {
    state.dead = true;
  }
} // hitShip

/**
 * ★ `$F737`: FIRE. A press lets go a shot, when fewer than MULTI fly, and a
 * beam of the laser, when fewer than LASER fly; then the key has to be
 * released. Held without anything fired, it fires as soon as there is room.
 * Held for 15 passes after a shot, it takes the bonus like SELECT.
 */
function fire() {
  if (!(state.keys & 0x02)) {
    state.latch = 0;
    return;
  }
  if (state.latch !== 0) {
    if (state.latch === 0xFF) {
      return;
    }
    state.latch++;
    if (state.latch === 0x0F) {
      selectBonus();
    }
    return;
  }
  var line = state.ship[1], column = state.ship[2];
  if (state.shots.length !== state.multi) {
    state.shots.push([(line+2) & 0xFF, (column+1) & 0xFF]);
    state.effect = 1;
    state.latch = 1;
  }
  if (state.beams.length !== state.laser) {
    var from = (column >> 2) & 0x1F;
    state.beams.push([(line+4) & 0xFF, from, from]);
    state.effect = 2;
    state.latch = 1;
  }
} // fire

/**
 * ★ `$F57B`: every shot flies five columns (ten pixels) a pass and goes at
 * column 120; the others are listed as small sprite 1. A shot outruns the
 * ship (three columns a pass at most), so the oldest is always the first to
 * go — the original's list relies on it.
 */
function moveShots() {
  var shots = state.shots;
  var k = 0;
  while (k < shots.length) {
    var shot = shots[k];
    shot[1] = (shot[1]+5) & 0xFF;
    if (shot[1] >= 0x78) {
      shots.splice(k, 1);
    } else {
      addSmall(1, shot[0], shot[1]);
      k++;
    }
  }
} // moveShots

/**
 * ★ `$F548`: a beam's start flies two byte columns a pass and its end
 * three, up to the right edge (31); the beam goes when its start reaches
 * column 30.
 */
function moveBeams() {
  var beams = state.beams;
  var k = 0;
  while (k < beams.length) {
    var beam = beams[k];
    beam[1] = (beam[1]+2) & 0xFF;
    if (beam[1] >= 0x1E) {
      beams.splice(k, 1);
    } else {
      var to = (beam[2]+3) & 0xFF;
      beam[2] = to >= 0x1D ? 0x1F : to;
      k++;
    }
  }
} // moveBeams

/**
 * ★ `$F319`: the odd / even pass, the shield and the ship's sprite. The
 * shield counts down every other pass and flashes the play area between
 * white and bright white; at `$24` it warns. The ship's sprite goes 1-6
 * round, a step every other pass — every pass under the shield.
 */
function shieldStep() {
  state.blink = (state.blink+1) & 0x01;
  if (state.shield === 0x24) {
    setMessage(state.messages.shield);
    state.effect = 0x84;
  }
  if (state.blink) {
    state.shield = (state.shield-1) & 0xFF;
  }
  if (state.shield === 0xFF || state.shield === 0) {
    state.colour = 0x07;
    state.shield = 0;
    if (!state.blink) {
      return;
    }
  } else {
    state.colour = ((state.colour ^ 0x08) & 0x08) | 0x07;
  }
  state.ship[0] = state.ship[0]+1 === 7 ? 1 : state.ship[0]+1;
} // shieldStep

/**
 * ★ `$F7CD`: an object 24×16 for the list of sprites; one off the right
 * edge (column 128 and over) is left out.
 */
function addBig(sprite, line, column) {
  if (!(column & 0x80)) {
    state.big.push([sprite, line, column]);
  }
} // addBig

/** ★ `$F7B9`: the same for an object 16×8. */
function addSmall(sprite, line, column) {
  if (!(column & 0x80)) {
    state.small.push([sprite, line, column]);
  }
} // addSmall

// ------------------------------------------------------------------ the rules

// ★ the record of an enemy, `$FC00 + 14 × n` (`$EFC7`-`$F017`)
var ENEMY_FIRST = 0;     // the first sprite of the animation (`$1F` = an explosion: it goes when it ends)
var ENEMY_LAST = 1;      // the last one
var ENEMY_PERIOD = 2;    // passes to a step of the animation
var ENEMY_LINE = 3;
var ENEMY_COLUMN = 4;
var ENEMY_DLINE = 5;     // the step of the path, a pass
var ENEMY_DCOLUMN = 6;
var ENEMY_STEPS = 7;     // passes to the next command of the path
var ENEMY_POINTS = 8;    // a word; `$FFFF` = cannot be shot
var ENEMY_SPRITE = 10;   // the sprite now
var ENEMY_TIMER = 11;    // passes to the next step of the animation
var ENEMY_PATH = 12;     // a word: where the path is
var ENEMY_SIZE = 14;
// ★ `$EFBE`, `$F09A`: nine enemies and seven shots of theirs at most
var MAX_ENEMIES = 9;
var MAX_BULLETS = 7;
// ★ the record of an enemy's shot, `$FCC0 + 9 × n` (`$F0B3`-`$F156`): the
// kind (the small sprite), the line and the column, their fractions, the
// speed in lines and columns, its fractions
var BULLET_KIND = 0, BULLET_LINE = 1, BULLET_COLUMN = 2, BULLET_LINE_LOW = 3, BULLET_COLUMN_LOW = 4,
    BULLET_DLINE = 5, BULLET_DCOLUMN = 6, BULLET_DLINE_LOW = 7, BULLET_DCOLUMN_LOW = 8;

/**
 * A byte of the original's data of the rules, by the original's address.
 * @param {number} address - `$DA6A`-`$E799`.
 * @returns {number} The byte; 0 outside the data (and `state.strayReads`
 * counts it — the measuring looks at that).
 */
function levelByte(address) {
  var levels = state.levels;
  var offset = (address & 0xFFFF)-levels.base;
  if (offset < 0 || offset >= levels.data.length) {
    state.strayReads = (state.strayReads || 0)+1;
    return 0;
  }
  return levels.data[offset];
} // levelByte

function levelWord(address) {
  return levelByte(address) | (levelByte(address+1) << 8);
} // levelWord

/** ★ `JP P` / `NEG` after a `SUB`: the distance of two bytes as the original takes it. */
function distance(a, b) {
  var d = (a-b) & 0xFF;
  return (d & 0x80) ? (-d) & 0xFF : d;
} // distance

/** A byte as the high byte of a signed word (`ADD A,$80` / `SBC A,$00`). */
function signOf(value) {
  return (value & 0x80) ? 0xFF : 0x00;
} // signOf

/**
 * ★ `$F601`: points into the nine digits of the score, and the score
 * printed. With the cheat on nothing is added — the digits are only printed
 * again.
 * @param {number} points - A word.
 */
function addScore(points) {
  if (!state.immortal) {
    state.score = (state.score+points) % 1000000000;
  }
  if (state.ops) {
    state.ops.push(['score', String(state.score).padStart(9, '0')]);
  }
} // addScore

/**
 * ★ `$EFBA`: a new enemy of a kind — its record is filled from the table of
 * the kinds `($D9A0)`; its path starts right behind the five bytes of the
 * kind and its first command is read in this very pass.
 */
function newEnemy(kind, line, column) {
  var record = levelWord(state.levels.types+2*(kind-1));
  var enemy = [];
  for (var k = 0; k < ENEMY_SIZE; k++) {
    enemy.push(0);
  }
  enemy[ENEMY_FIRST] = levelByte(record);
  enemy[ENEMY_LAST] = levelByte(record+1);
  enemy[ENEMY_SPRITE] = enemy[ENEMY_LAST];
  enemy[ENEMY_PERIOD] = levelByte(record+2);
  enemy[ENEMY_POINTS] = levelByte(record+3);
  enemy[ENEMY_POINTS+1] = levelByte(record+4);
  enemy[ENEMY_LINE] = line;
  enemy[ENEMY_COLUMN] = column;
  enemy[ENEMY_TIMER] = 1;
  enemy[ENEMY_STEPS] = 1;
  enemy[ENEMY_PATH] = (record+5) & 0xFF;
  enemy[ENEMY_PATH+1] = ((record+5) >> 8) & 0xFF;
  state.enemies.push(enemy);
} // newEnemy

/**
 * ★ `$EF78`: the script of the levels, up to its next wait. A triple is a
 * new enemy (kind, line, column); `00 n` waits n passes; `$FF n` asks for an
 * effect; `$FD` jumps; `$FC` brings the boss on — the hits it takes, where
 * the script goes on after it, and the stars stand.
 * @returns {boolean} False when the script wanted a tenth enemy: the
 * original jumps out to its menu (`$EFC0`).
 */
function levelScript() {
  var address = state.script;
  for (;;) {
    var code = levelByte(address++);
    if (code === 0x00) {
      state.wait = levelByte(address++);
      state.script = address & 0xFFFF;
      return true;
    }
    if (code === 0xFF) {
      state.effect = levelByte(address++);
    } else if (code === 0xFD) {
      address = levelWord(address);
    } else if (code === 0xFC) {
      state.bossNext = levelWord(address);
      address += 2;
      state.bossHits = state.levels.bossHits;
      state.boss = 0xFF;
      for (var k = 0; k < 64; k++) {
        state.stars[2*k] = 0;
      }
    } else {
      if (state.enemies.length === MAX_ENEMIES) {
        return false;
      }
      var line = levelByte(address++);
      var column = levelByte(address++);
      state.script = address & 0xFFFF;
      newEnemy(code, line, column);
    }
  }
} // levelScript

/**
 * ★ `$F092`: an enemy shoots. Kind 2 is aimed at the ship (the difference
 * of the positions shifted up until one of them leaves the fraction), kind 3
 * is thrown up at random, the others fly as the path says.
 * @param {number[]} enemy - Who shoots, where it stood after the last pass.
 * @param {number} address - Behind the command and the kind.
 * @param {number} kind - The kind: the small sprite 1-7.
 * @returns {number} Where the path goes on.
 */
function enemyShoots(enemy, address, kind) {
  if (state.bullets.length === MAX_BULLETS) {
    return address+2;
  }
  var bullet = [kind, (enemy[ENEMY_LINE]+2) & 0xFF, (enemy[ENEMY_COLUMN]+2) & 0xFF, 0, 0, 0, 0, 0, 0];
  state.bullets.push(bullet);
  state.effect = 0x86;
  if (kind === 2) {
    var d = (state.ship[1]-enemy[ENEMY_LINE]) & 0xFF;
    var e = (state.ship[2]-enemy[ENEMY_COLUMN]) & 0xFF;
    if ((d | e) === 0) {
      d = 0xFF;
    }
    var h = signOf(d), l = signOf(e);
    do {
      h = ((h << 1) | (d >> 7)) & 0xFF;
      d = (d << 1) & 0xFF;
      l = ((l << 1) | (e >> 7)) & 0xFF;
      e = (e << 1) & 0xFF;
    } while ((h === 0x00 || h === 0xFF) && (l === 0x00 || l === 0xFF));
    bullet[BULLET_DLINE] = h;
    bullet[BULLET_DCOLUMN] = l;
    bullet[BULLET_DLINE_LOW] = d;
    bullet[BULLET_DCOLUMN_LOW] = e;
    return address+2;
  }
  if (kind === 3) {
    bullet[BULLET_COLUMN] = (bullet[BULLET_COLUMN]+6) & 0xFF;
    bullet[BULLET_DLINE] = ((random() | 0xFE)-1) & 0xFF;
    bullet[BULLET_DCOLUMN] = signOf(random());
    bullet[BULLET_DLINE_LOW] = random();
    bullet[BULLET_DCOLUMN_LOW] = random();
    return address+2;
  }
  bullet[BULLET_DLINE] = levelByte(address);
  bullet[BULLET_DCOLUMN] = levelByte(address+1);
  return address+2;
} // enemyShoots

/**
 * ★ `$F059`: the path of an enemy, up to its next step — `$80` jumps, `$82`
 * asks for an effect, `$83` writes a byte into the enemy's own record, `$81`
 * shoots; anything else is a step: lines, columns, and for how many passes.
 */
function enemyPath(enemy) {
  var address = enemy[ENEMY_PATH] | (enemy[ENEMY_PATH+1] << 8);
  for (;;) {
    var code = levelByte(address++);
    if (code === 0x80) {
      address = levelWord(address);
    } else if (code === 0x82) {
      state.effect = levelByte(address++);
    } else if (code === 0x83) {
      var offset = levelByte(address++);
      var value = levelByte(address++);
      if (offset < ENEMY_SIZE) {
        enemy[offset] = value;
      } else {
        // the original would write past the record; no path does
        state.strayReads = (state.strayReads || 0)+1;
      }
    } else if (code === 0x81) {
      address = enemyShoots(enemy, address+1, levelByte(address));
    } else {
      enemy[ENEMY_DLINE] = code;
      enemy[ENEMY_DCOLUMN] = levelByte(address++);
      enemy[ENEMY_STEPS] = levelByte(address++);
      enemy[ENEMY_PATH] = address & 0xFF;
      enemy[ENEMY_PATH+1] = (address >> 8) & 0xFF;
      return;
    }
  }
} // enemyPath

// what a step of an enemy ends with
var ENEMY_STAYS = 0, ENEMY_GOES = 1, BOSS_GONE = 2;

/**
 * ★ `$F033`-`$F2E7`: an enemy's pass — the animation, the path, the move,
 * the ship in its way, the shots and the laser that hit it, and the edges
 * it leaves by.
 * @param {number[]} enemy - Its record.
 * @returns {number} ENEMY_STAYS, ENEMY_GOES or BOSS_GONE.
 */
function enemyStep(enemy) {
  var k;
  // the animation: from the first sprite to the last and round; an
  // explosion goes when it ends
  enemy[ENEMY_TIMER] = (enemy[ENEMY_TIMER]-1) & 0xFF;
  if (enemy[ENEMY_TIMER] === 0) {
    enemy[ENEMY_TIMER] = enemy[ENEMY_PERIOD];
    if (enemy[ENEMY_SPRITE] === enemy[ENEMY_LAST]) {
      if (enemy[ENEMY_FIRST] === 0x1F) {
        return ENEMY_GOES;
      }
      enemy[ENEMY_SPRITE] = enemy[ENEMY_FIRST];
    } else {
      enemy[ENEMY_SPRITE] = (enemy[ENEMY_SPRITE]+1) & 0xFF;
    }
  }
  enemy[ENEMY_STEPS] = (enemy[ENEMY_STEPS]-1) & 0xFF;
  if (enemy[ENEMY_STEPS] === 0) {
    enemyPath(enemy);
  }
  enemy[ENEMY_LINE] = (enemy[ENEMY_LINE]+enemy[ENEMY_DLINE]) & 0xFF;
  enemy[ENEMY_COLUMN] = (enemy[ENEMY_COLUMN]+enemy[ENEMY_DCOLUMN]) & 0xFF;
  var line = enemy[ENEMY_LINE], column = enemy[ENEMY_COLUMN];
  var sprite = enemy[ENEMY_SPRITE];
  addBig(sprite, line, column);

  // ★ `$F187`: the ship within 5 lines and 5 columns — a bonus (sprite `$27`)
  // is picked up, anything else kills, but an explosion (`$1F`-`$22`) and
  // sprites `$51`, `$52`
  if (!(sprite >= 0x1F && sprite <= 0x22) && sprite !== 0x51 && sprite !== 0x52
      && distance(state.ship[1], line) < 5 && distance(state.ship[2], column) < 5) {
    if (sprite === 0x27) {
      collectBonus();
      return ENEMY_GOES;
    }
    hitShip();
  }

  // ★ `$F1DD`: the points `$FFFF` = nothing can shoot it
  if ((enemy[ENEMY_POINTS] & enemy[ENEMY_POINTS+1]) !== 0xFF) {
    var hit = false;
    var shots = state.shots;
    for (k = 0; k < shots.length && !hit; k++) {
      var dl = (shots[k][0]+1-line) & 0xFF;
      var dc = (shots[k][1]+1-column) & 0xFF;
      if (dl < 7 && dc < 7) {
        hit = true;
        // ★ `$F20D`: the shot goes and the last one of the list takes its
        // place. (The original's deleting leaves an address in D and E, where
        // the enemy's position was, and the test of the edges below reads
        // it — as "on the screen", which an enemy within reach of a shot
        // always is.)
        if (k !== shots.length-1) {
          shots[k] = shots[shots.length-1];
        }
        shots.pop();
      }
    }
    // ★ `$F22C`: a beam of the laser — it is not used up
    for (k = 0; k < state.beams.length && !hit; k++) {
      var beam = state.beams[k];
      if (((beam[0]-1-line) & 0xFF) < 6 && ((beam[1]*4+1) & 0xFF) < column
          && ((beam[2]*4+3) & 0xFF) >= column) {
        hit = true;
      }
    }
    if (hit) {
      if (state.boss) {
        // ★ `$F258`: while a boss is on, every hit is the boss's — the play
        // area flashes at random
        state.colour = random() & 0x7F;
        state.effect = 7;
        state.bossHits = (state.bossHits-1) & 0xFF;
        if (state.bossHits === 0) {
          // ★ `$F26C`: the boss is gone with everything around it; the
          // script goes on with the next level, which is the checkpoint now
          state.boss = 0;
          state.enemies = [];
          state.script = state.bossNext;
          state.checkpoint = state.bossNext;
          state.wait = 1;
          state.effect = 0x8A;
          addScore(state.levels.bossScore);
          for (k = 0; k < 64; k++) {
            state.stars[2*k] = 0xFE;
          }
          return BOSS_GONE;
        }
      } else {
        // ★ `$F298`: the enemy turns into an explosion (sprites `$1E`-`$22`,
        // two passes each), stands, and its points go to the score
        var points = enemy[ENEMY_POINTS] | (enemy[ENEMY_POINTS+1] << 8);
        enemy[ENEMY_SPRITE] = 0x1E;
        enemy[ENEMY_TIMER] = 1;
        enemy[ENEMY_FIRST] = 0x1F;
        enemy[ENEMY_LAST] = 0x22;
        enemy[ENEMY_PERIOD] = 2;
        enemy[ENEMY_DLINE] = 0;
        enemy[ENEMY_DCOLUMN] = 0;
        enemy[ENEMY_STEPS] = 0xFF;
        enemy[ENEMY_POINTS] = 0xFF;
        enemy[ENEMY_POINTS+1] = 0xFF;
        state.effect = 0x85;
        addScore(points);
      }
    }
  }

  // ★ `$F2DB`: gone past column 192, or above line −20 / below line 78
  if (((~column) & 0xC0) === 0 || ((line+0x14) & 0xFF) >= 0x63) {
    return ENEMY_GOES;
  }
  return ENEMY_STAYS;
} // enemyStep

/**
 * ★ `$EF6E`: the script of the levels when its wait is over, then every
 * enemy. One that goes is replaced by the last of the list, which then
 * takes its pass.
 * @returns {boolean} False when the game is to be left (levelScript).
 */
function enemiesStep() {
  state.wait = (state.wait-1) & 0xFF;
  if (state.wait === 0 && !levelScript()) {
    return false;
  }
  var enemies = state.enemies;
  var k = 0;
  while (k < enemies.length) {
    var result = enemyStep(enemies[k]);
    if (result === BOSS_GONE) {
      return true;
    }
    if (result === ENEMY_GOES) {
      var last = enemies.pop();
      if (k < enemies.length) {
        enemies[k] = last;
      }
    } else {
      k++;
    }
  }
  return true;
} // enemiesStep

/**
 * ★ `$EE64`: the enemies' shots. Kind 7 is drawn to the ship, kinds 3 and 4
 * fall; a shot within 3 lines and 3 columns of the ship's middle kills; one
 * that leaves the play area goes, and the last of the list takes its place.
 */
function bulletsStep() {
  var bullets = state.bullets;
  var k = 0;
  while (k < bullets.length) {
    var bullet = bullets[k];
    var kind = bullet[BULLET_KIND];
    var speed;
    if (kind === 7) {
      var toLine = (state.ship[1]+2-bullet[BULLET_LINE]) & 0xFF;
      speed = ((bullet[BULLET_DLINE] << 8) | bullet[BULLET_DLINE_LOW])+((signOf(toLine) << 8) | toLine);
      bullet[BULLET_DLINE] = (speed >> 8) & 0xFF;
      bullet[BULLET_DLINE_LOW] = speed & 0xFF;
      var toColumn = (state.ship[2]+2-bullet[BULLET_COLUMN]) & 0xFF;
      speed = ((bullet[BULLET_DCOLUMN] << 8) | bullet[BULLET_DCOLUMN_LOW])+((signOf(toColumn) << 8) | toColumn);
      bullet[BULLET_DCOLUMN] = (speed >> 8) & 0xFF;
      bullet[BULLET_DCOLUMN_LOW] = speed & 0xFF;
    } else if (kind === 3 || kind === 4) {
      speed = ((bullet[BULLET_DLINE] << 8) | bullet[BULLET_DLINE_LOW])+0x0014;
      bullet[BULLET_DLINE] = (speed >> 8) & 0xFF;
      bullet[BULLET_DLINE_LOW] = speed & 0xFF;
    }
    if (distance((state.ship[1]+2) & 0xFF, bullet[BULLET_LINE]) < 3
        && distance((state.ship[2]+2) & 0xFF, bullet[BULLET_COLUMN]) < 3) {
      hitShip();
    }
    var position = ((bullet[BULLET_LINE] << 8) | bullet[BULLET_LINE_LOW])
                   +((bullet[BULLET_DLINE] << 8) | bullet[BULLET_DLINE_LOW]);
    bullet[BULLET_LINE] = (position >> 8) & 0xFF;
    bullet[BULLET_LINE_LOW] = position & 0xFF;
    position = ((bullet[BULLET_COLUMN] << 8) | bullet[BULLET_COLUMN_LOW])
               +((bullet[BULLET_DCOLUMN] << 8) | bullet[BULLET_DCOLUMN_LOW]);
    bullet[BULLET_COLUMN] = (position >> 8) & 0xFF;
    bullet[BULLET_COLUMN_LOW] = position & 0xFF;
    if ((bullet[BULLET_COLUMN] & 0x80) || ((bullet[BULLET_LINE]+2) & 0xC0)) {
      var last = bullets.pop();
      if (k < bullets.length) {
        bullets[k] = last;
      }
    } else {
      addSmall(kind, bullet[BULLET_LINE], bullet[BULLET_COLUMN]);
      k++;
    }
  }
} // bulletsStep

/**
 * ★ `$EF6E` and `$EE64`: the enemies with their waves, the bonuses, the
 * score, and the enemies' shots. They list their sprites (addBig, addSmall),
 * pick up bonuses (collectBonus) and hit the ship (hitShip) from here.
 * tools/matchphysics.mjs puts its own function in this place.
 * @returns {boolean|undefined} False when the game is to be left for the
 * menu (levelScript).
 */
function enemies() {
  if (!state.levels) {
    return true;
  }
  if (!enemiesStep()) {
    return false;
  }
  bulletsStep();
  return true;
} // enemies

/**
 * ★ `($FB65)` as `$F7F2` builds it: bit 5 LEFT, 4 RIGHT, 3 UP, 2 DOWN,
 * 1 FIRE, 0 SELECT.
 * @returns {number} The six bits.
 */
function keyBits() {
  var c = state.controls;
  return (c.left ? 0x20 : 0) | (c.right ? 0x10 : 0) | (c.up ? 0x08 : 0)
         | (c.down ? 0x04 : 0) | (c.fire ? 0x02 : 0) | (c.select ? 0x01 : 0);
} // keyBits

/**
 * The frame the model draws.
 * @param {Array[]} ops - What to draw (app/playfieldRenderer.js).
 * @param {boolean} sound - The frame ends with the sound of the pass
 * (`$F83D`), which takes the effect asked for.
 * @returns {Object} The 'frame' message.
 */
function frame(ops, sound) {
  var effect = NO_EFFECT;
  if (sound) {
    effect = state.effect;
    state.effect = NO_EFFECT;
  }
  var latch = state.soundLatch;
  state.soundLatch = null;
  return {
    id: 'frame',
    session: state.session,
    pass: state.pass,
    lives: state.lives,
    score: state.score,
    controls: state.controls,
    keys: keyBits(),
    seed: state.seed,
    effect: effect,
    sound: !!sound,
    latch: latch,
    ops: ops
  };
} // frame

/**
 * ★ The end of a pass, which is the start of the next (`$ED05`-`$ED0B`):
 * the objects are listed for drawing (`$F913`), the play area gets its
 * colour (`$F9F4`) and the laser is drawn (`$F8EA`) — and the loop waits for
 * the picture. What is in video memory then is what the player sees.
 * @param {Array[]} ops - The operations of the frame.
 */
function endPass(ops) {
  state.listBig = [state.ship.slice()].concat(state.big);
  state.listSmall = state.small.slice();
  ops.push(['attributes', state.colour]);
  var beams = [], noise = [];
  state.beams.forEach(function(beam) {
    beams.push(beam.slice());
    noise.push(noiseByte());
  });
  ops.push(['laser', beams, noise]);
} // endPass

/**
 * ★ `$ED59`: a step of the death — the play area flashes through the eight
 * inks (bright, on black) and the message goes on typing; nothing else
 * moves and the play area is not redrawn.
 * @param {Array[]} ops - The operations of the frame.
 */
function deathStep(ops) {
  state.colour = 0x40 | ((state.dying-1) & 0x07);
  ops.push(['attributes', state.colour]);
  messageStep(ops);
  state.dying--;
  if (state.dying === 0) {
    state.restart = true;
  }
} // deathStep

/**
 * One tick: a pass of the main loop from the wait for the picture (`$ED17`)
 * to the next one — or a step of the death, or the start of the next life.
 */
function pass() {
  state.pass++;
  var ops = [];
  var k;
  state.ops = ops;

  // ★ `$ED76`: a life less; the next one starts, or the game is over
  if (state.restart) {
    state.restart = false;
    state.lives--;
    if (state.lives === 0) {
      state.running = false;
      postMessage({id: 'gameOver', session: state.session, pass: state.pass, score: state.score,
                   lives: 0, left: false});
      return;
    }
    startLife();
    endPass(ops);
    postMessage(frame(ops, false));
    return;
  }

  if (state.dying) {
    deathStep(ops);
    postMessage(frame(ops, true));
    return;
  }

  // ★ `$FA1C`, `$FA5D`: the play area wiped, every star moved by its step
  ops.push(['clear']);
  var positions = [];
  for (k = 0; k < 64; k++) {
    state.stars[2*k+1] = (state.stars[2*k]+state.stars[2*k+1]) & 0xFF;
    positions.push(state.stars[2*k+1]);
  }
  ops.push(['stars', positions]);
  ops.push(['sprites', state.listBig, state.listSmall]);

  // ★ `$F817`: one star at random gets a new step (1-4 pixels to the left;
  // none while a boss is on) and a new position
  k = random() & 0x3F;
  state.stars[2*k] = (-((random() & 0x03)+1)) & (~state.boss) & 0xFF;
  state.stars[2*k+1] = random();

  // ★ `$ED3A`: the ship was hit in the pass before — `AAARGH....!!!!`,
  // effect 4, and the first step of the flashing
  // ★ `$ED40`: with the cheat on (`($FFFB)` = `$63`) the pass goes on and
  // the message only says what would have happened
  if (state.dead && state.immortal) {
    setMessage(state.messages.cheat);
  } else if (state.dead) {
    // ★ `$ED47`: the latch of the sound to 1, so that nothing holds the
    // effect of the death back
    state.soundLatch = 1;
    state.effect = 4;
    setMessage(state.messages.death);
    state.dying = DEATH_STEPS;
    deathStep(ops);
    postMessage(frame(ops, true));
    return;
  }

  // ★ `$EDAC`: the logic of the pass, in the original's order
  state.big = [];
  state.small = [];
  state.dead = false;
  state.keys = keyBits();
  moveShip();
  fire();
  moveShots();
  moveBeams();
  shieldStep();
  messageStep(ops);

  // ★ `$F492`: six words of the strip turn two pixels to the left — not
  // while a boss is on
  if (!state.boss) {
    for (k = 1; k < 7; k++) {
      var word = state.ground[k];
      state.ground[k] = ((word << 2) | (word >> 14)) & 0xFFFF;
    }
    ops.push(['ground', state.ground.slice()]);
  }

  // ★ `$F389`: SELECT
  if (state.keys & 0x01) {
    selectBonus();
  }

  // ★ `$F42C`: what is collected, and the cursor every other pass
  ops.push(['bonuses', state.speed !== 1 ? 1 : 0, state.multi !== 1 ? 1 : 0,
            state.laser !== 0 ? 1 : 0, state.shield !== 0 ? 1 : 0,
            state.blink ? state.cursor : 0]);

  // ★ `$EFC0`: the script of the levels wanted a tenth enemy — the original
  // jumps out to its menu, with no GAME OVER
  if (enemies() === false) {
    state.running = false;
    postMessage({id: 'gameOver', session: state.session, pass: state.pass, score: state.score,
                 lives: state.lives, left: true});
    return;
  }

  endPass(ops);
  postMessage(frame(ops, true));
} // pass

/**
 * The data of the rules as `init` brings them (data/levels.json): the bytes
 * are base64 there.
 * @param {Object} [levels] - {base, types, script, bossHits, bossScore, bytes}
 * @returns {Object|null} The same with `data`, the bytes; null without them.
 */
function levelsOf(levels) {
  if (!levels || !levels.bytes) {
    return null;
  }
  var text = atob(levels.bytes);
  var data = new Uint8Array(text.length);
  for (var k = 0; k < text.length; k++) {
    data[k] = text.charCodeAt(k);
  }
  return {base: levels.base, types: levels.types, script: levels.script,
          bossHits: levels.bossHits, bossScore: levels.bossScore, data: data};
} // levelsOf

function schedule() {
  if (!state.running || state.paused || state.headless) {
    return;
  }
  timer = setTimeout(function() {
    var now = Date.now();
    if (lastTime === false) {
      lastTime = now;
    }
    accumulator += now-lastTime;
    lastTime = now;
    var steps = Math.floor(accumulator/PASS_MS);
    accumulator -= steps*PASS_MS;
    if (steps > MAX_PASSES) {
      steps = MAX_PASSES;
      accumulator = 0;
    }
    for (var step = 0; step < steps && state.running; step++) {
      pass();
    }
    schedule();
  }, PASS_MS);
} // schedule

onmessage = function(event) {
  var message = event.data;
  switch (message.id) {

    case 'init':
      reset();
      var initData = message.initData || {};
      state.session = message.session === undefined ? null : message.session;
      state.headless = !!initData.headless;
      state.lives = initData.lives || 3;
      state.seed = (initData.seed || 0) & 0xFF;
      state.random.seed = state.seed;
      state.noise = state.seed+1;
      state.rom = initData.rom || null;
      if (initData.pointer !== undefined) {
        state.random.pointer = initData.pointer & 0xFFFF;
      }
      state.messages = initData.messages || {};
      state.immortal = !!initData.immortal;
      state.levels = levelsOf(initData.levels);
      // ★ `$ECB2`: the script of the levels from its start `($D9A2)` — or
      // from where `init` says (a later level: the measuring, `?devLevel=`)
      if (state.levels) {
        state.checkpoint = (initData.start || state.levels.script) & 0xFFFF;
      }
      state.running = true;
      // ★ `$ECA6`: the start of a game, up to the first wait for the picture
      startLife();
      var ops = [['start'], ['score', '000000000']];
      endPass(ops);
      postMessage(frame(ops, false));
      schedule();
      break;

    case 'controls':
      Object.keys(state.controls).forEach(function(key) {
        if (key in message) {
          state.controls[key] = !!message[key];
        }
      });
      break;

    case 'pause':
      state.paused = true;
      clearTimeout(timer);
      lastTime = false;
      break;

    case 'continue':
      if (state.paused) {
        state.paused = false;
        lastTime = false;
        accumulator = 0;
        schedule();
      }
      break;

    case 'tick':
      if (state.headless && state.running) {
        pass();
      }
      break;

    case 'reset':
      reset();
      break;

  } // switch
}; // onmessage

reset();
