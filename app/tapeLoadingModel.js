const { AbstractModel } = await import('./svision/js/abstractModel.js?ver='+window.srcVersion);
const { BorderEntity } = await import('./borderEntity.js?ver='+window.srcVersion);
const { ZXVideoRAMEntity } = await import('./svision/js/platform/canvas2D/zx/zxVideoRAMEntity.js?ver='+window.srcVersion);
const { ArnoldLoader } = await import('./arnoldLoader.js?ver='+window.srcVersion);
const { ScreenUnpacker } = await import('./screenUnpacker.js?ver='+window.srcVersion);
const { ZX128EditorEntity } = await import('./svision/js/platform/canvas2D/zx/zx128EditorEntity.js?ver='+window.srcVersion);
const { TextEntity } = await import('./svision/js/platform/canvas2D/textEntity.js?ver='+window.srcVersion);
const { ZXColor } = await import('./svision/js/platform/canvas2D/zx/zxColor.js?ver='+window.srcVersion);
// begin code

/**
 * Loading from tape, the way the original does it on the Spectrum 128:
 * `load ""` typed letter by letter in the editor of 128 BASIC (the flashing
 * block of the cursor in the top left corner, the black bar `128 BASIC`
 * with its stripes near the bottom — ZX128EditorEntity), then the six blocks of the F.I.R.E. tape in its own order and
 * timing, and what its loader shows meanwhile.
 *
 * ★ **What the screen shows is measured** (tools/traceloading.py, the
 * simulated load frame by frame; sources/docs/tape_layout.md §4):
 *
 * - the ROM loads the BASIC: `Program: F.I.R.E.` on row 1, black on white,
 *   the border white with the ROM's stripes
 * - the BASIC runs the ARNOLD protection, which works in the video memory
 *   with the attributes at zero: the screen goes **black**, the border
 *   stays white for most of a second
 * - the loader (`$FEB0`): `FUXOFT PRESENTS...` on row 16, the border **red**
 *   while it waits for the tape and **black** while the tape plays — its
 *   copy of LD-BYTES has no stripes
 * - the `SCREEN` block: a **countdown** in the top left corner, from 0154
 *   (the length of the block in units of 32 bytes), its digits rolling; then
 *   the picture is unpacked, uncovered **column by column from the left** in
 *   some twenty frames
 * - the `FIRE CODE` block: the countdown from 1210 over the picture, nearly
 *   four minutes of it
 * - the end: the countdown's cells go black and the original waits for a key
 *
 * All of the loader's part is its own code converted (arnoldLoader.js,
 * checked by tools/matchtape.mjs call for call): the countdown is stepped by
 * the **edges of the tape** — sixteen calls of its hook for every byte.
 *
 * The three headers and the `SCREEN` block are played with their bytes
 * (audioManager.tapeBlockSound): the sound sends an event after every byte
 * and the countdown lives off those events, and the picture is unpacked out
 * of the very bytes that were heard. The BASIC and the program are not in
 * the remake's data: they are a pilot tone and noise in the block's timing,
 * and during the program the countdown is stepped **by the clock**, a byte
 * every `8 × (zero + one)` T states, until it has counted the block out.
 *
 * The remake shortens the waits (as Bobby Bearing's loading, operator
 * 2026-11-02 there): the pilot tones to PILOT_MS and the pauses to PAUSE_MS;
 * data/tape.json keeps the tape's own numbers.
 */
export class TapeLoadingModel extends AbstractModel {

  constructor(app) {
    super(app);
    this.id = 'TapeLoadingModel';

    this.inputLineEntity = null;
    this.commandPhase = 0;
    // what is typed into the editor of 128 BASIC, a key at a time; ENTER
    // after it clears the screen and the tape starts
    this.command = 'load ""';
    this.editorEntity = null;
    this.programNameEntity = null;
    this.screenEntity = null;
    this.app.stack.flashState = false;
    this.tapeBreak = false;
    // ★ the line BREAK reports while the ROM loads the BASIC: the command
    // typed directly, 0:1
    this.tapeBreakLine = '0:1';
    // whether BREAK works right now. ★ While the ROM loads the header and
    // the BASIC, SPACE is BREAK (the report, then the menu). Once the BASIC
    // runs, the protection has the machine with DI and its own LD-BYTES,
    // which ends on SPACE only to start the block again (`$FE8E`) — the
    // remake goes straight back to the menu there instead
    this.breakable = true;
    this.tapePhase = false;
    this.tape = null;
    this.blocks = null;
    this.loading = null;
    // the loader's conversion (arnoldLoader.js), made when the BASIC runs
    this.loader = null;
    // the picture being uncovered: its writes, how many are in, when it started
    this.reveal = null;
    // the program by the clock (loadByClock): when it started, the next byte
    this.clock = null;
    // the end of the tape: the original waits for a key
    this.waitingForKey = false;
  } // constructor

  /**
   * The tape as a script: the blocks in the order of the tape, the pauses
   * between them and what happens on the screen in between.
   * @returns {Object[]} The steps.
   */
  script() {
    var pause = (n, extra) => Object.assign({id: 'pause', duration: TapeLoadingModel.PAUSE_MS[n-1]}, extra || {});
    var pilot = (n) => ({id: 'pilot', block: n, duration: TapeLoadingModel.PILOT_MS[n-1]});
    return [
      {id: 'pause', duration: 1000},
      // the ROM loads the BASIC: header, then the program
      {id: 'block', block: 1, end: {id: 'setProgramName'}},
      pause(1),
      pilot(2),
      {id: 'noise', block: 2, duration: TapeLoadingModel.BASIC_MS, end: {id: 'runBasic'}},
      // ★ the protection decrypts itself, then the loader's title
      {id: 'pause', duration: TapeLoadingModel.PROTECTION_MS, end: {id: 'loaderInit'}},
      pause(2),
      // the loader reads SCREEN: header, then the picture, counted down
      {id: 'block', block: 3, start: {id: 'loaderHeader'}},
      pause(3),
      {id: 'block', block: 4, start: {id: 'loaderBody', header: 3}, end: {id: 'unpackPicture'}},
      {id: 'pause', duration: TapeLoadingModel.REVEAL_MS+200},
      pause(4),
      // and FIRE CODE: header, then the program — noise, the countdown by the clock
      {id: 'block', block: 5, start: {id: 'loaderHeader'}},
      pause(5),
      pilot(6),
      {id: 'noise', block: 6, start: {id: 'loaderBody', header: 5}, clock: true},
      // ★ the stub: the countdown goes dark and the original waits for a key
      {id: 'pause', duration: TapeLoadingModel.KEY_MS, start: {id: 'loaderStub'}}
    ];
  } // script

  init() {
    super.init();

    this.borderEntity.bkColor = ZXColor.white;
    this.desktopEntity.bkColor = ZXColor.white;

    // the editor of 128 BASIC, where the command is typed
    this.editorEntity = new ZX128EditorEntity(this.desktopEntity, this.app.fonts.zxFonts8x8Mono);
    this.desktopEntity.addEntity(this.editorEntity);

    // the bottom line, for the reports (BREAK, missing data)
    this.inputLineEntity = new TextEntity(this.desktopEntity, this.app.fonts.zxFonts8x8Mono, 0, 23*8, 32*8, 8, '', ZXColor.black, false, {align: 'left'});
    this.desktopEntity.addEntity(this.inputLineEntity);

    // ★ row 1, black on white ($38): `Program: F.I.R.E.` (tools/traceloading.py,
    // frame 256)
    this.programNameEntity = new TextEntity(this.desktopEntity, this.app.fonts.zxFonts8x8Mono, 0, 1*8, 32*8, 8, 'Program: F.I.R.E.', ZXColor.black, false, {});
    this.programNameEntity.hide = true;
    this.desktopEntity.addEntity(this.programNameEntity);

    // the tape and the loader's data: at once from localStorage, or from
    // the server when they are missing there (R-062)
    this.loadDataFiles(['tape', 'loading'], (files) => this.initData(files));
  } // init

  /**
   * The part of init() that needs the data files.
   * @param {Object|null} files - tape and loading, or null.
   */
  initData(files) {
    if (this.app.model !== this) {
      return;
    }
    files = files || {};
    this.loading = files.loading;
    if (!files.tape || !files.tape.blocks || !this.loading) {
      this.inputLineEntity.setText('TAPE DATA MISSING (tools/mktape.py)');
      this.sendEvent(3000, {id: 'setMenuModel'});
      return;
    }
    // the pilots cut to PILOT_MS for the sound; the tape's own numbers stay
    // in the data
    this.blocks = files.tape.blocks.map((block, i) => Object.assign({}, block,
      {pilotPulses: Math.round(TapeLoadingModel.PILOT_MS[i]*3500/block.pilot)}));
    this.app.audioManager.tapeData = {blocks: this.blocks};
    this.app.audioManager.tapeScreen = ScreenUnpacker.base64(this.loading.screen);
    this.tape = this.script();

    this.sendEvent(0, {id: 'openAudioBus', bus: 'tape', options: {}});
    this.sendEvent(1000, {id: 'updateCommand'});

    this.app.stack.flashState = false;
    this.sendEvent(330, {id: 'changeFlashState'});
  } // initData

  newBorderEntity() {
    // no X in the border, like the other screens: a click or a touch anywhere
    // in the border is BREAK (handleEvent) while the ROM loads, a second one
    // goes back to the menu; from the BASIC on it goes back at once, and
    // Escape or GamepadExit go back straight away always
    return new BorderEntity(false, false);
  } // newBorderEntity

  shutdown() {
    super.shutdown();
    this.sendEvent(0, {id: 'closeAllAudioBuses'});
  } // shutdown

  /**
   * The border of the loader: ★ red while its LD-BYTES waits for the tape
   * (`$FC92`: `$0A`), black once it has found an edge (`$FD35`: `$08`). The
   * ROM's own stripes while the ROM loads.
   * @param {string|false} signal - 'pilotTone', 'dataTone' or false (silence).
   */
  setBorder(signal) {
    if (this.loader) {
      this.sendEvent(0, {id: 'setBorderAnimation', value: false});
      this.borderEntity.bkColor = (signal === false && !this.waitingForKey) ? ZXColor.red : ZXColor.black;
    } else {
      this.sendEvent(0, {id: 'setBorderAnimation', value: signal});
    }
  } // setBorder

  /**
   * The next step of the tape.
   */
  nextStep() {
    if (this.tapeBreak) {
      return;
    }
    var step = this.tape[this.tapePhase];
    if (step.start) {
      this.handleEvent(step.start);
    }
    switch (step.id) {
      case 'block':
        this.sendEvent(0, {id: 'playSound', bus: 'tape', sound: 'tapeBlock'+step.block, options: false});
        this.setBorder('pilotTone');
        // the block ends itself with `tapeBlockEnd`; this only catches a bus
        // that never got to play it. The length is the sound's own
        // (audioManager.tapeBlockMs)
        this.sendEvent(this.app.audioManager.tapeBlockMs(step.block)+2000, {id: 'updateTape'});
        return;
      case 'pilot':
        this.sendEvent(0, {id: 'playSound', bus: 'tape', sound: 'tapePilot'+step.block, options: {repeat: true}});
        this.setBorder('pilotTone');
        this.sendEvent(step.duration, {id: 'updateTape'});
        return;
      case 'noise':
        this.sendEvent(0, {id: 'playSound', bus: 'tape', sound: 'tapeNoise'+step.block, options: false});
        this.setBorder('dataTone');
        if (step.clock) {
          // the block lasts as long as its bytes take (loadByClock)
          this.clock = {start: null, next: 0, block: step.block};
        } else {
          this.sendEvent(step.duration, {id: 'updateTape'});
        }
        return;
      case 'pause':
        this.sendEvent(0, {id: 'stopAudioBus', bus: 'tape'});
        this.setBorder(false);
        this.sendEvent(step.duration, {id: 'updateTape'});
        return;
    }
  } // nextStep

  /**
   * The step is over: what it leaves behind, and the step after it.
   */
  endStep() {
    this.cancelEvent('updateTape');
    var step = this.tape[this.tapePhase];
    if (step.end) {
      this.handleEvent(step.end);
    }
    this.tapePhase++;
    if (this.tapePhase < this.tape.length) {
      this.nextStep();
    } else {
      this.sendEvent(0, {id: 'setMenuModel'});
    }
  } // endStep

  /**
   * Copies what the loader wrote into its screen to the entity.
   */
  flushLoader() {
    var dirty = this.loader.dirty;
    for (var i = 0; i < dirty.length; i++) {
      this.screenEntity.pokeOffset(dirty[i], this.loader.screen[dirty[i]]);
    }
    dirty.length = 0;
  } // flushLoader

  handleEvent(event) {
    if (super.handleEvent(event)) {
      return true;
    }

    switch (event.id) {

      case 'changeFlashState':
        this.app.stack.flashState = !this.app.stack.flashState;
        this.sendEvent(330, {id: 'changeFlashState'});
        return true;

      case 'updateCommand':
        // a key at a time; after the last one ENTER, which clears the
        // editor away and starts the tape
        this.sendEvent(0, {id: 'playSound', bus: 'tape', sound: 'keyboardSound', options: false});
        if (this.commandPhase < this.command.length) {
          this.commandPhase++;
          this.editorEntity.setText(this.command.substring(0, this.commandPhase));
          this.sendEvent(this.commandPhase < this.command.length ? TapeLoadingModel.KEY_TYPE_MS : TapeLoadingModel.KEY_ENTER_MS, {id: 'updateCommand'});
        } else {
          this.editorEntity.destroy();
          this.editorEntity = null;
          this.tapePhase = 0;
          this.nextStep();
        }
        return true;

      case 'updateTape':
        if (!this.tapeBreak && this.tapePhase !== false) {
          this.endStep();
        }
        return true;

      case 'tapePilotEnd':
        if (!this.tapeBreak && !this.loader) {
          this.sendEvent(0, {id: 'setBorderAnimation', value: 'dataTone'});
        }
        return true;

      case 'tapeByte':
        // ★ one byte of a block the loader reads: sixteen edges, sixteen
        // calls of its hook — the countdown of the SCREEN block lives off
        // the sound
        if (this.loader && !this.tapeBreak) {
          this.loader.byte();
          this.flushLoader();
        }
        return true;

      case 'tapeBlockEnd':
        var step = this.tapePhase === false ? null : this.tape[this.tapePhase];
        if (!this.tapeBreak && step && step.id == 'block' && step.block == event.data.block) {
          this.endStep();
        }
        return true;

      case 'setProgramName':
        this.programNameEntity.hide = false;
        return true;

      case 'runBasic':
        // ★ USR 24082: the protection copies itself into the video memory
        // and runs there with every attribute at zero — a black screen; the
        // border is still the ROM's white. No BREAK from here on
        this.breakable = false;
        if (this.programNameEntity) {
          this.programNameEntity.destroy();
          this.programNameEntity = null;
        }
        this.desktopEntity.bkColor = ZXColor.black;
        this.screenEntity = new ZXVideoRAMEntity(this.desktopEntity, 0, 0);
        this.screenEntity.clear(0, 0x00);
        this.desktopEntity.addEntity(this.screenEntity);
        var entities = this.desktopEntity.entities;
        entities.push(entities.splice(entities.indexOf(this.inputLineEntity), 1)[0]);
        return true;

      case 'loaderInit':
        // ★ `$FEB0`: the loader's title; from now on the border is the
        // loader's (setBorder)
        var fonts = this.app.fonts.zxFonts8x8Mono;
        this.loader = new ArnoldLoader(this.loading, (char) => fonts.glyphBytes(char));
        this.loader.init();
        this.loader.dirty.length = 0;
        this.screenEntity.restore(this.loader.screen);
        return true;

      case 'loaderHeader':
        this.loader.startHeader();
        return true;

      case 'loaderBody':
        // the header the loader has just read (data/tape.json), without its
        // flag and checksum
        var bytes = this.blocks[event.header-1].bytes;
        var header = [];
        for (var i = 1; i <= 17; i++) {
          header.push(parseInt(bytes.substr(i*2, 2), 16));
        }
        this.loader.startBody(header);
        return true;

      case 'unpackPicture':
        // ★ `$FF0C`: the block inverted and its routine run — the bytes that
        // were just heard; uncovered in loopModel
        var block = this.app.audioManager.tapeScreen;
        this.reveal = {writes: this.loader.unpackPicture(block.subarray(1, block.length-1)),
                       done: 0, start: null};
        return true;

      case 'loaderStub':
        // ★ `$FF34`: the countdown's cells black, then the wait for a key
        this.loader.stub();
        this.flushLoader();
        this.borderEntity.bkColor = ZXColor.black;
        this.waitingForKey = true;
        return true;

      case 'setMenuModel':
        this.app.setModel('MenuModel');
        return true;

      case 'keyPress':
        switch (event.key) {
          case 'Escape':
          case 'GamepadExit':
            this.app.setModel('MenuModel');
            return true;
          case ' ':
          case 'Enter':
          case 'GamepadOK':
            if (this.break()) {
              return true;
            }
            break;
          case 'Mouse1':
          case 'Mouse2':
          case 'Mouse4':
            this.app.inputEventsManager.keysMap[event.key] = this.borderEntity;
            return true;
          case 'Touch':
            this.app.inputEventsManager.touchesMap[event.identifier] = this.borderEntity;
            return true;
        }
        break;

      case 'keyRelease':
        switch (event.key) {
          case 'Mouse1':
          case 'Mouse2':
          case 'Mouse4':
            if (this.app.inputEventsManager.keysMap[event.key] === this.borderEntity) {
              this.break();
            }
            return true;
          case 'Touch':
            if (this.app.inputEventsManager.touchesMap[event.identifier] === this.borderEntity) {
              this.break();
            }
            return true;
        }
        break;

      case 'errorAudioBus':
        this.app.showErrorMessage(event.error, 'reopen');
        return true;
    }

    return false;
  } // handleEvent

  /**
   * Stops the load the way BREAK does on the real machine, or leaves when
   * the tape is already stopped. From the BASIC on the remake goes straight
   * back to the menu (`breakable`) — and that is also the key the original
   * waits for at the end of the tape.
   * @returns {boolean} True when the event was consumed.
   */
  break() {
    if (this.tapeBreak) {
      this.app.setModel('MenuModel');
      return true;
    }

    if (this.tapePhase !== false) {
      if (!this.breakable) {
        this.app.setModel('MenuModel');
        return true;
      }
      this.cancelEvent('updateTape');
      this.cancelEvent('setMenuModel');
      this.sendEvent(0, {id: 'stopAudioBus', bus: 'tape'});
      this.tapeBreak = true;
      this.inputLineEntity.setText('D BREAK - CONT repeats, '+this.tapeBreakLine);
      this.inputLineEntity.hide = false;
      this.sendEvent(0, {id: 'setBorderAnimation', value: false});
      this.sendEvent(5000, {id: 'setMenuModel'});
      return true;
    }
    return false;
  } // break

  /**
   * ★ The picture as the original's routine writes it: column by column
   * from the left, the attributes last. The original takes some twenty
   * frames over it (tools/traceloading.py, frames 3149-3169); here the
   * writes are spread evenly over REVEAL_MS.
   * @param {number} timestamp - The model's clock, ms.
   */
  revealPicture(timestamp) {
    var reveal = this.reveal;
    if (!reveal || this.tapeBreak) {
      return;
    }
    if (reveal.start === null) {
      reveal.start = timestamp;
    }
    var total = reveal.writes.offsets.length;
    var due = Math.min(total, Math.floor(total*(timestamp-reveal.start)/TapeLoadingModel.REVEAL_MS));
    reveal.done = this.loader.reveal(reveal.writes, reveal.done, due);
    this.flushLoader();
    if (reveal.done >= total) {
      this.reveal = null;
    }
  } // revealPicture

  /**
   * ★ The program by the clock: a byte every `8 × (zero + one)` T states
   * (a bit is two pulses, a zero or a one), as many as the time since the
   * block started says, each sixteen calls of the loader's hook — the
   * countdown goes on at the tape's pace while the sound is noise. The flag,
   * the data and the checksum in, the block is over.
   * @param {number} timestamp - The model's clock, ms.
   */
  loadByClock(timestamp) {
    var clock = this.clock;
    var step = this.tapePhase === false ? null : this.tape[this.tapePhase];
    if (!clock || !this.loader || this.tapeBreak || !step || step.block != clock.block) {
      return;
    }
    if (clock.start === null) {
      clock.start = timestamp;
    }
    var block = this.blocks[clock.block-1];
    var byteMs = 8*(block.zero+block.one)/3500;
    var due = Math.min(block.length, Math.floor((timestamp-clock.start)/byteMs));
    while (clock.next < due) {
      this.loader.byte();
      clock.next++;
    }
    this.flushLoader();
    if (clock.next >= block.length) {
      this.clock = null;
      this.endStep();
    }
  } // loadByClock

  loopModel(timestamp) {
    super.loopModel(timestamp);
    this.revealPicture(timestamp);
    this.loadByClock(timestamp);
    this.drawModel();
  } // loopModel

} // TapeLoadingModel

/** the pilot tones of the six blocks as the remake plays them, in ms (the tape's: 5.0 and 2.0 s) */
TapeLoadingModel.PILOT_MS = [3000, 2000, 3000, 2000, 3000, 2000];
/** the pauses after the six blocks as the remake plays them, in ms */
TapeLoadingModel.PAUSE_MS = [1000, 1000, 1000, 1000, 1000, 0];
/** the noise for the BASIC, in ms (the tape's: 12.4 s) */
TapeLoadingModel.BASIC_MS = 4000;
/** ★ the black screen while the protection runs: frames 1031-1074 of the simulated load, 0.86 s */
TapeLoadingModel.PROTECTION_MS = 860;
/** ★ how long the picture takes to be uncovered: frames 3149-3169, 0.4 s */
TapeLoadingModel.REVEAL_MS = 400;
/** how long the end of the tape waits for a key before the menu comes back by itself, in ms */
TapeLoadingModel.KEY_MS = 10000;
/** between the keys of the command typed into the editor, and before its ENTER, in ms */
TapeLoadingModel.KEY_TYPE_MS = 300;
TapeLoadingModel.KEY_ENTER_MS = 800;
