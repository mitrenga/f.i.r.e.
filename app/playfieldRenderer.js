const { ScreenUnpacker } = await import('./screenUnpacker.js?ver='+window.srcVersion);
// begin code

/**
 * Draws the game screen of F.I.R.E. — the play area, the strip of row 16 and
 * the fields of the panel — into ZX Spectrum video memory, with conversions
 * of the original's own drawing routines over the original's own data
 * (data/sprites.json, tools/dumpsprites.py; the font and the panel are
 * ScreenComposer's). No DOM: the application shows the bytes through
 * svision's ZXVideoRAMEntity, and tools/matchsprites.mjs, matchscroll.mjs
 * and matchpanel.mjs compare them with the original's video memory, all
 * 6912 bytes, after every pass of its main loop.
 *
 * ★ How the original builds its picture (sources/docs/disasm_notes.md §4, §9):
 *
 * - **there is no landscape and nothing scrolls as a bitmap.** Every pass of
 *   the main loop the play area (rows 0-15, columns 2-29) is wiped (`$FA1C`)
 *   and drawn anew: 64 stars (`$FA5D`), then the objects — the ship, the
 *   enemies and what stands on the ground are all sprites of one list
 *   (`$FA88`). The "scroll" is the stars and the objects moving left, and
 *   the pattern of the strip under them turning (`$F492`)
 * - the play area has **one colour**, `($FB6A)`, written over all of it
 *   every pass (`$F9F4`); columns 0, 1, 30 and 31 are black on black, so
 *   whatever the sprites leave there (they are never wiped) is not seen
 * - positions are in **double pixels**: a line number 0-63 picks one of 64
 *   screen addresses (the table at `$FE00`), a column 0-127 is a byte column
 *   (`>> 2`) and one of four pieces of the sprite (`AND 3`)
 * - sprites are **OR**ed in, without masks; stars and the laser are written
 * - the laser is a run of one noise byte (`LD A,R`, `OR $F0`) in a single
 *   pixel line
 *
 * The routines are converted address for address, wrap-arounds included, so
 * that the hidden columns and the lines off the bottom come out as in the
 * machine. Addresses are the machine's; `screen[address - $4000]` is the byte.
 *
 * A frame is a list of **operations** in the original's order
 * (tools/tracegame.py records them from the original, the worker sends them
 * from the game); {@link draw} carries them out.
 */
export class PlayfieldRenderer {

  /** ★ `$F6A6`, `$F689`: the message field (row 21, column 9) and its attributes */
  static get MESSAGE_ADDRESS() { return 0x50A9; }
  static get MESSAGE_ATTRIBUTES() { return 0x5AA9; }
  static get MESSAGE_LENGTH() { return 0x15; }
  /** ★ `$F656`: the nine digits of the score (row 19, column 8) */
  static get SCORE_ADDRESS() { return 0x5068; }
  /** ★ `$F42C`: the attributes of SPEED, MULTI, LASER and SHIELD, three cells each */
  static get BONUS_ATTRIBUTES() { return 0x5A72; }
  /** ★ `$F464`, `$F468`, `$F45B`: a bonus off, on, and the SELECT cursor */
  static get ATTR_BONUS_OFF() { return 0x48; }
  static get ATTR_BONUS_ON() { return 0x4F; }
  static get ATTR_CURSOR() { return 0x4C; }
  /** ★ `$F6C5`, `$F6BE`: the cell being typed — a message, and its wiping */
  static get ATTR_TYPING() { return 0x3F; }
  static get ATTR_WIPING() { return 0x49; }

  /**
   * @param {ScreenComposer} composer - The font, the panel and the start screen.
   * @param {Object} data - The parsed data/sprites.json.
   */
  constructor(composer, data) {
    this.composer = composer;
    this.big = ScreenUnpacker.base64(data.big.bytes);
    this.bigCount = data.big.count;
    this.small = ScreenUnpacker.base64(data.small.bytes);
    this.smallCount = data.small.count;
  } // constructor

  /**
   * ★ The table at `$FE00`: the screen address of every second pixel line of
   * the two upper thirds, 64 words. The routines index it with a byte, and
   * the 64 words behind it are zero — so a line number of 64-127 gives
   * address 0 and the drawing falls into the ROM, where it does nothing.
   * @param {number} index - The line number (taken modulo 128).
   * @returns {number} The address, or 0.
   */
  static rowAddress(index) {
    index &= 0x7F;
    if (index >= 64) {
      return 0;
    }
    var line = index*2;
    return 0x4000 | ((line & 0xC0) << 5) | ((line & 0x07) << 8) | ((line & 0x38) << 2);
  } // rowAddress

  // --------------------------------------------------------------- play area

  /**
   * ★ `$F9F4`: the attributes of rows 0-15 — columns 2-29 the colour of the
   * play area, columns 0, 1, 30 and 31 black on black.
   * @param {Uint8Array} screen - The video memory.
   * @param {number} colour - `($FB6A)`.
   */
  attributes(screen, colour) {
    for (var row = 0; row < 16; row++) {
      var base = 0x1800+row*32;
      screen[base] = screen[base+1] = screen[base+30] = screen[base+31] = 0;
      screen.fill(colour, base+2, base+30);
    }
  } // attributes

  /**
   * ★ `$FA1C`: wipes the play area — 64 pairs of pixel lines, columns 2-29.
   * @param {Uint8Array} screen - The video memory.
   */
  clear(screen) {
    for (var index = 0; index < 64; index++) {
      var base = PlayfieldRenderer.rowAddress(index)-0x4000;
      screen.fill(0, base+2, base+30);
      screen.fill(0, base+0x102, base+0x11E);
    }
  } // clear

  /**
   * ★ `$FA5D`: the stars, one to each pair of lines, on its upper line: the
   * byte of the position's column is **written** with the single bit of the
   * pixel. (The routine first adds each star's step to its position; the
   * positions here are after that.)
   * @param {Uint8Array} screen - The video memory.
   * @param {Uint8Array|number[]} positions - 64 positions, 0-255.
   */
  stars(screen, positions) {
    for (var index = 0; index < 64; index++) {
      var position = positions[index];
      screen[(PlayfieldRenderer.rowAddress(index) | (position >> 3))-0x4000] = 0x80 >> (position & 7);
    }
  } // stars

  /** ORs a byte into the video memory the way the machine does: the ROM stays. */
  or(screen, high, low, value) {
    if (high >= 0x40 && value) {
      screen[((high << 8) | low)-0x4000] |= value;
    }
  } // or

  /**
   * ★ `$FA88`: the objects. An object is [number, line, column]; `$F913`
   * turns it into the piece `4 × (number − 1) + (column AND 3)`, the line
   * `AND $7F` and the byte column `(column >> 2) AND $1F`.
   *
   * A sprite of 24x16 is eight steps of two pixel lines, six bytes a step
   * taken off the stack: left, middle, right, then a line lower right,
   * middle, left. The column moves with `INC E` / `DEC E`, so it wraps in
   * the low byte of the address, and each step takes its address from the
   * table (`INC IXl`), so the lines wrap at 128. A sprite of 16x8 is four
   * steps of four bytes: left, right, a line lower right, left.
   * @param {Uint8Array} screen - The video memory.
   * @param {number[][]} big - The objects of 24x16 (`$FD80`).
   * @param {number[][]} small - The objects of 16x8 (`$FDC0`).
   */
  sprites(screen, big, small) {
    var k, step, data, p, address, high, low;
    for (k = 0; k < big.length; k++) {
      data = this.big;
      p = (4*(big[k][0]-1)+(big[k][2] & 3))*48;
      for (step = 0; step < 8; step++) {
        address = PlayfieldRenderer.rowAddress((big[k][1] & 0x7F)+step);
        high = address >> 8;
        low = (address & 0xFF) | ((big[k][2] >> 2) & 0x1F);
        this.or(screen, high, low, data[p]);
        low = (low+1) & 0xFF;
        this.or(screen, high, low, data[p+1]);
        low = (low+1) & 0xFF;
        this.or(screen, high, low, data[p+2]);
        high++;
        this.or(screen, high, low, data[p+3]);
        low = (low-1) & 0xFF;
        this.or(screen, high, low, data[p+4]);
        low = (low-1) & 0xFF;
        this.or(screen, high, low, data[p+5]);
        p += 6;
      }
    }
    for (k = 0; k < small.length; k++) {
      data = this.small;
      p = (4*(small[k][0]-1)+(small[k][2] & 3))*16;
      for (step = 0; step < 4; step++) {
        address = PlayfieldRenderer.rowAddress((small[k][1] & 0x7F)+step);
        high = address >> 8;
        low = (address & 0xFF) | ((small[k][2] >> 2) & 0x1F);
        this.or(screen, high, low, data[p]);
        low = (low+1) & 0xFF;
        this.or(screen, high, low, data[p+1]);
        high++;
        this.or(screen, high, low, data[p+2]);
        low = (low-1) & 0xFF;
        this.or(screen, high, low, data[p+3]);
        p += 4;
      }
    }
  } // sprites

  /**
   * ★ `$F8EA`: the laser. A beam is [line, from, to] of the table `$FF88`:
   * one pixel line, the byte columns from..to, every byte the same noise —
   * the refresh register with its upper four bits set (`LD A,R`, `OR $F0`).
   * The original draws it at the end of a pass, over the sprites, and the
   * next pass wipes it.
   * @param {Uint8Array} screen - The video memory.
   * @param {number[][]} beams - The beams.
   * @param {number[]} noise - A byte of noise for each beam.
   */
  laser(screen, beams, noise) {
    for (var k = 0; k < beams.length; k++) {
      var address = PlayfieldRenderer.rowAddress(beams[k][0]);
      var high = address >> 8;
      var low = (address & 0xFF) | beams[k][1];
      var count = ((beams[k][2]-(low & 0x1F)) & 0x1F)+1;
      var value = (noise[k] | 0xF0) & 0xFF;
      for (; count > 0; count--) {
        if (high >= 0x40) {
          screen[((high << 8) | low)-0x4000] = value;
        }
        low = (low+1) & 0xFF;
      }
    }
  } // laser

  /**
   * ★ `$F4B2`: the strip of row 16 — seven pixel lines, each a word repeated
   * over columns 2-29 (low byte in the even column). The first word is
   * always `$FFFF`; the game turns the other six two pixels to the left
   * every pass (`$F49C`), which is the ground moving. The eighth line is
   * the panel's.
   * @param {Uint8Array} screen - The video memory.
   * @param {number[]} words - Seven words.
   */
  ground(screen, words) {
    for (var line = 0; line < 7; line++) {
      var base = 0x1002+line*0x100;
      for (var column = 0; column < 28; column += 2) {
        screen[base+column] = words[line] & 0xFF;
        screen[base+column+1] = words[line] >> 8;
      }
    }
  } // ground

  // ------------------------------------------------------------------- panel

  /**
   * ★ `$F656`: the nine digits of the score.
   * @param {Uint8Array} screen - The video memory.
   * @param {string} digits - Nine characters.
   */
  score(screen, digits) {
    this.composer.printAt(screen, PlayfieldRenderer.SCORE_ADDRESS, digits);
  } // score

  /**
   * ★ `$F67F`: one pass of the message field. Its 21 attributes take the
   * next of four colours (`$4C`-`$4F`), and one more character of the
   * message is typed, its cell shown as a block for that pass (`$3F`), or
   * invisibly when the field is being wiped with spaces (`$49`).
   * @param {Uint8Array} screen - The video memory.
   * @param {number} colour - 0-3.
   * @param {number} index - Which character is typed, or -1 for none.
   * @param {number} code - The character.
   * @param {number} attribute - The attribute of its cell for this pass.
   */
  message(screen, colour, index, code, attribute) {
    var attributes = PlayfieldRenderer.MESSAGE_ATTRIBUTES-0x4000;
    screen.fill(PlayfieldRenderer.ATTR_CURSOR | colour, attributes,
                attributes+PlayfieldRenderer.MESSAGE_LENGTH);
    if (index >= 0) {
      screen[attributes+index] = attribute;
      this.composer.cursor = PlayfieldRenderer.MESSAGE_ADDRESS+index;
      this.composer.printChar(screen, code);
    }
  } // message

  /**
   * ★ `$F42C`: the four bonuses of the panel — lit (`$4F`) or not (`$48`),
   * three cells each — and over them the SELECT cursor (`$4C`) on the one
   * that can be taken, on every other pass.
   * @param {Uint8Array} screen - The video memory.
   * @param {number} speed - SPEED is lit.
   * @param {number} multi - MULTI is lit.
   * @param {number} laser - LASER is lit.
   * @param {number} shield - SHIELD is lit.
   * @param {number} cursor - 1-4 the bonus under the cursor, 0 no cursor.
   */
  bonuses(screen, speed, multi, laser, shield, cursor) {
    var base = PlayfieldRenderer.BONUS_ATTRIBUTES-0x4000;
    var lit = [speed, multi, laser, shield];
    for (var k = 0; k < 4; k++) {
      screen.fill(lit[k] ? PlayfieldRenderer.ATTR_BONUS_ON : PlayfieldRenderer.ATTR_BONUS_OFF,
                  base+3*k, base+3*k+3);
    }
    if (cursor) {
      screen.fill(PlayfieldRenderer.ATTR_CURSOR, base-3+3*cursor, base+3*cursor);
    }
  } // bonuses

  // ------------------------------------------------------------------ frames

  /**
   * Carries out the operations of a frame, in their order.
   * @param {Uint8Array} screen - The video memory.
   * @param {Array[]} ops - [name, arguments...] each.
   */
  draw(screen, ops) {
    for (var k = 0; k < ops.length; k++) {
      var op = ops[k];
      switch (op[0]) {
        case 'start':
          // ★ `$ECAA`-`$ECD6`: the wiped play area, the strip's colour
          this.composer.startGame(screen);
          break;
        case 'score': this.score(screen, op[1]); break;
        case 'attributes': this.attributes(screen, op[1]); break;
        case 'laser': this.laser(screen, op[1], op[2]); break;
        case 'clear': this.clear(screen); break;
        case 'stars': this.stars(screen, op[1]); break;
        case 'sprites': this.sprites(screen, op[1], op[2]); break;
        case 'ground': this.ground(screen, op[1]); break;
        case 'message': this.message(screen, op[1], op[2], op[3], op[4]); break;
        case 'bonuses': this.bonuses(screen, op[1], op[2], op[3], op[4], op[5]); break;
        case 'print': this.composer.print(screen, op[1]); break;
        default:
          throw new Error('PlayfieldRenderer: unknown operation '+op[0]);
      }
    }
  } // draw

} // PlayfieldRenderer
