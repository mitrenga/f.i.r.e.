const { ZXVideoRAMEntity } = await import('./svision/js/platform/canvas2D/zx/zxVideoRAMEntity.js?ver='+window.srcVersion);
const { ScreenLayout } = await import('./screenLayout.js?ver='+window.srcVersion);
const { ScreenComposer } = await import('./screenComposer.js?ver='+window.srcVersion);
const { PlayfieldRenderer } = await import('./playfieldRenderer.js?ver='+window.srcVersion);
// begin code

/**
 * The screen: **all of it**, 256x192 — the play area, row 16 and the panel.
 *
 * The original draws everything straight into video memory, so this is one
 * entity over one memory rather than a play area with a panel entity under
 * it. The memory, the painting and the off-screen cache are svision's
 * {@link ZXVideoRAMEntity} (R-003, R-022); ScreenComposer fills the bytes
 * with conversions of the original's routines out of the original's data,
 * and tools/matchscreen.mjs checks them against the original's video memory.
 *
 * It serves both the **menu** (the original's menu screen with its scrolling
 * message, stepped an interrupt at a time) and the **game**, where every
 * frame of the worker is a list of the original's drawing operations that
 * {@link PlayfieldRenderer} carries out over data/sprites.json
 * (tools/matchsprites.mjs, matchscroll.mjs, matchpanel.mjs).
 */
export class GameAreaEntity extends ZXVideoRAMEntity {

  /**
   * @param {AbstractEntity} parentEntity - The parent entity.
   * @param {number} x - X position relative to the parent.
   * @param {number} y - Y position relative to the parent.
   * @param {ScreenComposer} composer - The composer over data/screen.json.
   */
  constructor(parentEntity, x, y, composer) {
    super(parentEntity, x, y,
          {col: 0, row: 0, cols: ScreenLayout.COLS, rows: ScreenLayout.ROWS});
    this.id = 'GameAreaEntity';

    this.composer = composer;
    // the scrolling message of the menu (ScreenComposer.menu)
    this.scroll = null;
    // what draws the game's frames (newRenderer); the menu has none
    this.renderer = null;
    // the text being typed into the message field or wiped from it (stepMessage)
    this.messageRun = null;
    // ? the counter of the colours of the table (`($5B00)`): the original has
    // what its loader left there, the remake starts at zero
    this.colourCounter = 0;
  } // constructor

  /**
   * Makes the composer out of the data file, or says why it cannot.
   * @param {AbstractModel} model - The model whose data files to read.
   * @returns {ScreenComposer|null}
   */
  static newComposer(model) {
    var data = model.loadDataFile('screen');
    if (!data) {
      return null;
    }
    try {
      // the same glyphs for the remake's own texts (menu, pause panel)
      model.app.setGameFont(data.font);
      var composer = new ScreenComposer(data);
      // the remake pauses on Escape, and its panel says so
      composer.remakePauseLabel();
      return composer;
    } catch (error) {
      console.error(error.message);
      return null;
    }
  } // newComposer

  /**
   * Makes the renderer of the game's frames out of the sprites' data file,
   * or says why it cannot.
   * @param {AbstractModel} model - The model whose data files to read.
   * @param {ScreenComposer} composer - The composer.
   * @returns {PlayfieldRenderer|null}
   */
  static newRenderer(model, composer) {
    var data = model.loadDataFile('sprites');
    if (!data) {
      return null;
    }
    try {
      return new PlayfieldRenderer(composer, data);
    } catch (error) {
      console.error(error.message);
      return null;
    }
  } // newRenderer

  /**
   * The original's menu screen before its first interrupt: the panel, the
   * logo, an empty row for the scrolling message. The original's four lines
   * of text are left out — the remake's menu items stand in their place.
   */
  showMenu() {
    this.scroll = this.composer.menu(this.videoRAM.bytes, {texts: false});
    this.invalidate();
  } // showMenu

  /**
   * As many interrupts of the menu as asked for: the scrolling message of
   * row 16 moves two pixels with each.
   * @param {number} count - How many.
   */
  stepMenu(count) {
    if (!this.scroll || count <= 0) {
      return;
    }
    for (var i = 0; i < count; i++) {
      this.composer.menuInterrupt(this.videoRAM.bytes, this.scroll);
    }
    this.invalidate();
  } // stepMenu

  /**
   * A text of the message field of the panel as the bitmap of its 21 cells,
   * in the game's font and centred.
   *
   * A line of the remake's own may be longer than 21 characters when it
   * marks what can be narrower, as Manic Miner's credit line does: `␣` is a
   * space of 4 pixels and `⋅` a hyphen of 6 (the font's, shorter). Such
   * a line is put into the field pixel by pixel and what does not fit is cut
   * off; the original's texts never take this branch.
   * @param {string} text - Up to 21 characters, or up to 168 pixels with `␣` and `⋅`.
   * @returns {Uint8Array} Eight bytes a cell, top line first.
   */
  messageCells(text) {
    var length = ScreenComposer.MESSAGE_LENGTH;
    var composer = this.composer;
    var cells = new Uint8Array(length*8);
    text = String(text);
    if (!/[␣⋅]/.test(text)) {
      var plain = text.substring(0, length);
      plain = plain.padStart(plain.length+Math.floor((length-plain.length)/2), ' ').padEnd(length, ' ');
      for (var i = 0; i < length; i++) {
        var plainGlyph = (plain.charCodeAt(i)-composer.fontFirst)*8;
        for (var plainLine = 0; plainLine < 8; plainLine++) {
          cells[i*8+plainLine] = composer.font[plainGlyph+plainLine] || 0;
        }
      }
      return cells;
    }
    // the line as columns of pixels: a byte a column, bit 7 = top line
    var columns = [];
    for (var c = 0; c < text.length; c++) {
      var char = text.charAt(c);
      var code = char == '␣' ? 0x20 : (char == '⋅' ? 0x2D : text.charCodeAt(c));
      var glyph = (code-composer.fontFirst)*8;
      // the hyphen loses its end and the empty column behind it
      var cell = char == '␣' ? 4 : (char == '⋅' ? 6 : 8);
      var ink = char == '⋅' ? 5 : 8;
      for (var x = 0; x < cell; x++) {
        var column = 0;
        for (var line = 0; x < ink && line < 8; line++) {
          if ((composer.font[glyph+line] || 0) & (0x80 >> x)) {
            column |= 0x80 >> line;
          }
        }
        columns.push(column);
      }
    }
    columns.length = Math.min(columns.length, length*8);
    var left = (length*8-columns.length) >> 1;
    for (var pixel = 0; pixel < columns.length; pixel++) {
      var at = left+pixel;
      for (var row = 0; row < 8; row++) {
        if (columns[pixel] & (0x80 >> row)) {
          cells[(at >> 3)*8+row] |= 0x80 >> (at & 7);
        }
      }
    }
    return cells;
  } // messageCells

  /**
   * Starts a text in the message field the way the game types its messages
   * (★ `$F6C5`): a cell a pass from the left, the cell just typed shown as
   * a block for that pass. stepMessage does the passes.
   * @param {string} text - The text (messageCells).
   */
  typeMessage(text) {
    this.endMessagePass();
    this.messageRun = {cells: this.messageCells(text), index: 0, cursor: -1, attribute: 0, block: true};
  } // typeMessage

  /**
   * Starts the wiping of the message field the way the game does it
   * (★ `$F6BB`): spaces typed over it a cell a pass, with no block.
   */
  wipeMessage() {
    this.endMessagePass();
    this.messageRun = {cells: new Uint8Array(ScreenComposer.MESSAGE_LENGTH*8), index: 0, cursor: -1, attribute: 0, block: false};
  } // wipeMessage

  /** Takes the block of the last pass off its cell. */
  endMessagePass() {
    var run = this.messageRun;
    if (run && run.cursor >= 0) {
      this.videoRAM.bytes[GameAreaEntity.MESSAGE_ATTRIBUTES+run.cursor] = run.attribute;
      run.cursor = -1;
      this.invalidate();
    }
  } // endMessagePass

  /**
   * One pass of the message field (★ `$F67F`, without its changing colours:
   * the menu keeps the colour of its panel): the next cell of what
   * typeMessage or wipeMessage started.
   */
  stepMessage() {
    var run = this.messageRun;
    if (!run) {
      return;
    }
    this.endMessagePass();
    if (run.index >= ScreenComposer.MESSAGE_LENGTH) {
      this.messageRun = null;
      return;
    }
    var screen = this.videoRAM.bytes;
    var index = run.index++;
    for (var line = 0; line < 8; line++) {
      screen[ScreenComposer.MESSAGE_ADDRESS+index+line*0x100-0x4000] = run.cells[index*8+line];
    }
    if (run.block) {
      run.cursor = index;
      run.attribute = screen[GameAreaEntity.MESSAGE_ATTRIBUTES+index];
      screen[GameAreaEntity.MESSAGE_ATTRIBUTES+index] = GameAreaEntity.ATTR_BLOCK;
    }
    this.invalidate();
  } // stepMessage

  /**
   * The screen of the end of a game (ScreenComposer.gameOver); stepMenu
   * steps its scrolling message.
   * @param {number} score - The score.
   */
  showGameOver(score) {
    this.scroll = this.composer.gameOver(this.videoRAM.bytes, score);
    this.invalidate();
  } // showGameOver

  /** The table's screen with its heading (ScreenComposer.topFive). */
  showTopFive() {
    this.composer.topFive(this.videoRAM.bytes);
    this.colourCounter = 0;
    this.invalidate();
  } // showTopFive

  /** A frame of the colours running up the table (ScreenComposer.rotateColours). */
  rotateColours() {
    this.colourCounter = this.composer.rotateColours(this.videoRAM.bytes, this.colourCounter);
    this.invalidate();
  } // rotateColours

  /**
   * The attribute of a character row's first cell.
   * @param {number} row - 0-23.
   * @returns {number} The attribute.
   */
  rowAttribute(row) {
    return this.videoRAM.bytes[0x1800+row*32];
  } // rowAttribute

  /**
   * The game screen at the start of a game (ScreenComposer.game).
   * @param {number} score - The score.
   */
  showGame(score) {
    this.composer.game(this.videoRAM.bytes, score);
    this.invalidate();
  } // showGame

  /**
   * Takes a frame of the worker: carries out its drawing operations, in
   * their order, over the video memory as the last frame left it — the
   * original's screen is built the same way, pass after pass.
   * @param {Object} state - The 'frame' message of the worker.
   */
  setFrame(state) {
    if (!this.renderer || !state.ops) {
      return;
    }
    this.renderer.draw(this.videoRAM.bytes, state.ops);
    this.invalidate();
  } // setFrame

} // GameAreaEntity

/** ★ `$F689`: the attributes of the message field (row 21, column 9), as an offset into the video memory */
GameAreaEntity.MESSAGE_ATTRIBUTES = 0x5AA9-0x4000;
/** ★ `$F6C5`: the cell being typed, a white block */
GameAreaEntity.ATTR_BLOCK = 0x3F;
