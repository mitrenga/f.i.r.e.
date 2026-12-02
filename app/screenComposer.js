const { ScreenUnpacker } = await import('./screenUnpacker.js?ver='+window.srcVersion);
// begin code

/**
 * Builds the screens of F.I.R.E. out of the original's own data
 * (data/screen.json, tools/dumpscreen.py) with conversions of the original's
 * own routines, into 6912 bytes of ZX Spectrum video memory laid out as in
 * the machine (bitmap `$4000`, attributes `$5800`). No DOM: the application
 * shows the bytes through svision's ZXVideoRAMEntity and tools/matchscreen.mjs
 * compares them with the original's video memory, all 6912 of them, after
 * every interrupt of its menu.
 *
 * ★ What the original's menu is made of (sources/docs/disasm_notes.md §2):
 *
 * - the **panel** in the lower third, unpacked once on entry (`$68B0`,
 *   app/screenUnpacker.js) and never drawn again — the game only prints
 *   into it
 * - `$EC3D` clears the play area (rows 0-15), row 16 and their attributes
 * - `$EBA7` copies the **logo** into the top third, attributes `$47`
 * - `$EC70` prints the **texts** with the game's own font (`$F5CF`: the
 *   glyph is at `$6C60 + 8 × code`)
 * - the **interrupt** (`$EB23`) runs the scrolling message on row 16: every
 *   frame it moves the row's colours a cell to the left, shifts its bitmap
 *   two pixels, and on every fourth frame prints the next character into
 *   column 31, whose attribute stays black on black
 *
 * Addresses are the machine's; `screen[address - $4000]` is the byte.
 */
export class ScreenComposer {

  /** ★ `$EBB0`: the attribute under the logo, bright white on black */
  static get ATTR_LOGO() { return 0x47; }
  /** ★ `$ECD4`: row 16 during the game, bright yellow on red, columns 2-29 */
  static get ATTR_STRIP() { return 0x56; }
  /** ★ `$F656`: where the nine digits of the score are printed (row 19, column 8) */
  static get SCORE_ADDRESS() { return 0x5068; }
  /** ★ `$F6A6`: the message field of the panel (row 21, column 9, 21 characters) */
  static get MESSAGE_ADDRESS() { return 0x50A9; }
  static get MESSAGE_LENGTH() { return 0x15; }
  /** ★ `$EB69`: where the interrupt prints the scrolling message (row 16, column 31) */
  static get SCROLL_ADDRESS() { return 0x501F; }

  /** how many columns of a shortened frame come from the panel's left end (frame) */
  static get FRAME_LEFT() { return 8; }
  /**
   * The letters 3x5 of the label in the panel's top edge. ★ `P` `A` `U` `S`
   * `E` `C` are the shapes of the original's `PAUSE=CAPS+SPACE`; `G` and `M`
   * are the remake's own, drawn to go with them.
   */
  static get LABEL_GLYPHS() {
    return {
      'P': ['##.', '#.#', '##.', '#..', '#..'],
      'A': ['.#.', '#.#', '###', '#.#', '#.#'],
      'U': ['#.#', '#.#', '#.#', '#.#', '###'],
      'S': ['.##', '#..', '.#.', '..#', '##.'],
      'E': ['###', '#..', '##.', '#..', '###'],
      'C': ['.##', '#..', '#..', '#..', '.##'],
      'G': ['.##', '#..', '#.#', '#.#', '.##'],
      'M': ['#.#', '###', '###', '#.#', '#.#'],
      // the remake's own, for the titles of its screens and dialogs
      'B': ['##.', '#.#', '##.', '#.#', '##.'],
      'O': ['.#.', '#.#', '#.#', '#.#', '.#.'],
      'T': ['###', '.#.', '.#.', '.#.', '.#.'],
      'I': ['###', '.#.', '.#.', '.#.', '###'],
      'N': ['##.', '#.#', '#.#', '#.#', '#.#'],
      'F': ['###', '#..', '##.', '#..', '#..'],
      'Y': ['#.#', '#.#', '.#.', '.#.', '.#.'],
      'D': ['##.', '#.#', '#.#', '#.#', '##.'],
      'H': ['#.#', '#.#', '###', '#.#', '#.#'],
      'L': ['#..', '#..', '#..', '#..', '###'],
      'R': ['##.', '#.#', '##.', '#.#', '#.#']
    };
  } // LABEL_GLYPHS

  /**
   * @param {Object} data - The parsed data/screen.json.
   */
  constructor(data) {
    this.fontFirst = data.font.first;
    this.font = ScreenUnpacker.base64(data.font.bytes);
    this.logo = ScreenUnpacker.base64(data.logo);
    this.panelHeader = data.panel.header;
    this.panelImages = ScreenUnpacker.base64(data.panel.images);
    this.menuStream = ScreenUnpacker.base64(data.menu);
    this.scrollText = data.scroll.text;
    this.scrollPhase = data.scroll.phase;
    // the end of a game (gameOver, topFive); older data have none
    this.over = data.over ? {title: ScreenUnpacker.base64(data.over.title), scroll: data.over.scroll,
                             heading: ScreenUnpacker.base64(data.over.heading), rows: data.over.rows} : null;
    // the panel does not change, so it is unpacked once
    this.panelWrites = ScreenUnpacker.unpack(this.panelHeader, this.panelImages);
    // the remake's own label over it, if any (remakePauseLabel)
    this.panelPatch = null;
    // `($F5CD)`, where the next character goes, and `($EC6F)`, its attribute
    this.cursor = 0;
    this.attribute = 0;
  } // constructor

  /**
   * A new, empty screen.
   * @returns {Uint8Array} 6912 zero bytes.
   */
  static newScreen() {
    return new Uint8Array(6912);
  } // newScreen

  // ---------------------------------------------------------------- printing

  /**
   * ★ `$F5CF`: one character at the cursor `($F5CD)`, eight bytes down the
   * cell, and the cursor's **low byte** moved on by one. No attribute.
   * @param {Uint8Array} screen - The video memory.
   * @param {number} code - The character code.
   */
  printChar(screen, code) {
    var glyph = (code-this.fontFirst)*8;
    var address = this.cursor;
    this.cursor = (address & 0xFF00) | ((address+1) & 0xFF);
    for (var line = 0; line < 8; line++) {
      screen[address-0x4000] = this.font[glyph+line] || 0;
      address += 0x100;
    }
  } // printChar

  /**
   * ★ `$EC70`: a text with control codes — `0` and two bytes set the cursor
   * to a screen address, `1` and a byte set the attribute, `$` ends it. The
   * attribute of a character goes to `$5800 | (H >> 3 & 1) << 8 | L`, which
   * is right for the two upper thirds only; the original prints texts
   * nowhere else with it.
   * @param {Uint8Array} screen - The video memory.
   * @param {Uint8Array|number[]} stream - The text.
   */
  print(screen, stream) {
    var i = 0;
    for (;;) {
      var code = stream[i++];
      if (code === undefined || code === 0x24) {
        return;
      }
      if (code === 0) {
        this.cursor = stream[i] | (stream[i+1] << 8);
        i += 2;
        continue;
      }
      if (code === 1) {
        this.attribute = stream[i++];
        continue;
      }
      var h = 0x58 | ((this.cursor >> 11) & 1);
      screen[((h << 8) | (this.cursor & 0xFF))-0x4000] = this.attribute;
      this.printChar(screen, code);
    }
  } // print

  /**
   * A plain string at a screen address with the game's font, no attributes
   * — how the game prints into the fields of the panel (`$F661`, `$F6B8`).
   * @param {Uint8Array} screen - The video memory.
   * @param {number} address - The address of the first cell's top line.
   * @param {string} text - The characters.
   */
  printAt(screen, address, text) {
    this.cursor = address;
    for (var i = 0; i < text.length; i++) {
      this.printChar(screen, text.charCodeAt(i));
    }
  } // printAt

  // ----------------------------------------------------------------- screens

  /**
   * ★ `$68B0`: the panel into the lower third (rows 16-23), bitmap and
   * attributes.
   * @param {Uint8Array} screen - The video memory.
   */
  panel(screen) {
    ScreenUnpacker.apply(screen, this.panelWrites);
    if (this.panelPatch) {
      ScreenUnpacker.apply(screen, this.panelPatch);
    }
  } // panel

  /**
   * The remake's own label in the top edge of the panel: `PAUSE=ESC` in
   * place of the original's `PAUSE=CAPS+SPACE`, because the remake pauses on
   * Escape (gameModel.js). The label is part of the packed picture — dark
   * letters 3x5 cut into the bright edge of row 17 (pixel lines 138-142,
   * from x = 11, a letter every 4 pixels, `=` with a pixel more on either
   * side) — so `CAPS+SPACE` (x = 37-75) is filled in and `ESC` is cut there
   * with the original's own shapes of those letters.
   *
   * Only the application calls this (GameAreaEntity.newComposer); the tools
   * leave it out and measure the original's panel.
   */
  remakePauseLabel() {
    var screen = ScreenComposer.newScreen();
    ScreenUnpacker.apply(screen, this.panelWrites);
    var original = screen.slice();
    // row 17 is the second character row of the lower third
    var byteAt = (x, y) => 0x1000 | ((y & 7) << 8) | 0x20 | (x >> 3);
    for (var y = 138; y <= 142; y++) {
      for (var x = 37; x <= 75; x++) {
        screen[byteAt(x, y)] |= 0x80 >> (x & 7);
      }
    }
    var glyphs = ScreenComposer.LABEL_GLYPHS;
    [glyphs.E, glyphs.S, glyphs.C].forEach((glyph, n) => {
      glyph.forEach((line, row) => {
        for (var i = 0; i < 3; i++) {
          if (line[i] === '#') {
            var gx = 37+n*4+i;
            screen[byteAt(gx, 138+row)] &= ~(0x80 >> (gx & 7));
          }
        }
      });
    });
    var offsets = [], values = [];
    for (var offset = 0; offset < screen.length; offset++) {
      if (screen[offset] !== original[offset]) {
        offsets.push(offset);
        values.push(screen[offset]);
      }
    }
    this.panelPatch = {offsets: offsets, values: values};
  } // remakePauseLabel

  /**
   * A **frame cut out of the panel's own**, for the remake's pause panel
   * and the frame of its screens and dialogs (pauseGameEntity.js, frameEntity.js): the panel's edge — its top row 17 with the label,
   * its bottom row 23 and its side columns 0 and 31, attribute `$05` —
   * shortened to `cols` x `rows` cells, and the panel's bright cyan inside
   * with the blue line round it (attribute `$4D`), without the fields.
   *
   * The edge is shortened by leaving its middle out: the first
   * {@link ScreenComposer.FRAME_LEFT} columns come from the panel's left end
   * and the rest from its right end, so both corners and the shading towards
   * the right are the original's; the side columns are five cells high in
   * the panel, and the top one is repeated when the frame is higher — but on
   * the left of a frame of ten rows or more the chequered bottom cell is
   * repeated instead, from the middle of the frame down.
   *
   * The title is cut into the top edge where the panel has
   * `PAUSE=CAPS+SPACE`, in the same letters 3x5 (LABEL_GLYPHS).
   *
   * @param {Uint8Array} screen - The video memory; the frame goes to its top left corner.
   * @param {number} cols - The width in cells, the edge included.
   * @param {number} rows - The height in cells, the edge included.
   * @param {string} title - The title in the top edge.
   * @param {number} [paper] - The attribute of a plain inside with an empty bitmap
   *        (frameEntity.js: black); without it the panel's cyan with its blue line.
   */
  frame(screen, cols, rows, title, paper) {
    var plain = paper !== undefined;
    var panel = ScreenComposer.newScreen();
    ScreenUnpacker.apply(panel, this.panelWrites);
    var bitmap = (col, row, line) => ((row & 0x18) << 8) | (line << 8) | ((row & 7) << 5) | col;
    var attribute = (col, row) => 0x1800+row*32+col;
    var left = Math.min(ScreenComposer.FRAME_LEFT, cols-1);
    var inside = rows-2;
    // where the chequered part of the left side starts (below); the pause
    // panel is too low for it and keeps the panel's five cells as they are
    var middle = rows >> 1;
    var stretch = middle-3 >= 2;
    for (var row = 0; row < rows; row++) {
      // the panel's row this one is cut from
      var fromRow = 23;
      if (row === 0) {
        fromRow = 17;
      } else if (row < rows-1) {
        fromRow = 18+Math.max(0, Math.min(4, row-1-(inside-5)));
      }
      // the left side of a frame high enough: its chequered cell (the
      // panel's row 22) repeated from the middle of the frame down, the
      // panel's three cells that thin out into it right above the middle
      var leftRow = fromRow;
      var chequered = false;
      if (stretch && row > 0 && row < rows-1) {
        chequered = row >= middle;
        leftRow = chequered ? 22 : Math.max(18, 21-(middle-1-row));
      }
      for (var col = 0; col < cols; col++) {
        var edge = row === 0 || row === rows-1 || col === 0 || col === cols-1;
        var fromCol = col < left ? col : 32-cols+col;
        var cellRow = col === 0 ? leftRow : fromRow;
        for (var line = 0; line < 8; line++) {
          var value;
          if (edge) {
            value = panel[bitmap(fromCol, cellRow, line)];
            // the top cell of the left side ends the diagonal of the corner
            // with two dots; where the cell is repeated they are filled in
            if (col === 0 && cellRow === 18 && row > 1 && line < 2) {
              value = 0xFF;
            }
            // the chequered cell joins the cells above and below it with
            // its first and last line; between its repeats the pattern of
            // its lines 2-6 goes on
            if (col === 0 && chequered) {
              if (line === 0 && row > middle) { value = 0xD5; }
              if (line === 7 && row < rows-2) { value = 0xAB; }
            }
          } else {
            // the inside: ink all over, the blue line a pixel wide round it
            // — or nothing at all, in the colour asked for
            value = plain ? 0 : 0xFF;
            if (col === 1) { value &= 0x7F; }
            if (col === cols-2) { value &= 0xFE; }
            if ((row === 1 && line === 0) || (row === rows-2 && line === 7)) { value = 0; }
          }
          screen[bitmap(col, row, line)] = value;
        }
        screen[attribute(col, row)] = edge ? panel[attribute(fromCol, cellRow)] : (plain ? paper : 0x4D);
      }
    }
    // the label: the original's filled in as far as the left end goes, and
    // the title cut there, a letter every 4 pixels from x = 11, lines 2-6
    var set = (x, y, on) => {
      if (on) {
        screen[bitmap(x >> 3, 0, y)] |= 0x80 >> (x & 7);
      } else {
        screen[bitmap(x >> 3, 0, y)] &= ~(0x80 >> (x & 7));
      }
    };
    // (a frame of the panel's full width keeps the whole of the panel's edge,
    // so there the label is filled in to its end)
    var end = cols >= 32 ? 76 : Math.min(left*8, 76);
    for (var y = 2; y <= 6; y++) {
      for (var x = 11; x < end; x++) {
        set(x, y, true);
      }
    }
    String(title).split('').forEach((char, n) => {
      var glyph = ScreenComposer.LABEL_GLYPHS[char];
      if (!glyph || 11+n*4+3 > end) {
        return;
      }
      glyph.forEach((dots, gy) => {
        for (var i = 0; i < 3; i++) {
          if (dots[i] === '#') {
            set(11+n*4+i, 2+gy, false);
          }
        }
      });
    });
  } // frame

  /**
   * ★ `$EC3D`: the attributes of rows 0-16 to zero (`$5800`-`$5A1F`), the
   * bitmap of the two upper thirds to zero, and the eight pixel lines of
   * row 16.
   * @param {Uint8Array} screen - The video memory.
   */
  clearPlayArea(screen) {
    screen.fill(0, 0x1800, 0x1800+0x220);
    screen.fill(0, 0, 0x1000);
    for (var line = 0; line < 8; line++) {
      screen.fill(0, 0x1000+line*0x100, 0x1000+line*0x100+0x20);
    }
  } // clearPlayArea

  /**
   * ★ `$EBA7`: 257 attributes from `$5800` to `$47` (rows 0-7 and the first
   * cell of row 8) and the logo into the top third.
   * @param {Uint8Array} screen - The video memory.
   */
  drawLogo(screen) {
    screen.fill(ScreenComposer.ATTR_LOGO, 0x1800, 0x1800+0x101);
    screen.set(this.logo, 0);
  } // drawLogo

  /**
   * The menu of the original as it stands before the first interrupt: the
   * panel, the cleared play area, the logo and the four lines of text
   * (`$EA83`-`$EABF`).
   * @param {Uint8Array} screen - The video memory.
   * @param {Object} [options] - {texts: false} leaves the original's four
   *        lines out — the remake's menu has its own items in their place.
   * @returns {Object} The state of the scrolling message for {@link menuInterrupt}.
   */
  menu(screen, options) {
    this.panel(screen);
    this.clearPlayArea(screen);
    this.drawLogo(screen);
    if (!options || options.texts !== false) {
      this.print(screen, this.menuStream);
    }
    return this.newScroll();
  } // menu

  /**
   * The scrolling message before the first interrupt (`$EB9F` puts the
   * pointer at the start of the text; the counter `($EF68)` is what the
   * program has there on entry).
   * @param {string} [text] - Another text than the one in the data.
   * @returns {Object} {phase, pointer, text}
   */
  newScroll(text) {
    return {phase: this.scrollPhase, pointer: 0,
            text: text === undefined ? this.scrollText : text};
  } // newScroll

  /**
   * ★ `$EB30`-`$EB73`: what one interrupt of the menu does to the screen.
   * The colours of row 16 move a cell to the left (`LDIR` `$5A02` → `$5A01`,
   * 29 bytes) and column 30 gets the next one (`+1`, `AND 7`, `OR $44`);
   * the bitmap of the row is shifted a pixel to the left twice (`$EB7E`:
   * `RL (HL)` from column 31 down to column 1, eight lines — the carry is
   * **not** cleared between the lines, so what falls out of column 1 comes
   * back into column 31 a line lower, where the next character overwrites
   * it); and on every fourth interrupt the next character of the message is
   * printed into column 31. The text wraps at its end (`$` in the original).
   * @param {Uint8Array} screen - The video memory.
   * @param {Object} scroll - The state {@link menu} returned.
   */
  menuInterrupt(screen, scroll) {
    var row = 0x1800+16*32;
    screen.copyWithin(row+1, row+2, row+2+0x1D);
    screen[row+30] = ((screen[row+30]+1) & 0x07) | 0x44;
    var carry = 0;
    for (var pass = 0; pass < 2; pass++) {
      for (var line = 0; line < 8; line++) {
        var base = 0x1000+line*0x100;
        for (var column = 31; column >= 1; column--) {
          var value = screen[base+column];
          screen[base+column] = ((value << 1) | carry) & 0xFF;
          carry = value >> 7;
        }
      }
    }
    scroll.phase = (scroll.phase+1) & 0x03;
    if (scroll.phase !== 0 || !scroll.text.length) {
      return;
    }
    if (scroll.pointer >= scroll.text.length) {
      // ★ `$EB5D`: the end of any text goes on with the menu's (`$7060`) —
      // `wrap` of a text that is not the menu's own (gameOver)
      if (scroll.wrap !== undefined) {
        scroll.text = scroll.wrap;
      }
      scroll.pointer = 0;
    }
    var code = scroll.text.charCodeAt(scroll.pointer++);
    var cursor = this.cursor;
    this.cursor = ScreenComposer.SCROLL_ADDRESS;
    this.printChar(screen, code);
    this.cursor = cursor;
  } // menuInterrupt

  // -------------------------------------------------------- the end of a game

  /**
   * ★ `$E7EE`-`$E80F`: the end of a game. The play area and row 16 wiped
   * (`$EC3D`) under the panel the game leaves with its score, `GAME OVER!`
   * in the middle of row 8, bright yellow (`$C2F3`), and the menu's
   * interrupt back (`$EB93`) with the text `OH DEAR! IT SEEMS THAT YOU ARE
   * A LITTLE BIT DEAD!!!` (`$C236`), after which the interrupt goes on with
   * the menu's own.
   * @param {Uint8Array} screen - The video memory.
   * @param {number} score - The score, shown as nine digits in the panel.
   * @returns {Object} The state of the scrolling message for {@link menuInterrupt}.
   */
  gameOver(screen, score) {
    this.panel(screen);
    this.clearPlayArea(screen);
    this.printAt(screen, ScreenComposer.SCORE_ADDRESS, String(score || 0).padStart(9, '0').slice(-9));
    this.print(screen, this.over.title);
    var scroll = this.newScroll(this.over.scroll);
    scroll.wrap = this.scrollText;
    return scroll;
  } // gameOver

  /**
   * ★ `$E86D`-`$E873`: the table's screen — the two upper thirds wiped,
   * their attributes bright cyan on black (`$C16E`), and `TOP FIVE KILLERS:`
   * on row 1 (`$C2D4`) in the attribute `GAME OVER!` left behind, bright
   * yellow. The five rows of the table go to {@link topFiveRows}.
   * @param {Uint8Array} screen - The video memory.
   */
  topFive(screen) {
    screen.fill(0, 0, 0x1000);
    screen.fill(0x45, 0x1800, 0x1800+0x200);
    this.attribute = 0x46;
    this.print(screen, this.over.heading);
  } // topFive

  /**
   * ★ `$C2E9`: the character rows of the five places of the table.
   * @returns {number[]} The rows, 0-23.
   */
  topFiveRows() {
    return this.over.rows.map((address) => ((address >> 8) & 0x18) | ((address >> 5) & 0x07));
  } // topFiveRows

  /**
   * ★ `$E89E`-`$E8BA`: a frame of the colours that run up the table while
   * it waits for a key — the counter `($5B00)` a step on, row 15 filled with
   * it (`AND $47`: the eight inks, bright every other 64 frames) and the
   * attributes of rows 1-15 moved a row up.
   * @param {Uint8Array} screen - The video memory.
   * @param {number} counter - The counter before the frame.
   * @returns {number} The counter after it.
   */
  rotateColours(screen, counter) {
    counter = (counter+1) & 0xFF;
    screen.fill(counter & 0x47, 0x1800+15*32, 0x1800+16*32);
    screen.copyWithin(0x1800, 0x1800+32, 0x1800+32+0x1E0);
    return counter;
  } // rotateColours

  /**
   * ★ `$ECAA`-`$ECD6`: the start of a game on a screen that already has the
   * panel — the play area and row 16 wiped (`$EC3D`) and the strip of row 16
   * coloured (28 cells from `$5A02`). The panel is **not** drawn again: the
   * original unpacks it once on entry, so a second game starts with what
   * the first left in its fields, and the game then overwrites it (the
   * score at once, the message as it wipes the field, 21 passes).
   * @param {Uint8Array} screen - The video memory.
   */
  startGame(screen) {
    this.clearPlayArea(screen);
    screen.fill(ScreenComposer.ATTR_STRIP, 0x1800+16*32+2, 0x1800+16*32+2+0x1C);
  } // startGame

  /**
   * The game screen as `$ECA6` leaves it before the first pass of the main
   * loop of the first game: the panel, the cleared play area, the score and
   * the strip of row 16. What the game then draws into it is
   * PlayfieldRenderer's.
   * @param {Uint8Array} screen - The video memory.
   * @param {number} score - The score, shown as nine digits.
   */
  game(screen, score) {
    this.panel(screen);
    this.startGame(screen);
    this.printAt(screen, ScreenComposer.SCORE_ADDRESS, String(score || 0).padStart(9, '0').slice(-9));
  } // game

} // ScreenComposer
