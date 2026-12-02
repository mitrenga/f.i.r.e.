const { ScreenUnpacker } = await import('./screenUnpacker.js?ver='+window.srcVersion);
// begin code

/**
 * The loader of the ARNOLD protection — the part of it the screen shows
 * while the tape plays — converted from the original's code at
 * `$FC8A`-`$FF33` (sources/docs/tape_layout.md §4, tools/traceloader.py), so
 * that LOAD TAPE needs no table of what to draw when: only the loader's
 * data (data/loading.json) and the bytes of the `SCREEN` block as they come
 * off the tape.
 *
 * ★ What the loader does, each a method here:
 *
 * - **the title** (`init`, `$FEB0`): the memory is wiped, the attributes of
 *   rows 0-7 set to `$07` and of rows 8-23 to `$45`, and `FUXOFT
 *   PRESENTS...` printed on row 16 from column 7 with the **ROM font made
 *   bold** (`$FEFA`: the glyph byte OR itself rotated right by one)
 * - **a block** (`$FE7E`): a header of 17 bytes into `$FC21`, then the body
 *   to the address and length the header gives. Both are read by a copy of
 *   the ROM's LD-BYTES (`$FC8A`) whose every wait for an edge goes through a
 *   **hook** (`$FD3B`)
 * - **the countdown** (`edge`, the hook): nothing during a header; during a
 *   body four digits in the top left corner, bright white (`$47`). The value
 *   is the length of the block in units of 32 bytes (`startBody`, `$FE0F`:
 *   `length >> 5` as four decimal digits, each kept as digit × 8). The hook
 *   counts edges: every 64th (4 bytes) the state moves on by an eighth of a
 *   digit (`roll`, `$FDA2`) and on the last four edges before that the four
 *   digits are redrawn, one an edge, each **eight lines of the digit font
 *   from its state on** — the font is a strip of 0-9 and 0 again
 *   (`$FC32`-`$FC89`), so the digits roll like a mileage counter. A digit
 *   that borrows from a zero to its left holds `$FF` for one step, and for
 *   that step is drawn from the bytes in front of the font — the last byte
 *   of the header and seven lines of the `0`; that is the original's own
 *   flicker and it is reproduced.
 * - **the picture** (`unpackPicture`, `$FF0C`): the `SCREEN` block is
 *   inverted (`CPL` over 7000 bytes from its load address) and the routine
 *   at its head called — the same unpacker the game has (screenUnpacker.js),
 *   which here writes the picture into the screen **column by column**
 * - **the stub** (`stub`, `$FF34`): the attributes of the countdown's four
 *   cells to zero, then it waits for a key
 *
 * The state is kept where the original keeps it: `page` is `$FC00`-`$FCFF`
 * of the loader's memory (the digits at `$16`-`$19`, the pointers `$1B` and
 * `$1D`, the edge counter `$1F`, the header at `$21`, the font at `$32`).
 * What a call writes into the screen is collected in `dirty`.
 */
export class ArnoldLoader {

  /** ★ `$FF15`: `CPL` over 7000 bytes from the load address of `SCREEN` */
  static get CPL_LENGTH() { return 0x1B58; }
  /** ★ `$FD8D`: the attribute of the countdown's cells */
  static get ATTR_COUNTER() { return 0x47; }

  /**
   * @param {Object} loading - The parsed data/loading.json.
   * @param {Function} glyph - (char) → the eight bytes of its ROM font glyph.
   */
  constructor(loading, glyph) {
    this.page = ScreenUnpacker.base64(loading.page);
    this.text = loading.text;
    this.glyph = glyph;
    this.screen = new Uint8Array(6912);
    this.dirty = [];
    // C': 0 while LD-BYTES reads a header (`$FC8F`), `($FC1A)` after the sync
    // pulses of a body (`$FCD3`)
    this.body = false;
  } // constructor

  /**
   * Writes a byte into the screen and notes where.
   * @param {number} offset - From `$4000`.
   * @param {number} value - The byte.
   */
  poke(offset, value) {
    this.screen[offset] = value;
    this.dirty.push(offset);
  } // poke

  /**
   * ★ `$FEB0`-`$FF08`: the black screen with the loader's title.
   */
  init() {
    this.screen.fill(0);
    this.screen.fill(0x07, 0x1800, 0x1900);
    this.screen.fill(0x45, 0x1900, 0x1B00);
    // $FEE2: 18 characters from $5007 on — row 16, column 7
    for (var i = 0; i < this.text.length; i++) {
      var rows = this.glyph(this.text.charAt(i));
      for (var line = 0; line < 8; line++) {
        var byte = rows[line];
        // $FEFA: LD A,(HL) / RRCA / OR (HL)
        this.screen[0x1007+i+line*0x100] = byte | (byte >> 1) | ((byte & 1) << 7);
      }
    }
    for (var offset = 0; offset < 6912; offset++) {
      this.dirty.push(offset);
    }
  } // init

  /**
   * ★ `$FE7E`: a header is about to be read — the hook only waits.
   */
  startHeader() {
    this.page[0x1A] = 0;
    this.body = false;
    this.page[0x1F] = 0;
  } // startHeader

  /**
   * ★ `$FE90`-`$FEA7` and `$FCD3`: the header is in `$FC21` and the body
   * follows. The countdown starts at its length in units of 32 bytes
   * (`$FE0F`) and the first edge moves it on.
   * @param {Uint8Array|number[]} header - The 17 bytes of the header.
   */
  startBody(header) {
    for (var i = 0; i < 17; i++) {
      this.page[0x21+i] = header[i];
    }
    // $FE0F: HL = length >> 5; thousands first, each digit × 8
    var hl = (this.page[0x2C] | (this.page[0x2D] << 8)) >> 5;
    for (var e = 0x19; e !== 0x15; e--) {
      var digit = 0;
      while (hl >= 1000) {
        hl -= 1000;
        digit++;
      }
      this.page[e] = (digit << 3) & 0xFF;
      hl = (hl*10) & 0xFFFF;
    }
    this.page[0x1A] = 1;
    this.body = true;
    this.page[0x1F] = 1;
  } // startBody

  /**
   * ★ `$FD3B`: the hook, called before every wait for an edge — twice a bit.
   */
  edge() {
    if (!this.body) {
      return;
    }
    var page = this.page;
    var count = (page[0x1F]-1) & 0xFF;
    page[0x1F] = count;
    if (count === 0) {
      this.roll();
      return;
    }
    if (count >= 5) {
      // $FD8D: the four cells bright white
      for (var cell = 0; cell < 4; cell++) {
        if (this.screen[0x1800+cell] !== ArnoldLoader.ATTR_COUNTER) {
          this.poke(0x1800+cell, ArnoldLoader.ATTR_COUNTER);
        }
      }
      return;
    }
    // $FD4B: the next digit — ($FC1B) up, the column ($FC1D) down
    page[0x1B] = (page[0x1B]+1) & 0xFF;
    page[0x1D] = (page[0x1D]-1) & 0xFF;
    var e = (page[page[0x1B]]+0x32) & 0xFF;
    var column = page[0x1D];
    for (var line = 0; line < 8; line++) {
      this.poke(column+line*0x100, page[e]);
      e = (e+1) & 0xFF;
    }
  } // edge

  /**
   * ★ `$FDA2`: the countdown an eighth of a digit on. The ones (`$FC16`) go
   * down every time; a digit to the left goes down while it is between two
   * digits (its low three bits not zero), which is how the borrow rolls
   * through, a step behind the digit that caused it.
   */
  roll() {
    var page = this.page;
    var e = page[0x16], d = page[0x17], l = page[0x18], h = page[0x19];
    stepped: {
      e = (e-1) & 0xFF;
      if (e & 0x80) {
        e = 0x4F;
        d = (d-1) & 0xFF;
        break stepped;
      }
      if (d & 0x07) {
        d = (d-1) & 0xFF;
        if (d & 0x80) {
          d = 0x4F;
          l = (l-1) & 0xFF;
          break stepped;
        }
      }
      if (l & 0x07) {
        l = (l-1) & 0xFF;
        if (l & 0x80) {
          l = 0x4F;
          h = (h-1) & 0xFF;
          break stepped;
        }
      }
      if (h & 0x07) {
        h = (h-1) & 0xFF;
      }
    }
    page[0x16] = e; page[0x17] = d; page[0x18] = l; page[0x19] = h;
    // $FDF3: the digits are drawn from the ones in column 3 to the left
    page[0x1B] = 0x15; page[0x1C] = 0xFC;
    page[0x1D] = 0x04; page[0x1E] = 0x40;
    page[0x1F] = 0x40;
  } // roll

  /**
   * One byte of a block: sixteen edges.
   */
  byte() {
    for (var i = 0; i < 16; i++) {
      this.edge();
    }
  } // byte

  /**
   * The countdown as a number of 32-byte units, for whoever wants to show
   * or test it: the four digits, eighths ignored.
   * @returns {number}
   */
  counter() {
    return (this.page[0x19] >> 3)*1000+(this.page[0x18] >> 3)*100+(this.page[0x17] >> 3)*10+(this.page[0x16] >> 3);
  } // counter

  /**
   * ★ `$FF0C`: the `SCREEN` block inverted and its routine run — the list of
   * the writes into the screen in the original's order (column by column,
   * the attributes last). {@link reveal} applies them.
   * @param {Uint8Array} block - The data of the block (without the flag
   *        and the checksum), as on the tape.
   * @returns {Object} The writes (ScreenUnpacker.unpack).
   */
  unpackPicture(block) {
    var memory = new Uint8Array(ArnoldLoader.CPL_LENGTH);
    memory.fill(0xFF);
    for (var i = 0; i < block.length && i < memory.length; i++) {
      memory[i] = block[i] ^ 0xFF;
    }
    // the routine starts with `JR` over its four bytes of header (+2), the
    // pictures are at header + $12A
    return ScreenUnpacker.unpack(memory.subarray(2, 6), memory.subarray(2+0x12A));
  } // unpackPicture

  /**
   * Applies a part of the picture's writes to the screen.
   * @param {Object} writes - What {@link unpackPicture} returned.
   * @param {number} from - The first write.
   * @param {number} to - One past the last.
   * @returns {number} `to`, clamped.
   */
  reveal(writes, from, to) {
    var end = Math.min(to, writes.offsets.length);
    for (var i = from; i < end; i++) {
      this.poke(writes.offsets[i], writes.values[i]);
    }
    return end;
  } // reveal

  /**
   * ★ `$FF34`: the countdown's four cells black on black; the stub then
   * waits for a key.
   */
  stub() {
    for (var cell = 0; cell < 4; cell++) {
      this.poke(0x1800+cell, 0);
    }
  } // stub

} // ArnoldLoader
