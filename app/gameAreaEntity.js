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
   * A text in the message field of the panel, in the game's font, centred in
   * its 21 characters.
   * @param {string} text - Up to 21 characters.
   */
  setMessage(text) {
    var length = ScreenComposer.MESSAGE_LENGTH;
    var line = String(text).substring(0, length);
    line = line.padStart(line.length+Math.floor((length-line.length)/2), ' ').padEnd(length, ' ');
    this.composer.printAt(this.videoRAM.bytes, ScreenComposer.MESSAGE_ADDRESS, line);
    this.invalidate();
  } // setMessage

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
