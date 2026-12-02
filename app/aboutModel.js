const { AbstractModel } = await import('./svision/js/abstractModel.js?ver='+window.srcVersion);
const { AbstractEntity } = await import('./svision/js/abstractEntity.js?ver='+window.srcVersion);
const { BorderEntity } = await import('./borderEntity.js?ver='+window.srcVersion);
const { TextEntity } = await import('./svision/js/platform/canvas2D/textEntity.js?ver='+window.srcVersion);
const { ButtonEntity } = await import('./svision/js/platform/canvas2D/buttonEntity.js?ver='+window.srcVersion);
const { ZXColor } = await import('./svision/js/platform/canvas2D/zx/zxColor.js?ver='+window.srcVersion);
const { FrameEntity } = await import('./frameEntity.js?ver='+window.srcVersion);
const { AyPlayer } = await import('./ayPlayer.js?ver='+window.srcVersion);
const { GameAreaEntity } = await import('./gameAreaEntity.js?ver='+window.srcVersion);
// begin code

/**
 * ABOUT GAME as a screen of its own: the remake's frame round the whole
 * desktop with the title in its edge (frameEntity.js), the text in the font
 * of A Day in the Life and the buttons in the game's own font on its black
 * inside.
 *
 * ★ The tune of the original's menu plays here (the remake's own menu is
 * silent): the header 12 of the original's AY player (ayPlayer.js), stepped
 * every frame as the original's menu steps it in its interrupt (`$EB2D`),
 * into the chip of the bus `sounds` at the volume of the game's sounds. It
 * plays only when the browser already lets the page sound — no gesture is
 * asked for here. When the window stops being the one in use ('blurWindow')
 * the screen goes back to the menu as on Escape.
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
    // the tune: the player, when its clock started and the steps made
    this.ayPlayer = null;
    this.tuneStart = false;
    this.tuneSteps = 0;
    this.tuneFrame = 0;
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
    this.loadDataFiles(['global', 'screen', 'music'], (files, error) => this.initData(files, error));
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
    this.aboutEntity.addEntity(new ButtonEntity(this.aboutEntity, fonts, 4, buttonY, 80, buttonHeight, 'MORE INFO', {id: 'openAboutURL'}, ['Enter', 'GamepadOK'], ZXColor.brightYellow, ZXColor.brightBlue, {align: 'center', topMargin: topMargin, cornerMask: FrameEntity.BUTTON_CORNER}));
    this.aboutEntity.addEntity(new ButtonEntity(this.aboutEntity, fonts, w-4-48, buttonY, 48, buttonHeight, 'CLOSE', {id: 'closeAbout'}, ['Escape', 'GamepadExit'], ZXColor.brightYellow, ZXColor.brightBlue, {align: 'center', topMargin: topMargin, cornerMask: FrameEntity.BUTTON_CORNER}));

    this.fetchData('stats.db', false, {});

    // ★ the tune of the original's menu: silence (`$C353`), then the song
    var music = files ? this.loadDataFile('music') : null;
    if (music && !this.app.inputEventsManager.needEventForAudio()) {
      this.sendEvent(0, {id: 'openAudioBus', bus: 'sounds', options: {muted: this.app.muted.sounds}});
      this.ayPlayer = new AyPlayer(music);
      this.ayPlayer.silence();
      this.ayPlayer.start(AboutModel.MENU_TUNE);
    }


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

      case 'blurWindow':
        // the window is no longer the one being used: the screen ends as on
        // Escape, so its tune does not go on playing behind another window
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

  shutdown() {
    super.shutdown();
    this.sendEvent(0, {id: 'closeAllAudioBuses'});
  } // shutdown

  /**
   * Steps the tune to where the original's interrupt would have it by now:
   * a step every 20 ms, the pace of the bus `sounds`. After a stall (a tab
   * in the background) the clock starts again rather than racing to catch
   * up; the tune goes on from where it was.
   * @param {number} timestamp - The model's clock, ms.
   */
  stepTune(timestamp) {
    if (!this.ayPlayer) {
      return;
    }
    if (this.tuneStart === false) {
      this.tuneStart = timestamp;
      this.tuneSteps = 0;
    }
    var due = Math.floor((timestamp-this.tuneStart)/AboutModel.TUNE_STEP_MS)+1;
    var steps = due-this.tuneSteps;
    if (steps > AboutModel.MAX_STEPS) {
      this.tuneStart = timestamp;
      this.tuneSteps = 1;
      steps = 1;
    } else {
      this.tuneSteps = due;
    }
    for (var i = 0; i < steps; i++) {
      this.ayPlayer.step();
      this.app.audioManager.writeFrame(this.tuneFrame++, this.ayPlayer.take());
    }
  } // stepTune

  loopModel(timestamp) {
    super.loopModel(timestamp);

    this.stepTune(timestamp);

    if (this.desktopEntity.modalEntity) {
      this.desktopEntity.modalEntity.loopEntity(timestamp);
    }

    this.drawModel();
  } // loopModel

} // AboutModel

/** ★ the tune of the original's menu: the header 12 of the player's table (`$C83B`) */
AboutModel.MENU_TUNE = 12;
/** a step of the tune: a frame of the bus `sounds`, 50 a second */
AboutModel.TUNE_STEP_MS = 20;
/** the most steps of the tune made in one pass of the loop */
AboutModel.MAX_STEPS = 10;
