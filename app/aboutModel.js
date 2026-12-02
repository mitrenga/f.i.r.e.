const { AbstractModel } = await import('./svision/js/abstractModel.js?ver='+window.srcVersion);
const { AbstractEntity } = await import('./svision/js/abstractEntity.js?ver='+window.srcVersion);
const { BorderEntity } = await import('./borderEntity.js?ver='+window.srcVersion);
const { TextEntity } = await import('./svision/js/platform/canvas2D/textEntity.js?ver='+window.srcVersion);
const { ButtonEntity } = await import('./svision/js/platform/canvas2D/buttonEntity.js?ver='+window.srcVersion);
const { ZXColor } = await import('./svision/js/platform/canvas2D/zx/zxColor.js?ver='+window.srcVersion);
const { FrameEntity } = await import('./frameEntity.js?ver='+window.srcVersion);
const { GameAreaEntity } = await import('./gameAreaEntity.js?ver='+window.srcVersion);
// begin code

/**
 * ABOUT GAME as a screen of its own: the remake's frame round the whole
 * desktop with the title in its edge (frameEntity.js), the text in the font
 * of A Day in the Life and the buttons in the game's own font on its black
 * inside. Silent like the menu.
 *
 * The title keeps the dialog's counter: five clicks on it show the game
 * statistics from the server, five more the system information, five more the
 * text again. CLOSE (Escape, GamepadExit) goes back to the menu, MORE INFO
 * (Enter, GamepadOK) opens the about page.
 */
export class AboutModel extends AbstractModel {

  constructor(app) {
    super(app);
    this.id = 'AboutModel';

    this.screenEntity = null;
    this.gameInfoEntity = null;
    this.titleEntity = null;
    this.subtitleEntity = null;
    this.aboutEntity = null;

    // the frame is a cell wide all round; the panel is its inside
    this.frameEntity = null;
    this.composer = null;
    this.title = 'ABOUT GAME';
    this.panelX = 8;
    this.panelY = 8;
    this.panelWidth = 30*8;
    this.panelHeight = 22*8;

    this.aboutText = 'F.I.R.E. (Fast, Ingenious and Risky Elimination) is a remake of the 1988 ZX▭Spectrum ' +
                    'shoot \'em up by František Fuka (Fuxoft), in its 128K version.\n' +
                    'Fly through the waves of enemies, collect the bonuses they leave behind and turn them ' +
                    'into speed, multiple shots, a laser or a shield with SELECT.\n' +
                    'The high scores are kept in the hall of fame on the server.';
    this.statsText = 'error:\nstatistics data not available!';
    this.clickCounter = 0;
  } // constructor

  newBorderEntity() {
    // no X in the border: CLOSE and the ESC of the panel go back to the menu
    return new BorderEntity(false, false);
  } // newBorderEntity

  init() {
    super.init();

    this.borderEntity.bkColor = ZXColor.black;
    this.desktopEntity.bkColor = ZXColor.black;

    // the data files: at once from localStorage, or from the server when
    // they are missing there (R-062)
    this.loadDataFiles(['global', 'screen'], (files, error) => this.initData(files, error));
  } // init

  /**
   * The part of init() that needs the data files. Runs inside init() when
   * they are in localStorage, later when they had to come from the server.
   * @param {Object|null} files - The data files, or null.
   * @param {Error} [error] - Why they are missing.
   */
  initData(files, error) {
    if (this.app.model !== this) {
      return;
    }
    if (!files) {
      this.app.showErrorMessage(error ? error.message : 'Game data could not be loaded.', 'restart');
    }
    var w = this.panelWidth, h = this.panelHeight;
    var fonts = this.app.fonts.gameFonts8x8;
    // the frame round the whole desktop (the composer brings the game's
    // font with it)
    this.composer = files ? GameAreaEntity.newComposer(this) : null;
    this.frameEntity = new FrameEntity(this.desktopEntity, 0, 0, this.desktopWidth, this.desktopHeight, this.title, this.composer);
    this.desktopEntity.addEntity(this.frameEntity);
    // the title in the edge counts the clicks (clickLabel); it shows nothing itself
    this.desktopEntity.addEntity(new ButtonEntity(this.desktopEntity, fonts, 8, 0, 72, 8, '', {id: 'clickLabel'}, [], false, false, {hoverColor: false, clickColor: false}));

    this.aboutEntity = new AbstractEntity(this.desktopEntity, this.panelX, this.panelY, w, h, false, false);
    this.desktopEntity.addEntity(this.aboutEntity);
    // the buttons as CANCEL / OK of the player name dialog draw them
    // (PlayerNameEntity): the font's height plus 8, the text 4 px down; 4 px
    // from the blue line round the inside, as the text is. The text is the
    // font of A Day in the Life set proportionally (gameApp.js) and ends above the buttons
    var buttonHeight = fonts.charsHeight+8;
    var buttonY = h-buttonHeight-4;
    var topMargin = Math.floor((buttonHeight-fonts.charsHeight)/2);
    // bright white on the black inside; the buttons in the panel's colours,
    // bright yellow on a blue bar
    this.aboutEntity.addEntity(new TextEntity(this.aboutEntity, this.app.fonts.aboutFonts8x8, 4, 5, w-8, buttonY-5-2, this.aboutText, ZXColor.brightWhite, false, {align: 'justify', textWrap: true, member: 'aboutText'}));
    this.aboutEntity.addEntity(new ButtonEntity(this.aboutEntity, fonts, 4, buttonY, 80, buttonHeight, 'MORE INFO', {id: 'openAboutURL'}, ['Enter', 'GamepadOK'], ZXColor.brightYellow, ZXColor.brightBlue, {align: 'center', topMargin: topMargin, cornerMask: AboutModel.BUTTON_CORNER}));
    this.aboutEntity.addEntity(new ButtonEntity(this.aboutEntity, fonts, w-4-48, buttonY, 48, buttonHeight, 'CLOSE', {id: 'closeAbout'}, ['Escape', 'GamepadExit'], ZXColor.brightYellow, ZXColor.brightBlue, {align: 'center', topMargin: topMargin, cornerMask: AboutModel.BUTTON_CORNER}));

    this.fetchData('stats.db', false, {});


    this.app.stack.flashState = false;
    this.sendEvent(330, {id: 'changeFlashState'});
  } // initData

  /**
   * The title in the top left of the frame's edge.
   * @param {string} title - Capitals of ScreenComposer.LABEL_GLYPHS.
   */
  setTitle(title) {
    this.title = title;
    if (this.frameEntity) {
      this.frameEntity.setTitle(title);
    }
  } // setTitle

  setData(data) {
    this.statsText = '';
    Object.entries(data.data).forEach(([periodKey, periodValue]) => {
      this.statsText += periodKey + ': [';
      Object.entries(periodValue).forEach(([key, value]) => {
        this.statsText += key + ':' + value + ', ';
      });
      this.statsText = this.statsText.slice(0, -2) + ']\n';
    });
  } // setData

  errorData(error) {
  } // errorData

  /**
   * Switches the panel between the about text, the statistics and the system
   * information, by the count of clicks on the title bar.
   * @returns {void}
   */
  updateAbout() {
    switch (Math.floor(this.clickCounter/5)) {
      case 1:
        this.setTitle('GAME STATS');
        this.sendEvent(0, {id: 'updateEntity', member: 'aboutText', text: this.statsText});
        break;
      case 2:
        this.setTitle('SYSTEM INFO');
        var ipLabelSeparator = ' ';
        if (window.clientIP.indexOf(':') >= 0) {
          ipLabelSeparator = '\n';
        }
        var sysInfoText =
          'version: ' + this.app.version + '\n' +
          'element: ' + this.app.element.clientWidth + ' x ' + this.app.element.clientHeight + '\n' +
          'canvas: ' + this.app.element.width + ' x ' + this.app.element.height + '\n' +
          'ratio: ' + this.app.layout.ratio + '\n' +
          'ip:' + ipLabelSeparator + window.clientIP + '\n';
        this.sendEvent(0, {id: 'updateEntity', member: 'aboutText', text: sysInfoText});
        break;
      default:
        this.setTitle('ABOUT GAME');
        this.sendEvent(0, {id: 'updateEntity', member: 'aboutText', text: this.aboutText});
        break;
    }
  } // updateAbout

  handleEvent(event) {
    if (super.handleEvent(event)) {
      return true;
    }

    switch (event.id) {
      case 'changeFlashState':
        this.app.stack.flashState = !this.app.stack.flashState;
        this.sendEvent(330, {id: 'changeFlashState'});
        return true;

      case 'closeAbout':
        this.app.setModel('MenuModel');
        return true;

      case 'openAboutURL':
        window.location.href = 'about';
        return true;

      case 'clickLabel':
        if (this.clickCounter < 14) {
          this.clickCounter++;
        } else {
          this.clickCounter = 0;
        }
        if (this.clickCounter%5 == 0) {
          this.updateAbout();
        }
        return true;

      case 'resizeModel':
        if (this.clickCounter > 9) {
          this.updateAbout();
        }
        return false;
    }

    return false;
  } // handleEvent

  loopModel(timestamp) {
    super.loopModel(timestamp);

    if (this.desktopEntity.modalEntity) {
      this.desktopEntity.modalEntity.loopEntity(timestamp);
    }

    this.drawModel();
  } // loopModel

} // AboutModel

/** the top left corner of the buttons, rounded (ButtonEntity cornerMask) */
AboutModel.BUTTON_CORNER = ['---#', '-###', '-###', '####'];
