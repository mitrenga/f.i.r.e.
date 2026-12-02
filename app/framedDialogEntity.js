const { FrameEntity } = await import('./frameEntity.js?ver='+window.srcVersion);
const { ButtonEntity } = await import('./svision/js/platform/canvas2D/buttonEntity.js?ver='+window.srcVersion);
const { KeyboardEntity } = await import('./svision/js/platform/canvas2D/keyboardEntity.js?ver='+window.srcVersion);
// begin code

/**
 * A dialog of svision (SOUNDS — ZXVolumeEntity; later SETTINGS and PLAYER
 * NAME) in the remake's frame (frameEntity.js) in place of svision's window
 * (DialogEntity): the title in the edge of the frame and the contents the
 * factory makes for it on the black inside.
 *
 * It stands in for the window in every way the contents and their owner
 * know it: it is transparent to the events the contents send up
 * (`passesEventsUp`), ticks the contents, and goes with them — when they are
 * destroyed or send 'contentClosed' on closing themselves (CLOSE, Escape).
 *
 * The buttons of the contents get the round corners of ABOUT GAME's
 * (BUTTON_CORNER): svision's dialogs have no option for it, so the mask is
 * set on the buttons of the whole tree before it draws — the buttons of
 * dialogs the contents open later too, the keys of a keyboard not.
 */
export class FramedDialogEntity extends FrameEntity {

  /**
   * @param {AbstractEntity} parentEntity - The desktop.
   * @param {number} x - X position; with y, width and height a multiple of 8.
   * @param {number} y - Y position.
   * @param {number} width - The width, the edge included.
   * @param {number} height - The height, the edge included.
   * @param {string} title - The title in the edge (FrameEntity).
   * @param {ScreenComposer|null} composer - The composer over data/screen.json.
   * @param {Function} contentFactory - Called with this window, returns the contents for (innerX, innerY), innerWidth x innerHeight.
   */
  constructor(parentEntity, x, y, width, height, title, composer, contentFactory) {
    super(parentEntity, x, y, width, height, title, composer);
    this.id = 'FramedDialogEntity';
    this.passesEventsUp = true;

    this.contentFactory = contentFactory;
    this.contentEntity = null;
    this.closing = false;
    // the contents keep 4 px from the edge on the sides and at the bottom,
    // as the text and the buttons of ABOUT GAME do (svision puts CLOSE 2 px
    // above the bottom of the contents)
    this.innerX = this.frameWidth+4;
    this.innerY = this.frameWidth+4;
    this.innerWidth = this.insideWidth-8;
    this.innerHeight = this.insideHeight-4-2;
  } // constructor

  init() {
    super.init();
    this.contentEntity = this.contentFactory(this);
    this.addEntity(this.contentEntity);
  } // init

  /**
   * The corners of BUTTON_CORNER on every button under the entity, the keys
   * of a keyboard left square.
   * @param {AbstractEntity} entity - Where to start.
   */
  roundButtons(entity) {
    entity.entities.forEach((child) => {
      if (child instanceof KeyboardEntity) {
        return;
      }
      if (child instanceof ButtonEntity) {
        child.cornerMask = FramedDialogEntity.BUTTON_CORNER;
      }
      this.roundButtons(child);
    });
  } // roundButtons

  drawEntity() {
    if (this.contentEntity) {
      this.roundButtons(this.contentEntity);
    }
    super.drawEntity();
  } // drawEntity

  /**
   * The contents tick on their own (gamepad polling, sliding labels); the
   * owner ticks its modal, this window, which passes the tick on.
   * @param {number} timestamp - The current frame timestamp.
   */
  loopEntity(timestamp) {
    if (this.contentEntity) {
      this.contentEntity.loopEntity(timestamp);
    }
  } // loopEntity

  /** Closes the window, once; the contents go with it. */
  close() {
    if (!this.closing) {
      this.closing = true;
      this.destroy();
    }
  } // close

  handleEvent(event) {
    if (event.id == 'destroy' && event.entity === this.contentEntity) {
      // the contents are destroyed: the window goes with them
      super.handleEvent(event);
      this.close();
      return true;
    }
    if (super.handleEvent(event)) {
      return true;
    }
    if (event.id == 'contentClosed') {
      this.close();
      return true;
    }
    return false;
  } // handleEvent

} // FramedDialogEntity

/** the top left corner of the buttons, rounded (ButtonEntity cornerMask) */
FramedDialogEntity.BUTTON_CORNER = ['---#', '-###', '-###', '####'];
