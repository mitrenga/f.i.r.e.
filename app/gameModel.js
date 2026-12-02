const { AbstractModel } = await import('./svision/js/abstractModel.js?ver='+window.srcVersion);
const { BorderEntity } = await import('./borderEntity.js?ver='+window.srcVersion);
const { TextEntity } = await import('./svision/js/platform/canvas2D/textEntity.js?ver='+window.srcVersion);
const { PauseGameEntity } = await import('./pauseGameEntity.js?ver='+window.srcVersion);
const { ZXColor } = await import('./svision/js/platform/canvas2D/zx/zxColor.js?ver='+window.srcVersion);
const { Tool } = await import('./svision/js/tool.js?ver='+window.srcVersion);
const { GameAreaEntity } = await import('./gameAreaEntity.js?ver='+window.srcVersion);
const { AyPlayer } = await import('./ayPlayer.js?ver='+window.srcVersion);
// begin code

/**
 * The game screen.
 *
 * The whole 256x192 picture is one {@link GameAreaEntity} — the play area,
 * the strip of row 16 and the panel — because that is how the game holds
 * it: everything is drawn into the same video memory. ScreenComposer builds
 * the bytes out of the original's data.
 *
 * The worker (gameWorker.js, WORKER-PROTOCOL.md) keeps the state and ticks,
 * one pass of the original's main loop every 40 ms; this model routes the
 * controls into it and draws what comes back.
 *
 * Every frame of the worker is a list of the original's drawing operations
 * (PlayfieldRenderer) — the stars, the strip of the ground, the ship, the
 * enemies, the shots, the panel. The rules are the worker's (M4): the
 * script of the levels and the enemies come from data/levels.json, which
 * this model hands over with `init`. The sound is M6. The game ends with the
 * worker's `gameOver`, or is left through the pause panel (EXIT GAME).
 */
export class GameModel extends AbstractModel {

  constructor(app) {
    super(app);
    this.id = 'GameModel';

    this.gameOver = false;
    // ★ the six keys the original reads at once (`$F7F2`, the table `$FB59`)
    this.controlsState = {left: false, right: false, up: false, down: false,
                          fire: false, select: false};
    this.worker = null;
    this.gameAreaEntity = null;
    this.fpsEnabled = false;
    this.fps = {frames: 0, workerFrames: 0, ticks: 0, since: false, lastPass: false};
    // ★ The screen is drawn by whichever of the two clocks got there first.
    // A frame from the worker draws straight away and clears this flag; the
    // model loop draws only when the flag survived, so if the worker stops
    // ticking (pause, a modal, a stalled thread) the application goes on
    // drawing at its own rate (R-037, manicminer's CaveModel).
    this.needDraw = true;
    // a touch that is shorter than one pass of the worker has to be held
    this.heldTaps = {};
    // the last control state sent to the worker (sendControls)
    this.sentControls = false;
  } // constructor

  /**
   * The game's own border: the X in its corner opens the pause menu, and on
   * a touchscreen the two halves of the screen are the controls, so the
   * border carries them and their icons.
   * @returns {BorderEntity}
   */
  newBorderEntity() {
    // the X sends keyPress Escape → pauseGame, for the mouse and the touchscreen
    return new BorderEntity(true, this.app.controls.touchscreen.supported);
  } // newBorderEntity

  init() {
    super.init();

    // ★ `$EC47`: XOR A / OUT ($FE),A — the border is black
    this.borderEntity.bkColor = ZXColor.black;
    this.desktopEntity.bkColor = ZXColor.black;

    this.app.stack.flashState = false;
    this.sendEvent(330, {id: 'changeFlashState'});

    // ★ the chip of the 128K (audioManager.js): the original's player
    // writes into it once a pass (hearFrame)
    this.sendEvent(0, {id: 'openAudioBus', bus: 'sounds',
                       options: {muted: this.app.muted.sounds}});

    // the data files: at once from localStorage, or from the server when
    // they are missing there (R-062)
    this.loadDataFiles(['screen', 'sprites', 'levels', 'music'], (files, error) => this.initData(files, error));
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
    var renderer = composer ? GameAreaEntity.newRenderer(this, composer) : null;
    if (!composer || !renderer) {
      this.desktopEntity.addEntity(new TextEntity(this.desktopEntity, this.app.fonts.zxFonts8x8, 0, 8*8, this.desktopWidth, 8, 'F.I.R.E.', ZXColor.brightWhite, false, {align: 'center'}));
      this.desktopEntity.addEntity(new TextEntity(this.desktopEntity, this.app.fonts.fonts5x5, 8, 8*8+16, this.desktopWidth-16, 40,
        'GAME DATA MISSING (data/screen.json, data/sprites.json). RUN tools/dumpscreen.py AND tools/dumpsprites.py.', ZXColor.brightGreen, false, {align: 'center', textWrap: true}));
      return;
    }
    this.gameAreaEntity = new GameAreaEntity(this.desktopEntity, 0, 0, composer);
    this.gameAreaEntity.renderer = renderer;
    this.desktopEntity.addEntity(this.gameAreaEntity);
    this.gameAreaEntity.showGame(this.app.score);

    // R-045: the indicator is in the border, the picture stays the game's
    this.fpsEnabled = typeof this.app.devModeName === 'string';

    this.showTouchIcons();

    // ★ M6: the original's AY player over its data (data/music.json);
    // without them the game is silent
    var music = (files && files.music) || this.loadDataFile('music') || null;
    this.ayPlayer = music ? new AyPlayer(music) : null;
    if (!music) {
      console.error('GameModel: data/music.json is missing (tools/dumpmusic.py)');
    }

    this.worker = this.app.worker;
    this.app.inputEventsManager.sendEventsActiveKeys('Press');
    // ★ where the remake's randomness starts: what the original reads off
    // the refresh register on entry (`$EA61`). A fixed seed is what makes a
    // run repeatable — `?devSeed=` in developer mode (R-058).
    var seed = Number(Tool.devParam('devSeed', Date.now() & 0xFF)) & 0xFF;
    // ★ the messages of the panel are the original's texts (data/global.json)
    var messages = (this.app.globalData && this.app.globalData.messages) || {lives: []};
    // ★ the script of the levels, the kinds of the enemies and their paths
    // (data/levels.json); without them the worker flies an empty sky
    var levels = (files && files.levels) || this.loadDataFile('levels') || null;
    if (!levels) {
      console.error('GameModel: data/levels.json is missing (tools/dumplevels.py)');
    }
    // R-058, developer mode only: `?devImmortal=1` is the original's cheat
    // (`($FFFB)` = `$63`: no death — and no score), `?devLevel=2` starts the
    // script of the levels at a later level (1-4)
    // — and so is the cheat a player switched on as in the original, by
    // redefining the keys to R, O, B (MenuModel.checkCheat)
    var immortal = this.app.cheat || String(Tool.devParam('devImmortal', '0')) === '1';
    var level = Number(Tool.devParam('devLevel', 1));
    var start = levels && levels.levels && levels.levels[level-1] ? levels.levels[level-1] : undefined;
    this.app.startWorkerSession({headless: false, lives: this.app.lives, seed: seed,
                                 messages: messages, levels: levels, immortal: immortal,
                                 start: start});
    this.sendControls();
  } // initData

  shutdown() {
    super.shutdown();
    this.sendWorkerMessage({id: 'reset'});
    this.sendEvent(0, {id: 'stopAllAudioBuses'});
  } // shutdown

  sendWorkerMessage(event) {
    if (this.worker) {
      this.worker.postMessage(event);
    }
  } // sendWorkerMessage

  /**
   * Sets one control and sends the whole state over when it changed.
   * @param {string} action - The control action.
   * @param {boolean} value - Pressed or released.
   */
  setControl(action, value) {
    if (!(action in this.controlsState)) {
      // loudly, not silently: an action that nobody knows is a dead control
      console.error('GameModel: neznámá akce ovládání "'+action+'"');
      return;
    }
    if (this.controlsState[action] === value) {
      return;
    }
    this.controlsState[action] = value;
    this.sendControls();
  } // setControl

  /**
   * Sends the whole control state to the worker, only when it changed since
   * the last message.
   */
  sendControls() {
    var key = JSON.stringify(this.controlsState);
    if (key === this.sentControls) {
      return;
    }
    this.sentControls = key;
    this.sendWorkerMessage(Object.assign({id: 'controls'}, this.controlsState));
  } // sendControls

  handleEvent(event) {
    if (super.handleEvent(event)) {
      return true;
    }

    switch (event.id) {

      case 'exitGame':
        this.app.setModel('GameExitModel');
        return true;

      case 'changeFlashState':
        this.app.stack.flashState = !this.app.stack.flashState;
        this.sendEvent(330, {id: 'changeFlashState'});
        return true;

      case 'blurWindow':
        this.pauseGame();
        return true;

      case 'continueGame':
        this.sendWorkerMessage({id: 'continue'});
        this.sendEvent(0, {id: 'continueAllAudioBuses'});
        return true;

      case 'releaseTouchAction':
        if (this.heldTaps[event.action]) {
          this.heldTaps[event.action]--;
        }
        this.releaseTouchAction(event.action);
        return true;

      case 'keyPress':
        var key = event.key;
        if (key.length == 1) {
          key = key.toUpperCase();
        }
        switch (key) {
          // ★ The original pauses on CAPS SHIFT + SPACE (`$ED23` → `$E942`).
          // The remake binds Escape to a pause panel instead, as the sibling
          // remakes do — a browser tab that loses focus has to stop
          // somewhere (ZADANI chap. 10).
          case 'Escape':
          case 'GamepadExit':
            this.pauseGame();
            return true;
          case 'Touch':
            if (this.borderEntity.leftControlEntity && this.borderEntity.leftControlEntity.pointOnEntity(event)) {
              this.app.inputEventsManager.touchesMap[event.identifier] = this.borderEntity.leftControlEntity;
              this.touchStart(event, 'left', this.borderEntity.leftControlEntity);
              return true;
            }
            if (this.borderEntity.rightControlEntity && this.borderEntity.rightControlEntity.pointOnEntity(event)) {
              this.app.inputEventsManager.touchesMap[event.identifier] = this.borderEntity.rightControlEntity;
              this.touchStart(event, 'right', this.borderEntity.rightControlEntity);
              return true;
            }
            break;
          case 'RetryTouch':
            this.setControl(event.action, true);
            return true;
        }
        var action = this.controlAction(key);
        if (action !== false) {
          this.setControl(action, true);
          return true;
        }
        break;

      case 'keyRelease':
        var releasedKey = event.key;
        if (releasedKey.length == 1) {
          releasedKey = releasedKey.toUpperCase();
        }
        if (releasedKey == 'Touch') {
          this.touchEnd(event);
          return true;
        }
        var releasedAction = this.controlAction(releasedKey);
        if (releasedAction !== false) {
          this.setControl(releasedAction, false);
          return true;
        }
        break;

      case 'keyMove':
        if (event.key == 'Touch') {
          this.touchMove(event);
          return true;
        }
        break;

      case 'errorAudioBus':
        this.app.showErrorMessage(event.error, 'reopen');
        return true;
    }

    return false;
  } // handleEvent

  /** pauses the worker and opens the pause menu */
  pauseGame() {
    if (this.desktopEntity.modalEntity || this.gameOver) {
      return;
    }
    this.sendWorkerMessage({id: 'pause'});
    this.sendEvent(0, {id: 'pauseAllAudioBuses'});
    this.desktopEntity.addModalEntity(new PauseGameEntity(this.desktopEntity, 48, 32, 160, 72, 'PAUSE GAME', 'GameExitModel', this.gameAreaEntity ? this.gameAreaEntity.composer : null));
  } // pauseGame

  handleWorkerMessage(event) {
    var data = event.data;
    switch (data.id) {
      case 'frame':
        this.fps.workerFrames++;
        if (this.fps.lastPass !== false && data.pass > this.fps.lastPass) {
          this.fps.ticks += data.pass-this.fps.lastPass;
        }
        this.fps.lastPass = data.pass;
        this.app.score = data.score;
        this.app.hiScore = Math.max(this.app.hiScore || 0, data.score || 0);
        this.app.lives = data.lives;
        if (this.gameAreaEntity) {
          this.gameAreaEntity.setFrame(data);
        }
        this.hearFrame(data);
        this.drawModel();
        this.needDraw = false;
        break;
      case 'gameOver':
        // ★ `$ED7A`: the last life is gone (`$E7EE`) — or the script of the
        // levels wanted a tenth enemy and the original leaves for its menu
        // (`$EFC0`, `left`); the score is stored either way
        if (!this.gameOver) {
          this.gameOver = true;
          this.app.score = data.score;
          this.app.hiScore = Math.max(this.app.hiScore || 0, data.score || 0);
          this.app.lives = data.lives || 0;
          this.app.setModel(data.left ? 'GameExitModel' : 'GameOverModel');
        }
        break;
      case 'error':
        console.error(data.message);
        break;
    }
  } // handleWorkerMessage

  /**
   * ★ M6: the sound of a frame, the way the original makes it at the end of
   * a pass (`$F83D` → `$EE1E`): the game's own write of the latch (a new
   * life, a death), then the effect the pass asked for and **one step of
   * the player** — fourteen writes into the chip, which go to its model in
   * the worklet with the number of the machine's frame (a pass is two), so
   * the audio thread keeps its own clock (audioManager.js). The player
   * never rests: between the effects its tracks hum the ship's engine.
   * A frame without the sound (the start of a life) makes no step.
   * @param {Object} data - The `frame` message.
   */
  hearFrame(data) {
    if (!this.ayPlayer) {
      return;
    }
    if (data.latch !== null && data.latch !== undefined) {
      this.ayPlayer.latch = data.latch;
    }
    if (data.sound) {
      this.ayPlayer.pass(data.effect);
      this.app.audioManager.writePass(data.pass, this.ayPlayer.take());
    }
  } // hearFrame

  /**
   * Maps a key or gamepad event onto a control action. The keyboard keys are
   * **only** the configured ones (`app.controls.keyboard` — the arrows,
   * SPACE and ENTER by default, remapped from SETTINGS); the gamepad keys
   * are the fixed names the library gives its buttons.
   * @param {string} key - The event key.
   * @returns {string|false} The action, or false.
   */
  controlAction(key) {
    var kb = this.app.controls.keyboard;
    var is = (configured) => configured === key
      || (typeof configured === 'string' && configured.length == 1 && configured.toUpperCase() === key);
    if (is(kb.left) || key == 'GamepadLeft') { return 'left'; }
    if (is(kb.right) || key == 'GamepadRight') { return 'right'; }
    if (is(kb.up) || key == 'GamepadUp') { return 'up'; }
    if (is(kb.down) || key == 'GamepadDown') { return 'down'; }
    if (is(kb.fire) || key == 'GamepadFire' || key == 'GamepadOK') { return 'fire'; }
    if (is(kb.select) || key == 'GamepadJump') { return 'select'; }
    return false;
  } // controlAction

  /**
   * What this half of the screen does: the stick or the buttons
   * (controlsOptions.touchscreen.halves). Which half is which is the
   * left-handed / right-handed choice in SETTINGS.
   * @param {string} side - 'left' or 'right'.
   * @returns {Object} {icon, zones}
   */
  touchHalf(side) {
    var ts = this.app.controlsOptions.touchscreen;
    return ts.halves[ts.types[this.app.controls.touchscreen.type][side].half];
  } // touchHalf

  /**
   * Icons into the border: what each half of the screen does. The border draws
   * them only where there is room for them outside the play area.
   */
  showTouchIcons() {
    if (!this.app.controls.touchscreen.supported || !this.borderEntity) {
      return;
    }
    var icons = this.app.controlsOptions.touchscreen.icons;
    this.borderEntity.setGameControlIcons(icons[this.touchHalf('left').icon],
                                          icons[this.touchHalf('right').icon]);
  } // showTouchIcons

  /**
   * The zone of the layout under the finger. `rect` is a fraction of the half,
   * so it is worked out from where on that half the finger is, not from pixels.
   * @param {Object} event - The touch event (x, y).
   * @param {string} side - 'left' or 'right'.
   * @param {Object} entity - The half of the screen (borderEntity).
   * @returns {Object|false} The zone, or false.
   */
  touchZone(event, side, entity) {
    var half = this.touchHalf(side);
    var width = Math.max(entity.width, 1), height = Math.max(entity.height, 1);
    var rx = (event.x-(entity.parentX+entity.x))/width;
    var ry = (event.y-(entity.parentY+entity.y))/height;
    for (var z = 0; z < half.zones.length; z++) {
      var r = half.zones[z].rect;
      if (rx >= r[0] && rx <= r[0]+r[2] && ry >= r[1] && ry <= r[1]+r[3]) {
        return half.zones[z];
      }
    }
    return false;
  } // touchZone

  /**
   * A new touch on a half of the screen. There can be several at once: each
   * keeps its own record in `touchesGameControls` and the control state is
   * their sum, so flying and firing go together.
   * @param {Object} event - The touch event.
   * @param {string} side - 'left' or 'right'.
   * @param {Object} entity - The half of the screen.
   */
  touchStart(event, side, entity) {
    var zone = this.touchZone(event, side, entity);
    var control = {side: side, entity: entity, action: false,
                   type: zone === false ? 'none' : zone.type,
                   control: zone === false ? false : zone.control,
                   actions: zone === false ? false : zone.actions,
                   tap: zone !== false && zone.type == 'button' && !!zone.tap,
                   since: this.app.now,
                   origin: {x: event.x, y: event.y},
                   at: {x: event.x, y: event.y}};
    this.app.inputEventsManager.touchesGameControls[event.identifier] = control;
    // A button holds its action from the moment the finger lands; the stick
    // does nothing until the finger moves, so a tap on it sends nothing.
    if (zone !== false && zone.type == 'button') {
      control.action = zone.action;
      this.setControl(zone.action, true);
    }
  } // touchStart

  /**
   * The finger came up. A short tap has to be **held**: the worker reads the
   * controls once per pass of the main loop (25 Hz), so a tap shorter than
   * one pass would never be seen at all.
   * @param {Object} event - The touch event.
   */
  touchEnd(event) {
    var controls = this.app.inputEventsManager.touchesGameControls;
    var control = controls[event.identifier];
    if (control === undefined) {
      return;
    }
    delete controls[event.identifier];
    if (control.action === false) {
      return;
    }
    var rest = this.app.controlsOptions.touchscreen.tapHoldTime-(this.app.now-control.since);
    if (control.tap && rest > 0) {
      this.heldTaps[control.action] = (this.heldTaps[control.action] || 0)+1;
      this.sendEvent(rest, {id: 'releaseTouchAction', action: control.action});
      return;
    }
    [].concat(control.action).forEach((action) => this.releaseTouchAction(action));
  } // touchEnd

  /**
   * Releases an action, but only when no other finger is still holding it —
   * two fingers on the same action must not cancel each other.
   * @param {string} action - The control action.
   */
  releaseTouchAction(action) {
    if (this.heldTaps[action]) {
      return;
    }
    var controls = this.app.inputEventsManager.touchesGameControls;
    var held = Object.keys(controls).some((id) => controls[id].action !== false
                                                  && [].concat(controls[id].action).indexOf(action) !== -1);
    if (!held) {
      this.setControl(action, false);
    }
  } // releaseTouchAction

  /**
   * The finger moved. The stick is **absolute**: the direction is where the
   * finger has moved to from where it landed, with a dead zone of
   * `joystickStep` in the middle. It holds two directions at once, the
   * diagonals.
   * @param {Object} event - The touch event.
   */
  touchMove(event) {
    var controls = this.app.inputEventsManager.touchesGameControls;
    var control = controls[event.identifier];
    if (control === undefined || control.type != 'joystick') {
      return;
    }
    control.at = {x: event.x, y: event.y};
    var step = this.app.controlsOptions.touchscreen.joystickStep;
    var axis = {x: false, y: false};
    if (control.control == 'horizontal' || control.control == 'both') {
      if (event.x-control.origin.x < -step) { axis.x = control.actions.left; }
      if (event.x-control.origin.x > step) { axis.x = control.actions.right; }
    }
    if (control.control == 'vertical' || control.control == 'both') {
      if (event.y-control.origin.y < -step) { axis.y = control.actions.up; }
      if (event.y-control.origin.y > step) { axis.y = control.actions.down; }
    }
    var next = [axis.x, axis.y].filter((action) => action !== false);
    var previous = control.action === false ? [] : [].concat(control.action);
    if (previous.length == next.length && previous.every((action) => next.indexOf(action) !== -1)) {
      return;
    }
    control.action = next.length == 0 ? false : (next.length == 1 ? next[0] : next);
    previous.forEach((action) => {
      if (next.indexOf(action) === -1) {
        this.releaseTouchAction(action);
      }
    });
    next.forEach((action) => this.setControl(action, true));
  } // touchMove

  updateFps(timestamp) {
    if (!this.fpsEnabled) {
      return;
    }
    this.fps.frames++;
    if (this.fps.since === false) {
      this.fps.since = timestamp;
      return;
    }
    var elapsed = timestamp-this.fps.since;
    if (elapsed >= 1000) {
      this.borderEntity.setFps(Math.round(this.fps.frames*1000/elapsed)+'/'+Math.round(this.fps.workerFrames*1000/elapsed)+'/'+Math.round(this.fps.ticks*1000/elapsed)+' FPS');
      this.fps.frames = 0;
      this.fps.workerFrames = 0;
      this.fps.ticks = 0;
      this.fps.since = timestamp;
    }
  } // updateFps

  loopModel(timestamp) {
    super.loopModel(timestamp);

    if (this.desktopEntity.modalEntity) {
      this.desktopEntity.modalEntity.loopEntity(timestamp);
    }

    // R-045: counted before the needDraw branch; R-037: the loop draws only
    // when no worker message has drawn since its last pass
    this.updateFps(timestamp);
    if (this.needDraw) {
      this.drawModel();
    }
    this.needDraw = true;
  } // loopModel

} // GameModel
