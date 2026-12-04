const { Version } = await import('./version.js?ver='+window.srcVersion);
const { AbstractApp } = await import('./svision/js/abstractApp.js?ver='+window.srcVersion);
const { AudioManager } = await import('./audioManager.js?ver='+window.srcVersion);
const { ZXFonts8x8 } = await import('./svision/js/platform/canvas2D/zx/zxFonts8x8.js?ver='+window.srcVersion);
const { Fonts5x5 } = await import('./svision/js/platform/canvas2D/fonts5x5.js?ver='+window.srcVersion);
const { Fonts3x3 } = await import('./svision/js/platform/canvas2D/fonts3x3.js?ver='+window.srcVersion);
const { ZXResetModel } = await import('./svision/js/platform/canvas2D/zx/zxResetModel.js?ver='+window.srcVersion);
const { MenuModel } = await import('./menuModel.js?ver='+window.srcVersion);
const { AboutModel } = await import('./aboutModel.js?ver='+window.srcVersion);
const { HallOfFameModel } = await import('./hallOfFameModel.js?ver='+window.srcVersion);
const { GameModel } = await import('./gameModel.js?ver='+window.srcVersion);
const { GameOverModel } = await import('./gameOverModel.js?ver='+window.srcVersion);
const { TapeLoadingModel } = await import('./tapeLoadingModel.js?ver='+window.srcVersion);
const { ZXErrorEntity } = await import('./svision/js/platform/canvas2D/zx/zxErrorEntity.js?ver='+window.srcVersion);
const { Tool } = await import('./svision/js/tool.js?ver='+window.srcVersion);
const { ZXColor } = await import('./svision/js/platform/canvas2D/zx/zxColor.js?ver='+window.srcVersion);
// begin code

/**
 * F.I.R.E. application shell, a ZX game on ZXPlatform.
 * LoadingModel -> MenuModel -> GameModel (the game) -> GameOverModel, plus
 * TapeLoadingModel, HallOfFameModel and AboutModel off the menu.
 *
 * ★ **LOAD TAPE is one of the ways to see the game start**, not a
 * decoration: the tape's blocks sound in their own timing, the loader of the
 * ARNOLD protection counts them down in the corner, and the loading picture
 * is unpacked out of the bytes of its block by the original's own routine
 * (tapeLoadingModel.js, arnoldLoader.js, ZADANI chap. 1).
 *
 * What is the original's rather than the remake's idea:
 *
 * - **Six controls.** Left, right, up, down, FIRE and SELECT — a table of
 *   six keys the original lets the player redefine (`$FB59`, the defaults
 *   `W` `E` `T` `R` `Y` `SPACE`; hw_notes.md). SELECT turns the equipment the
 *   panel offers on (`SPEED` `MULTI` `LASER` `SHIELD`). The original reads
 *   no joystick.
 * - **Three lives** (`$ECAD`) and a score of **nine digits** (`$F5C4`).
 *
 * ★ The remake is the **128K variant only** (ZADANI chap. 10/1): AY sound
 * (M6), the timing of the 128K.
 */
export class GameApp extends AbstractApp {

  constructor(platform, importPath, wsURL, devModeName, appIconSprite) {
    super(platform, 'bodyApp', importPath, wsURL);

    this.worker = new Worker(this.importPath+'/gameWorker.js?ver='+window.srcVersion);
    // the number of the worker's session: the worker returns it in every
    // message and only the messages of the last one reach the model, so a
    // frame of the game before cannot arrive in a new GameModel
    this.workerSession = 0;
    this.worker.onmessage = (event) => {
      if (this.model && event.data.session === this.workerSession) {
        this.model.handleWorkerMessage(event);
      }
    };
    // A worker that dies (a missing importScripts file in js/, a syntax error
    // on an old engine) is otherwise silent: the game just never ticks.
    this.worker.onerror = (event) => {
      console.error('gameWorker: '+event.message+' ('+event.filename+':'+event.lineno+')');
    };

    this.version = Version;
    this.copyright = 'Remake by L. Mitrenga, CC␣BY⋅NC⋅SA';
    this.devModeName = devModeName;
    this.appIconSprite = appIconSprite;

    this.audioManager = new AudioManager(this);
    // one switch, SOUNDS in the pause menu (pauseGameEntity.js) and in the
    // main menu; there is no key for it
    this.muted = {sounds: false};
    // ★ the original's cheat (`$E961`, `($FFFB)`): no death and no score. It
    // is switched as in the original, by redefining the keys to R, O, B
    // (menuModel.js), and lasts until the page is loaded again
    this.cheat = false;

    // ★ The game prints with **its own font** (`$F5CF`, the glyphs at
    // `$6C60 + 8 × code`), which comes with data/screen.json and is drawn
    // straight into video memory by ScreenComposer. These fonts are for the
    // remake's own menu and dialogs — and the ROM font is also what the
    // ARNOLD loader prints `FUXOFT PRESENTS...` with, made bold
    // (arnoldLoader.js).
    this.fonts = {
      zxFonts8x8Mono: new ZXFonts8x8(this, false),
      zxFonts8x8: new ZXFonts8x8(this, true),
      // the game's own font for the remake's menu and pause panel: a cell a
      // character as the original prints it. It has the ROM's glyphs until
      // data/screen.json brings the game's (setGameFont)
      gameFonts8x8: new ZXFonts8x8(this, false),
      // the about text: the font of A Day in the Life, set proportionally
      aboutFonts8x8: new ZXFonts8x8(this, true),
      fonts5x5: new Fonts5x5(this),
      fonts3x3: new Fonts3x3(this)
    };
    // its letters are bold, so they stand a pixel apart (the ROM font's two
    // would spread them), and a pixel is between the rows of a wrapped text
    this.fonts.aboutFonts8x8.setFontsData(GameApp.ABOUT_FONT);
    // the font has no Czech letters: its small letters with a caron or an
    // acute in the two lines above them, a pixel thick (there is no room for
    // more); ů has its ring in three lines and the u under it a line shorter.
    // The capitals fill their six lines, so the mark cuts into them: the
    // letter is a line shorter (five lines, the ring's U four) under a mark
    // two pixels thick, as bold as the capitals are
    this.fonts.aboutFonts8x8.addGlyphs('š', '28103860380C7800');
    this.fonts.aboutFonts8x8.addGlyphs('ěčřžýáíéúů',
      '2810386C78603C00'+
      '14081C3030301C00'+
      '14081C3030303000'+
      '14087E0C18307E00'+
      '08106C6C6C3C0C38'+
      '0810380C3C6C3C00'+
      '0810003818183C00'+
      '0810386C78603C00'+
      '08106C6C6C6C3800'+
      '1028106C6C6C3800');
    // ď and ť have their mark beside the letter, as in print
    this.fonts.aboutFonts8x8.addGlyphs('ďťňĎŤŇ',
      '000D0D3C6C6C3C00'+
      '00193D1818180C00'+
      '2810786C6C6C6C00'+
      '4830786466647800'+
      '4830FE3030303000'+
      '241866766E666600');
    this.fonts.aboutFonts8x8.addGlyphs('óÓ', '0810386C6C6C3800'+'0C183C6666663C00');
    this.fonts.aboutFonts8x8.addGlyphs('ŠĚČŘŽÝÁÍÉÚŮ',
      '24183C603C063C00'+
      '24187E607C607E00'+
      '24183C6260623C00'+
      '24187C667C666200'+
      '4830FE0C1830FE00'+
      '0C18C3663C181800'+
      '0C183C667E666600'+
      '0C187E1818187E00'+
      '0C187E607C607E00'+
      '0C18666666663C00'+
      '1824186666663C00');
    this.fonts.aboutFonts8x8.charsSpacing = 1;
    this.fonts.aboutFonts8x8.lineSpacing = 1;
    // a hard space: as wide as the normal one, but a row neither breaks at it
    // nor stretches it when the text is justified
    this.fonts.aboutFonts8x8.addSpace('▭', {width: 5, breaking: false, stretch: false});
    // Hard/short spaces live in the game (svision core fonts have the normal space only).
    this.fonts.fonts5x5.addSpace('␣', {width: 2, breaking: false, stretch: true});

    this.fonts.zxFonts8x8.addSpace('␣', {width: 3, breaking: false, stretch: false});
    this.fonts.zxFonts8x8.addSpace('▭', {width: 4, breaking: false, stretch: false});

    // ★ The original has six keys, redefinable in its menu (`R`, `$C1DB`).
    // The remake's defaults are the arrow keys, SPACE for FIRE and ENTER for
    // SELECT (getControls()), and **every key comes from SETTINGS** —
    // nothing is accepted beside the configured keys, so the remap dialog
    // always tells the truth. The mouse is not offered for the game: it
    // serves the buttons and the menu.
    this.controlsOptions = {
      keyboard: {
        device: 'keyboard',
        keys: [
          {action: 'left', label: 'LEFT'},
          {action: 'right', label: 'RIGHT'},
          {action: 'up', label: 'UP'},
          {action: 'down', label: 'DOWN'},
          {action: 'fire', label: 'FIRE'},
          {action: 'select', label: 'SELECT'}
        ]
      },
      gamepads: {
        device: 'gamepads',
        keys: [
          {action: 'left', label: 'LEFT', eventKey: 'GamepadLeft'},
          {action: 'right', label: 'RIGHT', eventKey: 'GamepadRight'},
          {action: 'up', label: 'UP', eventKey: 'GamepadUp'},
          {action: 'down', label: 'DOWN', eventKey: 'GamepadDown'},
          {action: 'fire', label: 'FIRE', eventKey: 'GamepadFire'},
          {action: 'select', label: 'SELECT', eventKey: 'GamepadJump'},
          // the buttons of the menu, the dialogs and the tape loading listen
          // to GamepadOK (like manicminer, jetsetwilly)
          {action: 'ok', label: 'OK', eventKey: 'GamepadOK'},
          {action: 'exit', label: 'EXIT', eventKey: 'GamepadExit'}
        ]
      },
      // ★ Touch controls are part of M1 (MILNIKY.md): one half of the screen
      // is a **stick** in all eight directions, the other the two buttons —
      // FIRE, held, on most of it and SELECT, a tap, on a band along its top.
      // Which half is which is the left-handed / right-handed choice in
      // SETTINGS.
      touchscreen: {
        device: 'touchscreen',
        types: {
          // ★ the default is the buttons on the left and the stick on the
          // right, as the sibling remakes have it; the first key is also the
          // fallback for a broken cookie
          keys: [
            'leftFire',
            'rightFire'
          ],
          leftFire: {
            left: {half: 'buttons', sprite: 'buttons'},
            right: {half: 'stick', sprite: 'stick'}
          },
          rightFire: {
            left: {half: 'stick', sprite: 'stick'},
            right: {half: 'buttons', sprite: 'buttons'}
          }
        },
        // What each half does. `rect` is a fraction of that half
        // ([x, y, width, height]), so the layout does not depend on how big
        // the half happens to be.
        halves: {
          // ★ the original reads the six keys at once (`$F7F2`), so the
          // stick sends the diagonals too
          stick: {
            icon: 'stick',
            zones: [
              {rect: [0, 0, 1, 1], type: 'joystick', control: 'both',
               actions: {left: 'left', right: 'right', up: 'up', down: 'down'}}
            ]
          },
          buttons: {
            icon: 'buttons',
            zones: [
              // SELECT is a single press; the tap is held long enough for
              // the worker to see it
              {rect: [0, 0, 1, 0.3], type: 'button', action: 'select', tap: true},
              // FIRE is held
              {rect: [0, 0.3, 1, 0.7], type: 'button', action: 'fire'}
            ]
          }
        },
        // A short tap has to be seen by the game, which reads its keys once
        // per pass of its main loop (40 ms).
        tapHoldTime: 120,
        // how far the finger has to move before the stick changes direction
        joystickStep: 10,
        icons: {
          // the four arrows for the stick are a control glyph of the svision
          // family (the same one the sibling remakes use)
          stick: {
            compressedSpriteData: 'lP101300N0E2P0111030Z051012320B0P020N0601234561718191AB9BCDB1BDCB9BA19181716543210'
          },
          // the fire button of the sibling remakes: a ring with a ring
          // inside, 39x23
          buttons: {
            compressedSpriteData: 'lP101300N0G2M070U0B0R04050P03090N0M020L0K01012345657898A838BC686CD88188EC5F6F5CEC8C6C8CEC8C6C8CEC8C6C8CEC5F6F5CE88188DC686CB838A898756543210'
          }
        }
      }
    };

    this.controls = {
      keyboard: this.getControls('keyboard'),
      touchscreen: this.getControls('touchscreen'),
      gamepads: this.getControls('gamepads')
    };

    // ★ three lives (`$ECAD`: LD A,$03 into `$EDDD`), the score from nought
    this.lives = 3;
    this.score = 0;
    this.hiScore = 0;
    this.playerName = Tool.readCookie('playerName', '');
    this.globalData = false;
    this.id = 'GameApp';
    this.fetchDataId = '';
    this.setModel('LoadingModel');
    this.loadAppData();
  } // constructor

  getControls(device) {
    var result = {};

    switch (device) {
      case 'keyboard':
        // The defaults of the remake: the arrows, SPACE and ENTER, as in the
        // sibling remakes. ★ The original's own are W, E, T, R (left, right,
        // up, down), Y (FIRE) and SPACE (SELECT) — `$FB59`; anyone who
        // wants them back sets them in SETTINGS.
        result = {left: 'ArrowLeft', right: 'ArrowRight', up: 'ArrowUp',
                  down: 'ArrowDown', fire: ' ', select: 'Enter'};
        break;
      case 'touchscreen':
        result = {supported: false, type: 'leftFire'};
        break;
      case 'gamepads':
        result = {supported: false, devices: {}};
        break;
    }

    switch (device) {
      case 'keyboard':
      case 'touchscreen':
        var cfgString = Tool.readCookie(device, false);
        if (cfgString !== false) {
          try {
            var cfg = JSON.parse(cfgString);
            Object.keys(cfg).forEach((item) => {
              result[item] = cfg[item];
              if (device == 'touchscreen' && !(result[item] in this.controlsOptions.touchscreen.types)) {
                result[item] = this.controlsOptions.touchscreen.types.keys[0];
              }
            });
          } catch (error) {
            console.error(error.message);
          }
        }
        break;
      case 'gamepads':
        var devicesString = Tool.readCookie('gamepads', false);
        if (devicesString !== false) {
          try {
            var devices = JSON.parse(devicesString);
          } catch (error) {
            console.error(error.message);
          } finally {
            if (Array.isArray(devices)) {
              devices.forEach((id) => {
                var deviceString = Tool.readCookie(id, false);
                if (deviceString !== false) {
                  try {
                    var device = JSON.parse(deviceString);
                  } catch (error) {
                    console.error(error.message);
                  } finally {
                    result.devices[id] = device;
                  }
                }
              });
            }
          }
        }
        break;
    }
    return result;
  } // getControls

  setModel(model) {
    if (model == 'MenuModel' && this.globalData === false) {
      // the fetch may still be pending or has failed: as a last resort try the
      // data cached in localStorage before bothering the user
      if (!this.loadGlobalDataFromStorage()) {
        this.showErrorMessage('Game data could not be loaded.', 'retry');
        return;
      }
    }
    var needResizeApp = false;
    var selectionItem = 0;
    if (this.model) {
      // where to put the menu cursor on the way back (menuModel.menuItems)
      if (this.model.id == 'TapeLoadingModel') {
        selectionItem = 5;
      } else if (this.model.id == 'AboutModel') {
        selectionItem = 6;
      } else if (this.model.id == 'HallOfFameModel') {
        selectionItem = 1;
      }
      this.model.shutdown();
      needResizeApp = true;
    }
    // whatever the worker still has on the way belongs to the model that is
    // leaving
    this.workerSession++;
    switch (model) {
      case 'LoadingModel':
        this.model = new ZXResetModel(this, {machine: '128K'});
        break;
      case 'MenuModel':
        this.model = new MenuModel(this, selectionItem);
        break;
      case 'AboutModel':
        this.model = new AboutModel(this);
        break;
      case 'HallOfFameModel':
        this.model = new HallOfFameModel(this);
        break;
      case 'GameModel':
        this.model = new GameModel(this);
        break;
      case 'GameOverModel':
        // the game is lost: the original's end of a game, which stores the score
        this.model = new GameOverModel(this, 'MenuModel');
        break;
      case 'GameExitModel':
        // ★ the game is left — EXIT GAME of the pause panel (the original's
        // `Q` in its pause), or the original's own leaving for the menu
        // (`$EFC0`): straight to the menu, with no end of a game and no
        // table, as in the original. The score is stored all the same
        // (R-049, as manicminer / booty)
        this.storeScore();
        this.model = new MenuModel(this, selectionItem);
        break;
      case 'TapeLoadingModel':
        this.model = new TapeLoadingModel(this);
        break;
    } // switch
    this.model.init();
    if (needResizeApp) {
      this.resizeApp();
    }
  } // setModel

  /**
   * Starts the worker on a new game. The session number goes with `init` and
   * comes back in every message; the application hands the model only the
   * messages of this session.
   * @param {Object} initData - What the worker's `init` takes (WORKER-PROTOCOL.md).
   */
  startWorkerSession(initData) {
    this.workerSession++;
    this.worker.postMessage({id: 'init', session: this.workerSession, initData: initData});
  } // startWorkerSession

  /**
   * Starts a new game.
   */
  startGame() {
    this.score = 0;
    // ★ three lives: `$ECAD` (data/global.json)
    this.lives = (this.globalData && this.globalData.lives) || 3;
    this.setModel('GameModel');
  } // startGame

  /**
   * Stores the score of a game that was left in the hall of fame on the
   * server, with no model waiting for the answer (GameOverModel stores the
   * score of a game that was lost itself).
   */
  storeScore() {
    if (!this.score) {
      return;
    }
    var receiver = {
      id: 'GameExit',
      setData: (data) => { this.hiScore = Math.max(this.hiScore || 0, Number(data.data.hiScore) || 0); },
      errorData: () => {}
    };
    receiver.fetchDataId = this.fetchData('saveGame.db', false, {name: this.playerName, score: this.score}, receiver);
  } // storeScore

  /**
   * Puts the glyphs of the game's font (data/screen.json, `$6C60 + 8 × code`)
   * into fonts.gameFonts8x8: the codes 32-127, which are the 96 characters of
   * the ZX font's base table in the same order.
   * @param {Object} font - `font` of data/screen.json: `first` and base64 `bytes`.
   */
  setGameFont(font) {
    if (this.gameFontSet || !font || !font.bytes) {
      return;
    }
    var binary = atob(font.bytes);
    var hex = '';
    var from = (32-font.first)*8;
    for (var i = from; i < from+96*8 && i < binary.length; i++) {
      hex += binary.charCodeAt(i).toString(16).toUpperCase().padStart(2, '0');
    }
    this.fonts.gameFonts8x8.setFontsData(hex);
    // ? The game's font has capitals, digits and punctuation of its own, but
    // its small letters are the ROM's, thin beside them. The remake's menu
    // takes the bold small letters of Dix Mille (CCS 1984,
    // ~/sw/zxfonts/upstream/ch8) instead — the player's name is the only
    // text with them. The game itself prints through ScreenComposer with
    // the original's bytes, so nothing measured changes.
    var small =
      '00007C047C647C000060607E66667E0000007C6060607C000004047C64647C0000007C647C607C00'+
      '007860706060600000007C4C4C7C0C3C0060607C646464000030003030303000000C000C0C0C2C3C'+
      '00606870786868000030303030303C000000ECD4D4D4C40000007C646464640000007C6464647C00'+
      '00007C64647C606000007C64647C040600007C6460606000000078607C047C000030783030343C00'+
      '0000646464647C000000C4C46C7838000000C4D4D4D4FC00000064683068640000006464647C047C'+
      '00007C0C18707C00';
    this.fonts.gameFonts8x8.addGlyphs('abcdefghijklmnopqrstuvwxyz', small);
    this.gameFontSet = true;
  } // setGameFont

  applyGlobalData(global) {
    this.globalData = global;
    // ★ data/global.json: the operand of `LD A,$03` at `$ECAD`
    this.lives = global.lives || this.lives;
  } // applyGlobalData

  setGlobalData(data) {
    this.applyGlobalData(data.data.global);

    var files = {};
    Object.keys(data.data).forEach((key) => {
      if (key == 'hiScore') {
        this.hiScore = Math.max(this.hiScore || 0, data.data[key] || 0);
      } else if (key != 'global') {
        files[key] = data.data[key];
      }
    });
    // global goes last; a full localStorage is cleared and tried once more
    // (R-062)
    this.saveAppDataToStorage(files, data.data.global);
  } // setGlobalData

  // Load the application data: from the server when online (which also refreshes
  // localStorage), or rehydrate the global data from localStorage when offline.
  loadAppData() {
    if (navigator.onLine) {
      this.fetchDataId = this.fetchData('appData.db', false, {}, this, 2000);
    } else {
      this.loadGlobalDataFromStorage();
    }
  } // loadAppData

  loadGlobalDataFromStorage() {
    var stored = localStorage.getItem(window.appPrefix+'.global');
    if (stored !== null) {
      try {
        this.applyGlobalData(JSON.parse(stored));
        return true;
      } catch (error) {
        console.error(error.message);
      }
    }
    return false;
  } // loadGlobalDataFromStorage

  setData(data) {
    this.setGlobalData(data);
  } // setData

  errorData(error) {
    // The network request failed (offline, unreachable server, or the fetch
    // timeout). Fall back to the data cached in localStorage; if none exists,
    // log it and let the MenuModel guard surface the error to the user.
    if (!this.loadGlobalDataFromStorage()) {
      console.error(error.message ? error.message : error);
      return;
    }
    if (this.model && this.model.id == 'ZXResetModel'
        && !this.model.events.some((queued) => queued.id == 'setMenuModel')
        && !this.model.desktopEntity.modalEntity) {
      this.setModel('MenuModel');
    }
  } // errorData

  showErrorMessage(message, action) {
    var topModalEntity = this.model.desktopEntity.topModalEntity();
    topModalEntity.addModalEntity(
      new ZXErrorEntity(
        topModalEntity,
        -topModalEntity.absoluteX(),
        -topModalEntity.absoluteY(),
        this.fonts.zxFonts8x8,
        message,
        action,
        ZXColor.white,
        ZXColor.red
      )
    );
  } // showErrorMessage

} // GameApp

/**
 * The font of A Day in the Life (Micromega 1985), the 96 characters of the ZX
 * font's base table (~/sw/zxfonts/upstream/ch8) — the about text is set in
 * it, proportionally.
 */
GameApp.ABOUT_FONT =
  '000000000000000000101010100010000024240000000000000000073FFFFFFF000000E0FCFFFFFF'+
  '0062640810264600001028102A443A00000810000000000000040808080804000020101010102000'+
  '000014083E081400000008083E0808000000000000080810000000003E0000000000000000181800'+
  '0000020408102000003C666E76663C000018385818187E00003C66063C607E00003C660C06663C00'+
  '000C1C2C6C7E0C00007E607C06663C00003C607C66663C00007E060C0C181800003C663C66663C00'+
  '003C66663E063C000000001000001000000010000010102000000408100804000000003E003E0000'+
  '0000100804081000003C420408000800003C4A565E403C00003C66667E666600007C667C66667C00'+
  '003C626060623C000078646666647800007E607C60607E00007E607C60606000003C62606E663C00'+
  '0066667E66666600007E181818187E000006060666663C0000646870686462000060606060607E00'+
  '0082C6EEFED6C600006666766E666600003C666666663C00007C62627C606000003C6666666E3C02'+
  '007C66667C666200003C603C06663C0000FE3030303030000066666666663C0000666666663C1800'+
  '006666667E7E240000C66C38386CC60000C3663C1818180000FE0C183060FE00000000073FFFFFFF'+
  '000000E0FCFFFFFF0070101010107000001038541010100000000000000000FF001C227820207E00'+
  '0000380C3C6C3C000030303C36363C0000001C3030301C00000C0C3C6C6C3C000000386C78603C00'+
  '001C30383030300000003C6C6C3C0C38006060786C6C6C000018003818183C00000C000C0C0C6C38'+
  '00606870706864000030303030301C000000546A6A6A6A000000786C6C6C6C000000386C6C6C3800'+
  '0000786C6C78606000003C6C6C3C0C0E00001C303030300000003860380C780000183C1818180C00'+
  '00006C6C6C6C380000006C6C383810000000465656562C000000663C183C660000006C6C6C3C0C38'+
  '00007E0C18307E00000E083008080E0000080808080808000070100C101070000014280000000000'+
  '3C4299A1A199423C';
