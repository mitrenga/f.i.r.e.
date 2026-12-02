const { AbstractModel } = await import('./svision/js/abstractModel.js?ver='+window.srcVersion);
const { BorderEntity } = await import('./borderEntity.js?ver='+window.srcVersion);
const { TextEntity } = await import('./svision/js/platform/canvas2D/textEntity.js?ver='+window.srcVersion);
const { ButtonEntity } = await import('./svision/js/platform/canvas2D/buttonEntity.js?ver='+window.srcVersion);
const { MenuEntity } = await import('./svision/js/platform/canvas2D/menuEntity.js?ver='+window.srcVersion);
const { ZXPlayerNameEntity } = await import('./svision/js/platform/canvas2D/zx/zxPlayerNameEntity.js?ver='+window.srcVersion);
const { FramedDialogEntity } = await import('./framedDialogEntity.js?ver='+window.srcVersion);
const { ZXVolumeEntity } = await import('./svision/js/platform/canvas2D/zx/zxVolumeEntity.js?ver='+window.srcVersion);
const { ZXSettingsEntity } = await import('./svision/js/platform/canvas2D/zx/zxSettingsEntity.js?ver='+window.srcVersion);
const { ZXWaitForAudioEventEntity } = await import('./svision/js/platform/canvas2D/zx/zxWaitForAudioEventEntity.js?ver='+window.srcVersion);
const { ZXColor } = await import('./svision/js/platform/canvas2D/zx/zxColor.js?ver='+window.srcVersion);
const { ZXDialogEntity } = await import('./svision/js/platform/canvas2D/zx/zxDialogEntity.js?ver='+window.srcVersion);
const { ZXDialogProperties } = await import('./svision/js/platform/canvas2D/zx/zxDialogProperties.js?ver='+window.srcVersion);
const { DialogTheme } = await import('./svision/js/platform/canvas2D/dialogs/dialogTheme.js?ver='+window.srcVersion);
const { GameAreaEntity } = await import('./gameAreaEntity.js?ver='+window.srcVersion);
const { ScreenLayout } = await import('./screenLayout.js?ver='+window.srcVersion);
// begin code

/**
 * Main menu, the same structure as the other ZX remakes, **on the
 * original's own menu screen**: the `FIRE` logo in the top third, the
 * scrolling message on row 16 and the panel below it, all built by
 * ScreenComposer out of the original's data with conversions of its routines
 * (tools/matchscreen.mjs checks that screen against the original's video
 * memory interrupt by interrupt).
 *
 * ★ The original's menu has four lines of text in rows 8-14 (`COPYRIGHT
 * FUXOFT 1988`, `PRESS FIRE TO START`, `PRESS R TO REDEFINE KEYS`, `PRESS S
 * FOR SOUND`); the remake's seven items stand in their place, in two columns
 * as in Booty — the player name, the hall of fame on the server, SOUNDS,
 * SETTINGS, LOAD TAPE and ABOUT GAME are the remake's own, as with its
 * siblings — in the game's font and the original's bright green, with what
 * they are set to in cyan. The original's copyright line moves into the
 * **message field of the panel**, in the game's font, where it takes turns
 * with the remake's own lines; the version is the eighth cell of the menu.
 *
 * ★ The scrolling message is stepped as the original's interrupt steps it:
 * two pixels a frame of the 128K (50.02 Hz), a new character every fourth
 * frame. ? Its text is the original's less the author's address and
 * telephone of 1988, which wait for the operator's decision (ZADANI
 * chap. 10, tools/dumpscreen.py).
 *
 * The menu is silent (R-024); the original's AY tune under it is M6. Items
 * that need sound go through ZXWaitForAudioEventEntity first when the
 * browser wants a user gesture.
 */
export class MenuModel extends AbstractModel {

  constructor(app, selectionItem) {
    super(app);
    this.id = 'MenuModel';

    // the items in the order MenuEntity lays them out, by rows of two: the
    // left column is START GAME, SOUNDS, SETTINGS, ABOUT GAME, the right one
    // HALL OF FAME, PLAYER, LOAD TAPE — and the version in the cell left
    // over (initData). gameApp.setModel knows the indices
    this.menuItems = [
      {t1: 'START GAME', event: {id: 'startGame'}},
      {t1: 'HALL OF FAME', event: {id: 'showHallOfFame'}},
      {t1: 'SOUNDS', event: {id: 'setSounds'}},
      {t1: 'PLAYER', event: {id: 'setPlayerName'}},
      {t1: 'SETTINGS', event: {id: 'setSettings'}},
      {t1: 'LOAD TAPE', event: {id: 'startTapeLoading'}},
      {t1: 'ABOUT GAME', event: {id: 'showAbout'}}
    ];
    // ★ the colours are the original's menu texts' (`$EBC0`): its lines are
    // bright green ($44); what an item is set to — the volume, the player's
    // name — and the version are bright cyan (colourValues)
    this.valueColor = ZXColor.brightCyan;
    this.menuOptions = {
      // the game's own font, the one of the scrolling message and of the
      // message field of the panel
      fonts: this.app.fonts.gameFonts8x8,
      // two columns by rows as in Booty, the labels centred in them; four
      // rows of 12 px (the text and 2 px over and under it), 16 px apart, in the eight character rows 8-15 between
      // the logo and the scrolling message (MENU_Y). The columns are 122 px:
      // 15 characters of the font. No item has a value of its own
      // (getMenuData): the volume and the player's name are in the labels
      leftMargin: 4,
      rightMargin: 4,
      topMargin: 0,
      columns: 2,
      columnGap: 4,
      itemHeight: 12,
      itemPitch: 16,
      t1LeftMargin: 0,
      t1Align: 'center',
      t1TopMargin: 2,
      t2Width: 122,
      t2RightMargin: 0,
      t2TopMargin: 2,
      textColor: ZXColor.brightGreen,
      // the selected item keeps its colours, on a blue bar
      selectionTextColor: false,
      selectionBarColor: ZXColor.blue,
      hoverColor: '#333333ff',
      selectionHoverColor: false,
      clickColor: '#444444ff',
      selectionClickColor: false,
      selection: selectionItem
    };
    // the dialogs opened from the menu: a black window with the title in
    // bright red over the menu screen. The contents come from svision and are
    // laid out for 200 x 124 px; the window has no frame, only the title bar.
    // What is not set here is the default of ZXDialogProperties (the look of
    // Manic Miner); the geometry is Jetpac's
    this.dialogProperties = ZXDialogProperties.merge({
      x: 32,
      y: 42,
      width: 192,
      height: 126,
      frameWidth: 0,
      titleColor: ZXColor.brightRed,
      bkColor: ZXColor.black,
      fonts: 'zxFonts8x8',
      theme: {
        buttonFont: 'zxFonts8x8',
        penColor: ZXColor.brightWhite,
        valueColor: ZXColor.brightCyan,
        selectionColor: ZXColor.brightYellow,
        selectionPenColor: ZXColor.black,
        hoverColor: '#333333ff',
        clickColor: '#444444ff',
        separatorColor: ZXColor.brightWhite,
        iconColor: ZXColor.brightCyan,
        sliderColor: ZXColor.brightWhite,
        keyboardButtonsBkColor: ZXColor.brightCyan,
        // the default keyboard is 194 px wide, the panel 192: the rows are
        // shifted by 5 instead of 9 and the wide keys narrowed, so the widest
        // row is exactly 192
        keyboardLayout: {
          action: 'update',
          options: {
            rows: [{shiftX: 0}, {shiftX: 5}, {shiftX: 10}, {shiftX: 0}],
            buttons: {
              '⇧': {width: 19},
              ' ': {width: 21}
            }
          }
        }
      },
      // the remap dialog covers the whole settings window, its title bar
      // included
      clipsChildren: false,
      remapKeys: {
        x: 0,
        y: -9,
        width: 192,
        height: 126,
        frameWidth: 0,
        titleColor: ZXColor.brightRed,
        bkColor: ZXColor.black,
        theme: {
          penColor: ZXColor.brightWhite,
          valueColor: ZXColor.brightCyan,
          // the field awaiting the key: black cursor on cyan
          selectionColor: ZXColor.cyan,
          selectionPenColor: ZXColor.black
        }
      },
      // the gesture for audio: black on yellow
      waitForAudioEvent: {frameColor: ZXColor.black, bkColor: ZXColor.brightYellow, theme: {penColor: ZXColor.black}}
    });

    // SETTINGS stands in the remake's frame (openFramedDialog), so the
    // window's place and size do not apply. Its fonts are those of ABOUT
    // GAME — the texts in the font of A Day in the Life, the buttons in the
    // game's own. The contents keep 4 px from the frame; the remap dialog
    // covers the whole inside of the frame (240 x 176), the list of gamepads
    // drops where the contents put it
    this.settingsProperties = DialogTheme.mergeDeep(this.dialogProperties, {
      remapKeys: {
        x: -4,
        y: -4,
        width: 240,
        height: 176,
        fonts: 'gameFonts8x8',
        theme: {labelFont: 'aboutFonts8x8', buttonFont: 'gameFonts8x8'}
      },
      selectingGamepad: {
        height: 106,
        fonts: 'gameFonts8x8',
        theme: {labelFont: 'aboutFonts8x8'}
      },
      theme: {labelFont: 'aboutFonts8x8', buttonFont: 'gameFonts8x8'}
    });
    // SOUNDS stands in the remake's frame (openFramedDialog), so the window's
    // place and size do not apply; its fonts are those of ABOUT GAME — the
    // texts in the font of A Day in the Life, the buttons in the game's own
    this.soundsProperties = DialogTheme.mergeDeep(this.dialogProperties, {
      theme: {labelFont: 'aboutFonts8x8', buttonFont: 'gameFonts8x8', stepFont: 'gameFonts8x8'}
    });
    // PLAYER NAME stands in the remake's frame too, in the fonts of ABOUT
    // GAME: the prompt and the name in the font of A Day in the Life (the
    // name as the hall of fame shows it), the buttons in the game's own. The
    // keys of the keyboard keep the library's font of key caps
    this.playerNameProperties = DialogTheme.mergeDeep(this.dialogProperties, {
      theme: {
        labelFont: 'aboutFonts8x8',
        inputFont: 'aboutFonts8x8',
        buttonFont: 'gameFonts8x8',
        inputBlockShift: 5,
        keyboardButtonsBkColor: ZXColor.brightWhite,
        keyboardButtonsShiftColor: ZXColor.brightYellow
      }
    });

    this.versionEntity = null;
    this.menuEntity = null;
    this.newVersionAvailable = false;
    // the window of the dialog open from the menu (openDialog), while it lasts
    this.dialogEntity = null;
    // the original's menu screen (GameAreaEntity.showMenu)
    this.screenEntity = null;
    // the clock of the scrolling message: when it started and how many
    // interrupts have been stepped since
    this.scrollStart = false;
    this.scrollSteps = 0;
    // what the message field of the panel says, in turns (stepMessage):
    // ★ the first is the original's own line (`$EBC4`), the others the
    // remake's (`␣` and `⋅` are a narrow space and hyphen, GameAreaEntity.messageCells)
    this.messages = ['COPYRIGHT FUXOFT 1988', 'REMAKE BY L. MITRENGA', 'LICENCE␣CC␣BY⋅NC⋅SA␣4.0'];
    this.message = 0;
    // the passes of the message field: frames waiting for a pass, and the
    // pass within the turn of the line
    this.messageFrames = 0;
    this.messagePass = 0;
  } // constructor

  newBorderEntity() {
    return new BorderEntity(false, false);
  } // newBorderEntity

  init() {
    super.init();

    // ★ `$EC47`: XOR A / OUT ($FE),A — the border is black
    this.borderEntity.bkColor = ZXColor.black;
    this.desktopEntity.bkColor = ZXColor.black;

    // the data files: at once from localStorage, or from the server when
    // they are missing there (R-062)
    // (`music` for the sample of the SOUNDS dialog: an effect of the game)
    this.loadDataFiles(['screen', 'music'], (files, error) => this.initData(files, error));

    this.sendEvent(0, {id: 'closeAllAudioBuses'});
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
    var composer = GameAreaEntity.newComposer(this);
    if (composer) {
      this.screenEntity = new GameAreaEntity(this.desktopEntity, 0, 0, composer);
      this.desktopEntity.addEntity(this.screenEntity);
      this.screenEntity.showMenu();
    } else {
      this.desktopEntity.addEntity(new TextEntity(this.desktopEntity, this.app.fonts.zxFonts8x8, 0, 2*8, this.desktopWidth, 8, 'F.I.R.E.', ZXColor.brightWhite, false, {align: 'center'}));
      this.desktopEntity.addEntity(new TextEntity(this.desktopEntity, this.app.fonts.fonts5x5, 8, 4*8, this.desktopWidth-16, 24,
        'GAME DATA MISSING (data/screen.json). RUN tools/dumpscreen.py.', ZXColor.brightGreen, false, {align: 'center', textWrap: true}));
    }
    // rows 8-15: under the logo, above the scrolling message
    var o = this.menuOptions;
    var rows = Math.ceil((this.menuItems.length+1)/o.columns);
    this.menuEntity = new MenuEntity(this.desktopEntity, 0, MenuModel.MENU_Y, this.desktopWidth, (rows-1)*o.itemPitch+o.itemHeight, false, o, this, this.getMenuData);
    this.desktopEntity.addEntity(this.menuEntity);
    this.colourValues();

    // the version in the cell the seven items leave free, the last of the
    // right column; a button, because a newer version on the server turns it
    // into UPGRADE !
    var cell = this.menuItems.length;
    this.versionEntity = new ButtonEntity(this.desktopEntity, o.fonts, this.menuEntity.itemX(cell), MenuModel.MENU_Y+this.menuEntity.itemY(cell), this.menuEntity.options.itemWidth, o.itemHeight, 'v'+this.app.version, {id: 'upgradeApp'}, [], ZXColor.brightWhite, false, {align: 'center', topMargin: o.t1TopMargin});
    this.desktopEntity.addEntity(this.versionEntity);
    // suppress the hover/click colors resolved in init(), so the button always
    // looks like plain text
    this.versionEntity.hoverColor = false;
    this.versionEntity.clickColor = false;
    this.checkServerVersion();

    // the flash clock of the ZX attributes (app.stack.flashState, 330 ms like
    // the ROM's 16 frames): the blinking cursor of the remap dialog and of the
    // player name input reads it, so the menu has to keep it going like every
    // other model
    this.app.stack.flashState = false;
    this.sendEvent(330, {id: 'changeFlashState'});
  } // initData

  checkServerVersion() {
    var receiver = {
      id: this.id+'Version',
      fetchDataId: '',
      setData: (data) => {
        if (data.data.version && data.data.version !== 'unknown' && data.data.version !== this.app.version) {
          this.newVersionAvailable = true;
          this.showVersion();
        }
      },
      errorData: () => {}
    };
    receiver.fetchDataId = this.app.fetchData('version.db', false, {}, receiver);
  } // checkServerVersion

  getMenuData(self, key, row) {
    switch (key) {

      case 'numberOfItems':
        return self.menuItems.length;

      // no values of their own, as in Booty: the volume and the player's
      // name are part of the label (SOUNDS: 50%, PLAYER: JIM); a name too
      // long for PLAYER: in its column stands alone
      case 't1':
        switch (row) {
          case MenuModel.ITEM_SOUNDS:
            return self.menuItems[row].t1+': '+ZXVolumeEntity.levelText(self.app.audioManager.volume.sounds);
          case MenuModel.ITEM_PLAYER:
            if (!self.app.playerName) {
              return self.menuItems[row].t1;
            }
            var label = self.menuItems[row].t1+': '+self.app.playerName;
            return self.labelFits(label) ? label : self.app.playerName;
        }
        return self.menuItems[row].t1;

      default:
        if (key in self.menuItems[row]) {
          return self.menuItems[row][key];
        }
        break;

    }
    return '';
  } // getMenuData

  /**
   * Whether a label fits its column of the menu: its width in the menu's font,
   * counted as TextEntity.lineWidth() counts it, after the label's left margin.
   * @param {string} text - The label.
   * @returns {boolean}
   */
  labelFits(text) {
    var o = this.menuEntity.options, width = 0;
    for (var i = 0; i < text.length; i++) {
      if (i > 0) {
        width += o.fonts.charsSpacing || 0;
      }
      width += o.fonts.getCharData(text[i], '1', 1).width;
    }
    return o.t1LeftMargin+width <= o.itemWidth;
  } // labelFits

  /**
   * Colours what an item is set to — the volume after `SOUNDS: `, the name
   * after `PLAYER: `, or the name standing alone — in the value colour,
   * glyph by glyph in the label (TextEntity `penColorsMap`); the rest of the
   * label keeps the item's colour. Called whenever the labels may have
   * changed.
   */
  colourValues() {
    if (!this.menuEntity) {
      return;
    }
    [MenuModel.ITEM_SOUNDS, MenuModel.ITEM_PLAYER].forEach((row) => {
      var entity = this.menuEntity.menuEntities[row] && this.menuEntity.menuEntities[row][0];
      if (!entity) {
        return;
      }
      var text = String(entity.text), name = this.menuItems[row].t1, from = text.length;
      if (text.indexOf(name+': ') === 0) {
        from = name.length+2;
      } else if (text !== name) {
        from = 0;
      }
      var map = {};
      for (var i = from; i < text.length; i++) {
        map[i] = this.valueColor;
      }
      entity.options.penColorsMap = map;
      entity.cleanCache();
    });
  } // colourValues

  /**
   * Opens a dialog from the menu: the window with the title (ZXDialogEntity)
   * over the menu screen, placed and coloured by the dialog properties, and
   * the contents the factory makes for it, as the modal of the desktop.
   * @param {string} title - The text of the title bar.
   * @param {Function} contentFactory - Called with the window, returns the contents entity.
   * @param {Object} [properties] - The dialog properties, the menu's by default.
   */
  openDialog(title, contentFactory, properties) {
    var p = properties || this.dialogProperties;
    this.dialogEntity = new ZXDialogEntity(this.desktopEntity, p.x, p.y, p.width, p.height, title, p, contentFactory);
    this.desktopEntity.addModalEntity(this.dialogEntity);
  } // openDialog

  /**
   * ★ The original's cheat (`$E961`): after the keys have been redefined
   * (`R` of its menu) the first three are compared with `R`, `O`, `B` — left,
   * right, up; down, FIRE and SELECT do not matter (`ROBOTA`, `ROBERT`).
   * When they are, the cheat is switched — on, or off again — and the
   * border goes yellow for five frames. With the cheat on a hit only says
   * `YOU'D BE KILLED NOW!` and no points are counted.
   *
   * The remake's redefining is the remap dialog of SETTINGS: this looks at
   * every one that goes, and takes the keyboard's that was finished (all
   * six keys in, which is when it saves them).
   * @param {AbstractEntity} entity - An entity being destroyed.
   */
  checkCheat(entity) {
    if (entity.id != 'RemapKeysEntity' || !entity.options || entity.options.device != 'keyboard'
        || entity.position !== entity.options.keys.length) {
      return;
    }
    var keys = this.app.controls.keyboard;
    if (keys.left == 'R' && keys.right == 'O' && keys.up == 'B') {
      this.app.cheat = !this.app.cheat;
      this.borderEntity.bkColor = ZXColor.yellow;
      this.sendEvent(MenuModel.CHEAT_BORDER_MS, {id: 'cheatBorder'});
    }
  } // checkCheat

  /**
   * Opens a dialog from the menu in the remake's frame round the whole
   * desktop, as ABOUT GAME has it (FramedDialogEntity), in place of
   * svision's window.
   * @param {string} title - The title in the edge of the frame.
   * @param {Function} contentFactory - Called with the window, returns the contents entity.
   */
  openFramedDialog(title, contentFactory) {
    var composer = this.screenEntity ? this.screenEntity.composer : null;
    this.dialogEntity = new FramedDialogEntity(this.desktopEntity, 0, 0, this.desktopWidth, this.desktopHeight, title, composer, contentFactory);
    this.desktopEntity.addModalEntity(this.dialogEntity);
  } // openFramedDialog

  /**
   * The version in the last cell of the right column: the version number, or UPGRADE ! in red when the
   * server has a newer one.
   */
  showVersion() {
    if (this.newVersionAvailable) {
      this.versionEntity.setText('UPGRADE !');
      this.versionEntity.setPenColor(ZXColor.brightRed);
    } else {
      this.versionEntity.setText('v'+this.app.version);
      this.versionEntity.setPenColor(ZXColor.brightWhite);
    }
  } // showVersion

  /**
   * Asks for the browser's gesture for audio before an action that plays
   * sound: ZXWaitForAudioEventEntity in a window without a title, centred on
   * the screen, coloured by the `waitForAudioEvent` dialog properties.
   * @param {string} continueEvent - The event sent when the gesture comes.
   */
  openWaitForAudioEvent(continueEvent) {
    var p = this.dialogProperties.waitForAudioEvent;
    this.desktopEntity.addModalEntity(new ZXDialogEntity(this.desktopEntity, 66, 77, 124, 41, false, p, (dialog) => new ZXWaitForAudioEventEntity(dialog, dialog.innerX, dialog.innerY, dialog.innerWidth, dialog.innerHeight, continueEvent, p)));
  } // openWaitForAudioEvent

  handleEvent(event) {
    if (event.id == 'destroy' && event.entity === this.dialogEntity) {
      this.dialogEntity = null;
    }
    if (event.id == 'destroy' && event.entity) {
      this.checkCheat(event.entity);
    }
    if (event.id == 'cheatBorder') {
      this.borderEntity.bkColor = ZXColor.black;
      return true;
    }
    // the dialogs send it when a volume or the name changed: the labels are
    // read again, and their values coloured again
    if (event.id == 'refreshMenu' && this.menuEntity) {
      this.menuEntity.refreshMenu();
      this.colourValues();
      return true;
    }
    if (super.handleEvent(event)) {
      return true;
    }

    switch (event.id) {
      case 'startGame':
        if (!this.app.playerName.length) {
          this.openFramedDialog('PLAYER NAME', (dialog) => new ZXPlayerNameEntity(dialog, dialog.innerX, dialog.innerY, dialog.innerWidth, dialog.innerHeight, true, this.playerNameProperties));
          return true;
        } else {
          if (this.app.inputEventsManager.needEventForAudio()) {
            this.openWaitForAudioEvent('startGame2');
            return true;
          }
        }
      case 'startGame2':
        this.app.startGame();
        return true;

      case 'setPlayerName':
        this.openFramedDialog('PLAYER NAME', (dialog) => new ZXPlayerNameEntity(dialog, dialog.innerX, dialog.innerY, dialog.innerWidth, dialog.innerHeight, false, this.playerNameProperties));
        return true;

      case 'showHallOfFame':
        // a screen of its own (hallOfFameModel.js); silent, so no gesture for
        // audio is needed on the way
        this.app.setModel('HallOfFameModel');
        return true;

      case 'setSounds':
        this.openFramedDialog('SOUNDS', (dialog) => new ZXVolumeEntity(dialog, dialog.innerX, dialog.innerY, dialog.innerWidth, dialog.innerHeight, 'sounds', 'audioBusSoundsLevel', 'volumeSample', this.soundsProperties));
        return true;

      case 'setSettings':
        this.openFramedDialog('SETTINGS', (dialog) => new ZXSettingsEntity(dialog, dialog.innerX, dialog.innerY, dialog.innerWidth, dialog.innerHeight, this.app.controlsOptions, this.settingsProperties));
        return true;

      case 'startTapeLoading':
        if (this.app.inputEventsManager.needEventForAudio()) {
          this.openWaitForAudioEvent('startTapeLoading2');
          return true;
        }
      case 'startTapeLoading2':
        this.app.setModel('TapeLoadingModel');
        return true;

      case 'showAbout':
        this.app.setModel('AboutModel');
        return true;

      case 'upgradeApp':
        if (this.newVersionAvailable) {
          this.app.upgradeApp();
        }
        return true;

      case 'changeFlashState':
        this.app.stack.flashState = !this.app.stack.flashState;
        this.sendEvent(330, {id: 'changeFlashState'});
        return true;
    }

    return false;
  } // handleEvent

  /**
   * Steps the scrolling message to where the original's interrupt would have
   * it by now: one step a frame of the 128K. After a stall (a tab in the
   * background) the clock starts again rather than racing to catch up.
   * @param {number} timestamp - The model's clock, ms.
   */
  stepScroll(timestamp) {
    if (!this.screenEntity) {
      return;
    }
    if (this.scrollStart === false) {
      this.scrollStart = timestamp;
      this.scrollSteps = 0;
      return;
    }
    var due = Math.floor((timestamp-this.scrollStart)/ScreenLayout.FRAME_MS);
    var steps = due-this.scrollSteps;
    if (steps > MenuModel.MAX_STEPS) {
      this.scrollStart = timestamp;
      this.scrollSteps = 0;
      steps = 1;
    } else {
      this.scrollSteps = due;
    }
    this.screenEntity.stepMenu(steps);
    // the message field goes by passes of the game's main loop, two frames each
    this.messageFrames += steps;
    while (this.messageFrames >= MenuModel.PASS_FRAMES) {
      this.messageFrames -= MenuModel.PASS_FRAMES;
      this.stepMessage();
    }
  } // stepScroll

  /**
   * One pass of the message field of the panel, as the game runs it
   * (★ `$F67F`): a line is typed a character a pass, at pass 100 its wiping
   * starts, and when the field is empty the next line is typed.
   */
  stepMessage() {
    if (this.messagePass == 0) {
      this.screenEntity.typeMessage(this.messages[this.message]);
    } else if (this.messagePass == MenuModel.MESSAGE_WIPE) {
      this.screenEntity.wipeMessage();
    }
    this.screenEntity.stepMessage();
    this.messagePass++;
    if (this.messagePass > MenuModel.MESSAGE_WIPE+MenuModel.MESSAGE_CELLS) {
      this.messagePass = 0;
      this.message = (this.message+1) % this.messages.length;
    }
  } // stepMessage

  loopModel(timestamp) {
    super.loopModel(timestamp);

    this.stepScroll(timestamp);
    if (this.desktopEntity.modalEntity) {
      this.desktopEntity.modalEntity.loopEntity(timestamp);
    } else if (this.menuEntity) {
      // a player's name too long for its column ping-pongs
      this.menuEntity.loopEntity(timestamp);
    }

    this.drawModel();
  } // loopModel

} // MenuModel

/** where the items start: four rows 16 px apart, centred in the character rows 8-15 */
MenuModel.MENU_Y = 8*8+2;
/** the items with a value in their label (menuItems) */
MenuModel.ITEM_SOUNDS = 2;
MenuModel.ITEM_PLAYER = 3;
/** ★ a pass of the game's main loop is two frames */
MenuModel.PASS_FRAMES = 2;
/** ★ `$F67F`: the pass at which the game starts wiping its message */
MenuModel.MESSAGE_WIPE = 0x64;
/** the cells of the message field */
MenuModel.MESSAGE_CELLS = 21;
/** the most interrupts of the scrolling message stepped in one pass of the loop */
MenuModel.MAX_STEPS = 10;
/** ★ `$E961`: the border is yellow for five frames when the cheat is switched */
MenuModel.CHEAT_BORDER_MS = 100;
