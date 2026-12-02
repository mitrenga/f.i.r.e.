const { AbstractModel } = await import('./svision/js/abstractModel.js?ver='+window.srcVersion);
const { AbstractEntity } = await import('./svision/js/abstractEntity.js?ver='+window.srcVersion);
const { BorderEntity } = await import('./borderEntity.js?ver='+window.srcVersion);
const { TextEntity } = await import('./svision/js/platform/canvas2D/textEntity.js?ver='+window.srcVersion);
const { ButtonEntity } = await import('./svision/js/platform/canvas2D/buttonEntity.js?ver='+window.srcVersion);
const { SlidingTextEntity } = await import('./svision/js/platform/canvas2D/slidingTextEntity.js?ver='+window.srcVersion);
const { FrameEntity } = await import('./frameEntity.js?ver='+window.srcVersion);
const { GameAreaEntity } = await import('./gameAreaEntity.js?ver='+window.srcVersion);
const { ZXColor } = await import('./svision/js/platform/canvas2D/zx/zxColor.js?ver='+window.srcVersion);
// begin code

/**
 * HALL OF FAME as a screen of its own, in the look of ABOUT GAME: the
 * remake's frame round the whole desktop with the title in its edge
 * (frameEntity.js) and on its black inside ten places — the place, the
 * player's name and the score at the right — in the font of A Day in the
 * Life, with CLOSE in the game's own font at the bottom. Silent like the menu.
 *
 * ★ The original **has** a table — `TOP FIVE KILLERS`, five places with
 * three initials and nine digits, preset from `$C307` (data/global.json
 * `topFive`) and kept in memory only. The table on the server with the
 * player's name is the remake's own, as with its siblings (ZADANI chap. 8);
 * ? the original's screen and the entry of initials are M4. With no scores
 * from the server yet, or offline, the original's preset five are shown.
 * A name too long for its column ping-pongs (SlidingTextEntity).
 *
 * CLOSE (Enter, Escape, space, GamepadOK, GamepadExit) goes back to the menu.
 */
export class HallOfFameModel extends AbstractModel {

  constructor(app) {
    super(app);
    this.id = 'HallOfFameModel';

    this.screenEntity = null;
    this.gameInfoEntity = null;
    this.titleEntity = null;
    this.subtitleEntity = null;
    this.tableEntity = null;
    this.rowEntities = [];
    // the names, ticked from loopModel(): a name too long for its column ping-pongs
    this.nameEntities = [];

    // the frame is a cell wide all round; the table is its inside
    this.frameEntity = null;
    this.panelX = 8;
    this.panelY = 8;
    this.panelWidth = 30*8;
    this.panelHeight = 22*8;

    // ten places; db/hallOfFame.php returns as many
    this.places = ['1.', '2.', '3.', '4.', '5.', '6.', '7.', '8.', '9.', '10.'];
  } // constructor

  newBorderEntity() {
    // no X in the border: CLOSE goes back to the menu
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
    // the frame round the whole desktop (the composer brings the game's
    // font with it), the table on its inside
    var composer = files ? GameAreaEntity.newComposer(this) : null;
    this.frameEntity = new FrameEntity(this.desktopEntity, 0, 0, this.desktopWidth, this.desktopHeight, 'HALL OF FAME', composer);
    this.desktopEntity.addEntity(this.frameEntity);
    this.tableEntity = new AbstractEntity(this.desktopEntity, this.panelX, this.panelY, this.panelWidth, this.panelHeight, false, false);
    this.desktopEntity.addEntity(this.tableEntity);
    var w = this.panelWidth, h = this.panelHeight;
    // CLOSE as the buttons of the about screen: the game's font, its height
    // plus 8, the text 4 px down, 4 px from the frame, the corners rounded
    var fonts = this.app.fonts.gameFonts8x8;
    var buttonHeight = fonts.charsHeight+8;
    this.tableEntity.addEntity(new ButtonEntity(this.tableEntity, fonts, w-4-48, h-buttonHeight-4, 48, buttonHeight, 'CLOSE', {id: 'closeHallOfFame'}, ['Enter', 'Escape', ' ', 'GamepadOK', 'GamepadExit'], ZXColor.brightYellow, ZXColor.brightBlue, {align: 'center', topMargin: Math.floor((buttonHeight-fonts.charsHeight)/2), cornerMask: FrameEntity.BUTTON_CORNER}));

    if (navigator.onLine) {
      this.fetchData('hallOfFame.db', false, {});
    } else {
      this.showTable(this.defaultTable(), true);
    }

    this.app.stack.flashState = false;
    this.sendEvent(330, {id: 'changeFlashState'});
  } // initData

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
    var rows = Object.keys(data.data).map((key) => data.data[key]);
    if (!rows.length) {
      // nobody has played yet: the places stay empty
      this.showTable(this.defaultTable(), true);
      return;
    }
    this.showTable(rows, false);
    if (rows[0]) {
      this.app.hiScore = Number(rows[0].score);
    }
  } // setData

  errorData(error) {
    this.showTable(this.defaultTable(), true);
  } // errorData

  /**
   * Draws the ten places.
   * @param {Array} rows - [{name, score}] in descending order of score.
   * @param {boolean} original - True when there are no scores from the server
   *        to show (nobody has played yet, or offline).
   */
  showTable(rows, original) {
    this.rowEntities.forEach((entity) => entity.destroy());
    this.rowEntities = [];
    this.nameEntities = [];
    var w = this.panelWidth, h = this.panelHeight;
    var fonts = this.app.fonts.aboutFonts8x8;
    // the places in pairs, from the top down in the colours of the panel —
    // bright white, yellow, cyan — and 7. to 10. in plain white, on black;
    // 6 px between the rows, the first a cell under the frame
    var colors = [ZXColor.brightWhite, ZXColor.brightWhite, ZXColor.brightYellow, ZXColor.brightYellow,
                  ZXColor.brightCyan, ZXColor.brightCyan, ZXColor.white, ZXColor.white, ZXColor.white, ZXColor.white];
    // the columns, 4 px from the frame on either side: the place flush
    // right in 24 px, the name from the left in 120 px — fifteen of the
    // font's widest letters — and the score flush right at the right edge
    // in 72 px, nine digits as the game's panel and the end of a game show it
    var c = HallOfFameModel.COLUMNS;
    for (var i = 0; i < this.places.length; i++) {
      var y = 8+i*14;
      var row = rows[i];
      var color = colors[i];
      var place = new TextEntity(this.tableEntity, fonts, c.placeX, y, c.placeWidth, 8, this.places[i], color, false, {align: 'right'});
      this.tableEntity.addEntity(place);
      this.rowEntities.push(place);
      var name = new SlidingTextEntity(this.tableEntity, fonts, c.nameX, y, c.nameWidth, 8, row ? String(row.name) : '', color, false, {align: 'left', animation: 'pingPong', speed: 30});
      this.tableEntity.addEntity(name);
      this.rowEntities.push(name);
      this.nameEntities.push(name);
      var score = new TextEntity(this.tableEntity, fonts, w-4-c.scoreWidth, y, c.scoreWidth, 8, row ? String(row.score).padStart(9, '0') : '', color, false, {align: 'right'});
      this.tableEntity.addEntity(score);
      this.rowEntities.push(score);
    }
    if (original) {
      // on the line of the CLOSE text
      var note = new TextEntity(this.tableEntity, fonts, 4, h-4-12, w-4-48-12, 8,
        navigator.onLine ? 'TOP FIVE KILLERS OF 1988' : 'SYSTEM OFFLINE',
        ZXColor.brightRed, false, {});
      this.tableEntity.addEntity(note);
      this.rowEntities.push(note);
    }
  } // showTable

  handleEvent(event) {
    if (super.handleEvent(event)) {
      return true;
    }

    switch (event.id) {
      case 'changeFlashState':
        this.app.stack.flashState = !this.app.stack.flashState;
        this.sendEvent(330, {id: 'changeFlashState'});
        return true;

      case 'closeHallOfFame':
        this.app.setModel('MenuModel');
        return true;

    }

    return false;
  } // handleEvent

  loopModel(timestamp) {
    super.loopModel(timestamp);

    if (this.desktopEntity.modalEntity) {
      this.desktopEntity.modalEntity.loopEntity(timestamp);
    } else {
      // entities are not ticked on their own: the long names ping-pong only
      // when the model advances them, as the menu does with the player's name
      this.nameEntities.forEach((entity) => entity.loopEntity(timestamp));
    }

    this.drawModel();
  } // loopModel

} // HallOfFameModel

/** the columns of the table on the inside of the frame, in pixels */
HallOfFameModel.COLUMNS = {placeX: 4, placeWidth: 24, nameX: 36, nameWidth: 120, scoreWidth: 72};
