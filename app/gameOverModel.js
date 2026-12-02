const { AbstractModel } = await import('./svision/js/abstractModel.js?ver='+window.srcVersion);
const { TextEntity } = await import('./svision/js/platform/canvas2D/textEntity.js?ver='+window.srcVersion);
const { SlidingTextEntity } = await import('./svision/js/platform/canvas2D/slidingTextEntity.js?ver='+window.srcVersion);
const { ZXColor } = await import('./svision/js/platform/canvas2D/zx/zxColor.js?ver='+window.srcVersion);
const { GameAreaEntity } = await import('./gameAreaEntity.js?ver='+window.srcVersion);
const { AyPlayer } = await import('./ayPlayer.js?ver='+window.srcVersion);
// begin code

/**
 * The end of a game, as the original shows it (`$E7EE`,
 * sources/docs/disasm_notes.md §11):
 *
 * - ★ the play area wiped under the panel with the score, `GAME OVER!` in
 *   bright yellow in the middle of the screen, the tune of the end of a game
 *   (the header 13 of the original's AY player) and on row 16 the scrolling
 *   `OH DEAR! IT SEEMS THAT YOU ARE A LITTLE BIT DEAD!!!` — the menu's
 *   interrupt with another text, a step of the scroll and of the tune every
 *   frame — for 200 frames
 * - ★ then `TOP FIVE KILLERS:` and five places, and the colours that run up
 *   the screen a row a frame while it waits for a key; the scroll and the
 *   tune go on
 *
 * All of the screen is the original's code converted (ScreenComposer:
 * gameOver, menuInterrupt, topFive, rotateColours) over its own texts
 * (data/screen.json `over`).
 *
 * What is the remake's own: the original keeps its table in memory and asks
 * for three initials (`PLEASE ENTER YOUR INITIALS:`); the remake stores the
 * score on the server under the player's name and shows **the first five of
 * its hall of fame** — and, as names there may have small letters, in the
 * font of the hall of fame (A Day in the Life), not in the game's, which has
 * capitals only. The rows take the colour of their character row, so the
 * running colours go through them as through the original's. Without the
 * server the original's preset five are shown.
 *
 * Any key, click or touch goes back to the menu once the table stands
 * (Escape and GamepadExit at any time), and so does the window ceasing to be
 * the one in use ('blurWindow').
 */
export class GameOverModel extends AbstractModel {

  constructor(app, nextModel) {
    super(app);
    this.id = 'GameOverModel';

    this.nextModel = nextModel;
    this.screenEntity = null;
    // the clock of the original's frames: when it started, the frames made
    this.clockStart = false;
    this.clockFrames = 0;
    this.frame = 0;
    // the table: what the server sent (or the original's five), whether it
    // stands, and its rows — {row, name, score, colour}
    this.rows = null;
    this.tableShown = false;
    this.rowEntities = [];
    // the tune
    this.ayPlayer = null;
  } // constructor

  init() {
    super.init();

    // ★ `$EC47`: the border is black
    this.desktopEntity.bkColor = ZXColor.black;
    this.borderEntity.bkColor = ZXColor.black;

    this.loadDataFiles(['screen', 'music', 'global'], (files, error) => this.initData(files, error));
  } // init

  /**
   * The part of init() that needs the data files.
   * @param {Object|null} files - The data files, or null.
   * @param {Error} [error] - Why they are missing.
   */
  initData(files, error) {
    if (this.app.model !== this) {
      return;
    }
    var composer = files ? GameAreaEntity.newComposer(this) : null;
    if (composer && composer.over) {
      this.screenEntity = new GameAreaEntity(this.desktopEntity, 0, 0, composer);
      this.desktopEntity.addEntity(this.screenEntity);
      this.screenEntity.showGameOver(this.app.score);
    } else {
      // no data: the original's line alone
      this.desktopEntity.addEntity(new TextEntity(this.desktopEntity, this.app.fonts.zxFonts8x8Mono, 0, 8*8, this.desktopWidth, 8, 'GAME OVER!', ZXColor.brightYellow, false, {align: 'center'}));
    }

    // ★ `$E7F7`-`$E806`: the tune of the end of a game, started without the
    // silence the menu's has before it. The game has just been sounding, so
    // the browser lets the page sound: no gesture is asked for (the test of
    // a recent one, needEventForAudio, would fail after a game lost without
    // Enter or a click in its last five seconds)
    var music = files ? this.loadDataFile('music') : null;
    if (music) {
      this.sendEvent(0, {id: 'openAudioBus', bus: 'sounds', options: {muted: this.app.muted.sounds}});
      this.ayPlayer = new AyPlayer(music);
      this.ayPlayer.start(GameOverModel.TUNE);
    }

    // the score to the server, then the first five from it
    if (!navigator.onLine) {
      this.rows = this.defaultTable();
    } else if (this.app.score) {
      this.fetchData('saveGame.db', false, {name: this.app.playerName, score: this.app.score});
    } else {
      this.fetchData('hallOfFame.db', false, {});
    }
  } // initData

  shutdown() {
    super.shutdown();
    this.sendEvent(0, {id: 'closeAllAudioBuses'});
  } // shutdown

  /**
   * What the table shows without the server: ★ the original's own preset
   * `TOP FIVE KILLERS` (data/global.json, from `$C307`).
   * @returns {Array} [{name, score}]
   */
  defaultTable() {
    var global = this.loadDataFile('global');
    return (global && global.topFive) || [];
  } // defaultTable

  setData(data) {
    if (data.data && !Array.isArray(data.data) && 'hiScore' in data.data) {
      // the score is stored: now the table with it
      this.app.hiScore = data.data.hiScore;
      this.fetchData('hallOfFame.db', false, {});
      return;
    }
    var rows = Object.keys(data.data).map((key) => data.data[key]);
    this.setRows(rows.length ? rows : this.defaultTable());
    if (rows[0]) {
      this.app.hiScore = Number(rows[0].score);
    }
  } // setData

  errorData(error) {
    this.setRows(this.defaultTable());
  } // errorData

  /**
   * The rows of the table; drawn at once when the table already stands.
   * @param {Array} rows - [{name, score}] in descending order of score.
   */
  setRows(rows) {
    this.rows = rows;
    if (this.tableShown) {
      this.showRows();
    }
  } // setRows

  /**
   * ★ `$E86D`: the table's screen, 200 frames after the end of the game.
   */
  showTable() {
    this.tableShown = true;
    if (this.screenEntity) {
      this.screenEntity.showTopFive();
    }
    this.showRows();
  } // showTable

  /**
   * The five places on the character rows of the original's table (`$C2E9`):
   * the name from the left and the score, nine digits as the original's,
   * flush right — in the font of the hall of fame.
   */
  showRows() {
    this.rowEntities.forEach((row) => {
      row.name.destroy();
      row.score.destroy();
    });
    this.rowEntities = [];
    if (!this.screenEntity) {
      return;
    }
    var fonts = this.app.fonts.aboutFonts8x8;
    var c = GameOverModel.COLUMNS;
    var rows = this.rows || [];
    this.screenEntity.composer.topFiveRows().forEach((charRow, i) => {
      var data = rows[i];
      if (!data) {
        return;
      }
      var name = new SlidingTextEntity(this.desktopEntity, fonts, c.nameX, charRow*8, c.nameWidth, 8, String(data.name), ZXColor.brightCyan, false, {align: 'left', animation: 'pingPong', speed: 30});
      this.desktopEntity.addEntity(name);
      var score = new TextEntity(this.desktopEntity, fonts, c.scoreX, charRow*8, c.scoreWidth, 8, String(data.score).padStart(9, '0'), ZXColor.brightCyan, false, {align: 'right'});
      this.desktopEntity.addEntity(score);
      this.rowEntities.push({row: charRow, name: name, score: score, colour: ZXColor.brightCyan});
    });
    this.colourRows();
  } // showRows

  /**
   * The rows of the table in the ink of their character row, so the colours
   * that run up the screen go through them too.
   */
  colourRows() {
    this.rowEntities.forEach((row) => {
      var colour = ZXColor.penAttrColor(this.screenEntity.rowAttribute(row.row));
      if (colour !== row.colour) {
        row.colour = colour;
        row.name.setPenColor(colour);
        row.score.setPenColor(colour);
      }
    });
  } // colourRows

  /**
   * A frame of the original: the menu's interrupt (the scroll and the
   * tune), the table after 200 of them and then its colours.
   */
  stepFrame() {
    this.frame++;
    if (this.ayPlayer) {
      this.ayPlayer.step();
      this.app.audioManager.writeFrame(this.frame, this.ayPlayer.take());
    }
    if (this.screenEntity) {
      this.screenEntity.stepMenu(1);
    }
    if (!this.tableShown && this.frame >= GameOverModel.TABLE_FRAME) {
      this.showTable();
    } else if (this.tableShown && this.screenEntity) {
      this.screenEntity.rotateColours();
      this.colourRows();
    }
  } // stepFrame

  /**
   * Steps the frames to where the original would be by now, a frame every
   * 20 ms (the pace of the bus `sounds`). After a stall the clock starts
   * again rather than racing to catch up.
   * @param {number} timestamp - The model's clock, ms.
   */
  stepFrames(timestamp) {
    if (this.clockStart === false) {
      this.clockStart = timestamp;
      this.clockFrames = 0;
      return;
    }
    var due = Math.floor((timestamp-this.clockStart)/GameOverModel.FRAME_MS);
    var steps = due-this.clockFrames;
    if (steps > GameOverModel.MAX_STEPS) {
      this.clockStart = timestamp;
      this.clockFrames = 0;
      steps = 1;
    } else {
      this.clockFrames = due;
    }
    for (var i = 0; i < steps; i++) {
      this.stepFrame();
    }
  } // stepFrames

  handleEvent(event) {
    if (super.handleEvent(event)) {
      return true;
    }

    switch (event.id) {
      case 'blurWindow':
        // the window is no longer the one being used: the screen ends as on
        // Escape, so its tune does not go on playing behind another window
      case 'MenuModel':
        this.app.setModel('MenuModel');
        return true;

      case 'errorAudioBus':
        // no sound after all: the screen goes on without the tune
        this.ayPlayer = null;
        return true;

      case 'keyPress':
        // ★ `$E8BD`: any key ends the table; the remake's Escape ends the
        // screen at any time
        if (this.tableShown || event.key == 'Escape' || event.key == 'GamepadExit') {
          this.sendEvent(1, {id: this.nextModel});
          return true;
        }
        break;
    }

    return false;
  } // handleEvent

  loopModel(timestamp) {
    super.loopModel(timestamp);

    this.stepFrames(timestamp);
    // entities are not ticked on their own: a name too long for its column
    // ping-pongs only when the model advances it
    this.rowEntities.forEach((row) => row.name.loopEntity(timestamp));

    this.drawModel();
  } // loopModel

} // GameOverModel

/** ★ `$E7F7`: the tune of the end of a game, the header 13 of the player's table */
GameOverModel.TUNE = 13;
/** ★ `$E812`: the frames `GAME OVER!` stands before the table */
GameOverModel.TABLE_FRAME = 200;
/** a frame of the original at the pace of the bus `sounds`, ms */
GameOverModel.FRAME_MS = 20;
/** the most frames made in one pass of the loop */
GameOverModel.MAX_STEPS = 10;
/** the columns of the table, in pixels: the name fifteen of the font's widest letters, the score nine digits */
GameOverModel.COLUMNS = {nameX: 32, nameWidth: 120, scoreX: 160, scoreWidth: 64};
