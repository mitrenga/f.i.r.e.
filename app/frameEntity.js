const { AbstractEntity } = await import('./svision/js/abstractEntity.js?ver='+window.srcVersion);
const { TextEntity } = await import('./svision/js/platform/canvas2D/textEntity.js?ver='+window.srcVersion);
const { ZXColor } = await import('./svision/js/platform/canvas2D/zx/zxColor.js?ver='+window.srcVersion);
const { ZXVideoRAMEntity } = await import('./svision/js/platform/canvas2D/zx/zxVideoRAMEntity.js?ver='+window.srcVersion);
// begin code

/**
 * The frame of the remake's own screens and dialogs — about, settings,
 * sounds, the player's name, the hall of fame: the edge of the panel of the
 * original's screen cut to the size of this entity, a cell wide all round,
 * a black inside, and the title cut into the top left of the edge in the
 * letters of the panel's `PAUSE=ESC` (ScreenComposer.frame). It is video
 * memory of its own, so the size goes by cells: the width and the height are
 * multiples of 8.
 *
 * What stands in the frame is added to it as its children (addEntity) and
 * lies over the picture; the inside starts at (frameWidth, frameWidth) and
 * is insideWidth x insideHeight.
 *
 * Without a composer (no data/screen.json) it falls back to a plain cyan
 * edge with the title in the font.
 */
export class FrameEntity extends AbstractEntity {

  /**
   * @param {AbstractEntity} parentEntity - The parent entity.
   * @param {number} x - X position relative to the parent.
   * @param {number} y - Y position relative to the parent.
   * @param {number} width - The width, the edge included; a multiple of 8.
   * @param {number} height - The height, the edge included; a multiple of 8.
   * @param {string} title - The title in the edge: capitals of ScreenComposer.LABEL_GLYPHS.
   * @param {ScreenComposer|null} composer - The composer over data/screen.json.
   */
  constructor(parentEntity, x, y, width, height, title, composer) {
    super(parentEntity, x, y, width, height, false, false);
    this.id = 'FrameEntity';

    this.title = title;
    this.composer = composer || null;
    // the edge all round
    this.frameWidth = 8;
    this.insideWidth = width-2*this.frameWidth;
    this.insideHeight = height-2*this.frameWidth;
    this.pictureEntity = null;
    this.titleEntity = null;
  } // constructor

  init() {
    super.init();
    var f = this.frameWidth;
    if (this.composer) {
      this.pictureEntity = new ZXVideoRAMEntity(this, 0, 0, {col: 0, row: 0, cols: this.width >> 3, rows: this.height >> 3});
      this.addEntity(this.pictureEntity);
    } else {
      this.addEntity(new AbstractEntity(this, 0, 0, this.width, this.height, false, ZXColor.cyan));
      this.addEntity(new AbstractEntity(this, f, f, this.insideWidth, this.insideHeight, false, ZXColor.black));
      this.titleEntity = new TextEntity(this, this.app.fonts.gameFonts8x8, f, 0, this.insideWidth, f, this.title, ZXColor.black, false, {align: 'left'});
      this.addEntity(this.titleEntity);
    }
    this.setTitle(this.title);
  } // init

  /**
   * The title in the top left of the edge; the frame is cut again with it.
   * @param {string} title - Capitals of ScreenComposer.LABEL_GLYPHS, up to 13 (fewer in a narrow frame).
   */
  setTitle(title) {
    this.title = title;
    if (this.pictureEntity) {
      this.composer.frame(this.pictureEntity.videoRAM.bytes, this.width >> 3, this.height >> 3, title, FrameEntity.INSIDE_BLACK);
      this.pictureEntity.invalidate();
    } else if (this.titleEntity) {
      this.titleEntity.text = title;
      this.titleEntity.cleanCache();
    }
  } // setTitle

} // FrameEntity

/** the top left corner of the buttons that stand in the frame, rounded (ButtonEntity cornerMask) */
FrameEntity.BUTTON_CORNER = ['---#', '-###', '-###', '####'];
/** the attribute of the inside: black paper (ScreenComposer.frame leaves its bitmap empty) */
FrameEntity.INSIDE_BLACK = 0x00;
