const { AbstractEntity } = await import('./svision/js/abstractEntity.js?ver='+window.srcVersion);
const { TextEntity } = await import('./svision/js/platform/canvas2D/textEntity.js?ver='+window.srcVersion);
const { ButtonEntity } = await import('./svision/js/platform/canvas2D/buttonEntity.js?ver='+window.srcVersion);
const { MenuEntity } = await import('./svision/js/platform/canvas2D/menuEntity.js?ver='+window.srcVersion);
const { ZXColor } = await import('./svision/js/platform/canvas2D/zx/zxColor.js?ver='+window.srcVersion);
const { ZXVideoRAMEntity } = await import('./svision/js/platform/canvas2D/zx/zxVideoRAMEntity.js?ver='+window.srcVersion);
// begin code

/**
 * The pause panel. ★ The original pauses too — CAPS SHIFT + SPACE (`$ED23`
 * → `$E942`, `PAUSE=CAPS+SPACE` on its panel) — with `Q TO QUIT, ENTER TO
 * CONTINUE`; RESUME / SOUNDS / EXIT is the remake's own panel on Escape, as
 * with its siblings (ZADANI chap. 10).
 *
 * The look is the **panel's own** (the one with the score and the message
 * at the bottom of the screen): its edge shortened to the size of this
 * entity, its bright cyan inside with the blue line round it, and the title
 * cut into the top edge in the letters of the panel's `PAUSE=ESC` — all of
 * it video memory built by ScreenComposer.frame out of the original's
 * picture. The items are in the game's own font (app.fonts.gameFonts8x8),
 * blue on the cyan, the selected one bright yellow on a blue bar as the
 * panel's `Score` is. 160 x 72 px, its top left corner on the cell grid
 * (48, 32, gameModel.js) — over the play area, clear of the panel.
 *
 * Without a composer (no data/screen.json) it falls back to a plain cyan
 * frame with the title in the font.
 */
export class PauseGameEntity extends AbstractEntity {

  constructor(parentEntity, x, y, width, height, title, exitModel, composer) {
    super(parentEntity, x, y, width, height, false, false);
    this.id = 'PauseGameEntity';

    this.title = title;
    this.composer = composer || null;
    this.exitModel = exitModel;
    this.menuItems = [
      {t1: 'RESUME GAME', event: {id: 'closePauseGame'}},
      {t1: 'SOUNDS', event: {id: 'changeSoundsState'}},
      {t1: 'EXIT GAME', event: {id: 'exitGame'}}
    ];
    // the frame all round, the title in its top band
    this.frameWidth = 8;
    // the selection bar keeps the frame's own width from the frame on every
    // side: the cyan inside is 144 x 56, so 8 px all round and three rows
    // of 12 px, 14 px apart (8 + 12 + 2 + 12 + 2 + 12 + 8 = 56). itemPitch
    // has to be set, the menu's own is 16
    this.menuOptions = {
      fonts: this.app.fonts.gameFonts8x8,
      leftMargin: 8,
      rightMargin: 8,
      topMargin: 8,
      itemHeight: 12,
      itemPitch: 14,
      t1LeftMargin: 3,
      t1TopMargin: 2,
      t2Width: 48,
      t2RightMargin: 3,
      t2TopMargin: 2,
      // ★ the panel's colours: blue and bright yellow on bright cyan
      // (attributes `$4D`, `$4E`)
      textColor: ZXColor.brightBlue,
      selectionTextColor: ZXColor.brightYellow,
      selectionBarColor: ZXColor.brightBlue,
      hoverColor: '#0000001e',
      selectionHoverColor: false,
      clickColor: '#0000002e',
      selectionClickColor: false
    };
  } // constructor

  init() {
    super.init();
    var f = this.frameWidth;
    if (this.composer) {
      // the panel's frame with the title in its top edge, in video memory of
      // its own
      var cols = this.width >> 3, rows = this.height >> 3;
      var frameEntity = new ZXVideoRAMEntity(this, 0, 0, {col: 0, row: 0, cols: cols, rows: rows});
      this.composer.frame(frameEntity.videoRAM.bytes, cols, rows, this.title);
      this.addEntity(frameEntity);
      this.addEntity(new MenuEntity(this, f, f, this.width-2*f, this.height-2*f, false, this.menuOptions, this, this.getMenuData));
    } else {
      this.addEntity(new AbstractEntity(this, 0, 0, this.width, this.height, false, ZXColor.cyan));
      this.addEntity(new TextEntity(this, this.app.fonts.gameFonts8x8, 0, 0, this.width, f, this.title, ZXColor.black, false, {align: 'center'}));
      this.addEntity(new MenuEntity(this, f, f, this.width-2*f, this.height-2*f, ZXColor.brightCyan, this.menuOptions, this, this.getMenuData));
    }
  } // init

  getMenuData(self, key, row) {
    switch (key) {
      
      case 'numberOfItems':
        return self.menuItems.length;

      case 't2':
        switch (row) {
          case 1:
            return self.app.muted.sounds ? 'MUTE' : 'ON';
        }
        break;

      default:
        if (key in self.menuItems[row]) {
          return self.menuItems[row][key];
        }
        break;

    }
    return '';
  } // getMenuData

  handleEvent(event) {
    if (super.handleEvent(event)) {
      return true;
    }

    switch (event.id) {

      case 'keyPress':
        switch (event.key) {
          case 'Escape':
            this.sendEvent(-1, 1, {id: 'continueGame'});
            this.destroy();
            return true;
        }
        break;

      case 'closePauseGame':
        this.sendEvent(-1, 1, {id: 'continueGame'});
        this.destroy();
        return true;
        
      case 'changeSoundsState':
        this.app.muted.sounds = !this.app.muted.sounds;
        this.sendEvent(0, 0, {id: 'muteAudioBus', bus: 'sounds', muted: this.app.muted.sounds});
        this.sendEvent(1, 0, {id: 'refreshMenu'});
        return true;

      case 'exitGame':
        this.app.setModel(this.exitModel);
        return true;
    }

    return false;
  } // handleEvent

} // PauseGameEntity
