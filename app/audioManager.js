const { AbstractAudioManager } = await import('./svision/js/audio/abstractAudioManager.js?ver='+window.srcVersion);
const { AudioWorkletHandler } = await import('./svision/js/audio/audioWorkletHandler.js?ver='+window.srcVersion);
const { AudioScriptProcessorHandler } = await import('./svision/js/audio/audioScriptProcessorHandler.js?ver='+window.srcVersion);
const { AudioSilentHandler } = await import('./svision/js/audio/audioSilentHandler.js?ver='+window.srcVersion);
const { AudioChipHandler } = await import('./svision/js/audio/audioChipHandler.js?ver='+window.srcVersion);
const { AY } = await import('./svision/js/audio/chip/ay.js?ver='+window.srcVersion);
const { ScreenLayout } = await import('./screenLayout.js?ver='+window.srcVersion);
const { Tool } = await import('./svision/js/tool.js?ver='+window.srcVersion);
const { ZXMachineSounds } = await import('./svision/js/platform/canvas2D/zx/zxMachineSounds.js?ver='+window.srcVersion);
const { ScreenUnpacker } = await import('./screenUnpacker.js?ver='+window.srcVersion);
const { AyPlayer } = await import('./ayPlayer.js?ver='+window.srcVersion);
// begin code

/**
 * Audio manager.
 *
 * ★ The remake is the **128K variant** (ZADANI chap. 10/1), so the sound of
 * the game is the machine's chip: the bus **`sounds`** is an AY-3-8912
 * (svision `audio/chip/ay.js` at the clock of the Spectrum 128) in an
 * AudioWorklet, fed with register writes placed in the frame by T state
 * (svision `AudioChipHandler`, `ChipStream`). ★ What is written into it is
 * what the original's player writes (app/ayPlayer.js, M6): the game model
 * steps the player once a pass and hands the fourteen writes of the step
 * over ({@link AudioManager#writePass}); the SOUNDS dialog plays an effect
 * of the game through the same player to set the level against.
 *
 * The other bus, **`tape`**, is for SHOW TAPE LOADING only. A tape is not a
 * matter of the chip: it is the pulses on the EAR input, heard through the
 * ULA, so it is played by svision's pulse handlers — the ROM's key click
 * and the six blocks as data/tape.json times them (tools/mktape.py), all in
 * the ROM's timing (pilot 2168 T, sync 667 / 735 T, bits 855 / 1710 T):
 *
 * - `tapeBlock<n>`: a block **with its bytes** — the three headers
 *   (data/tape.json) and the `SCREEN` block (data/loading.json), whose
 *   bytes are the loading picture packed: the sound sends `tapeByte` after
 *   every byte and the tape loading steps the loader's countdown by them
 *   (tapeLoadingModel.js)
 * - `tapePilot<n>` and `tapeNoise<n>`: the pilot tone and data of no
 *   content for the two blocks the remake does not carry — the BASIC with
 *   the protection and the program (the way Manic Miner sounds its data)
 *
 * One slider for both (R-024).
 */
export class AudioManager extends AbstractAudioManager {

  /**
   * ★ The bus of the chip: the AY at 1 773 400 Hz, and the unit a write is
   * placed by is a **T state** of the 128K's frame (70 908 of them). The
   * frames come **50 a second, by the worker's clock**: a pass of the game
   * is two frames and the worker ticks every 40 ms (the original's pass is
   * 39.98 ms, ZADANI chap. 10), so a stream at the machine's own 50.02 Hz
   * would run away from the worker by its whole latency every two and a
   * half minutes and re-anchor with a hiccup. The writes are placed 60 ms
   * ahead of the audio thread.
   */
  static get AY_OPTIONS() {
    return {chip: 'AY', chipSource: 'audio/chip/ay.js', clock: AY.CLOCK_ZX128,
            rate: 2000/ScreenLayout.PASS_MS, lines: ScreenLayout.FRAME_TSTATES, latency: 0.06, maxLead: 0.25, gain: 3};
  } // AY_OPTIONS

  constructor(app) {
    super(app);
    this.id = 'AudioManager';
    // the one slider, out of its cookie (the volume dialog writes it); 5 the
    // first time
    this.volume = {};
    this.volume.sounds = Math.min(10, Math.max(0, Math.round(Number(Tool.readCookie('audioBusSoundsLevel', 5)))));
    // data/tape.json and the bytes of the SCREEN block, handed over by the
    // tape loading (they may have come from the server rather than from
    // localStorage)
    this.tapeData = null;
    this.tapeScreen = null;
  } // constructor

  /**
   * Reads a data file delivered with appData; see {@link Tool.loadDataFile}.
   * @param {string} key - The data file name without its extension.
   * @returns {Object|null} The parsed content, or null.
   */
  loadDataFile(key) {
    // through the model: a file its loadDataFiles() had to get from the
    // server is there, not in localStorage (R-062)
    var model = this.app.model;
    return model && model.loadDataFile ? model.loadDataFile(key) : Tool.loadDataFile(key);
  } // loadDataFile

  /**
   * A block of the tape as the tape loading handed it over.
   * @param {number} number - The block, 1-6 in the order of the tape.
   * @returns {Object|null}
   */
  tapeBlock(number) {
    var tape = this.tapeData || this.loadDataFile('tape');
    return tape && tape.blocks && tape.blocks[number-1] ? tape.blocks[number-1] : null;
  } // tapeBlock

  /**
   * The bytes of a block as they go on the tape (flag and checksum
   * included), for the blocks the remake has them of.
   * @param {Object} block - The block of data/tape.json.
   * @returns {Uint8Array|string|null} The bytes, or null.
   */
  tapeBlockBytes(block) {
    if (block.bytes) {
      return block.bytes;                 // a header, in hex
    }
    if (block.block == 4) {
      if (!this.tapeScreen) {
        var loading = this.loadDataFile('loading');
        this.tapeScreen = loading ? ScreenUnpacker.base64(loading.screen) : null;
      }
      return this.tapeScreen;
    }
    return null;
  } // tapeBlockBytes

  /**
   * One block of the tape as it sounds: the pilot, the two sync pulses,
   * every byte and the terminating pulse (svision's ZXMachineSounds.tapeBlock).
   * Three events come with it and the tape loading lives off them rather
   * than off a timer:
   *
   * - `tapePilotEnd` when the pilot is over,
   * - `tapeByte` after every byte, the flag and the checksum too, with its
   *   number `at` — the loader's hook is called sixteen times for each
   *   (arnoldLoader.js),
   * - `tapeBlockEnd` when the sound is over — the tape moves on.
   *
   * @param {number} sampleRate
   * @param {number} level - Bus volume.
   * @param {number} number - The block, 1-6.
   * @returns {Object|false} svision pulse data, or false without the bytes.
   */
  tapeBlockSound(sampleRate, level, number) {
    var block = this.tapeBlock(number);
    var bytes = block ? this.tapeBlockBytes(block) : null;
    if (!bytes) {
      return false;
    }
    return ZXMachineSounds.tapeBlock(sampleRate, level, block, bytes,
      {pilotEndEvent: 'tapePilotEnd', byteEvent: 'tapeByte', endEvent: 'tapeBlockEnd',
       eventData: {block: number}});
  } // tapeBlockSound

  /**
   * The pilot tone of a block on its own, repeated for as long as the tape
   * loading lets it play.
   * @param {number} sampleRate
   * @param {number} level - Bus volume.
   * @param {number} number - The block, 1-6.
   * @returns {Object|false} svision pulse data.
   */
  tapePilotSound(sampleRate, level, number) {
    var block = this.tapeBlock(number);
    if (!block) {
      return false;
    }
    return {fragments: [ZXMachineSounds.pulse(sampleRate, block.pilot)], pulses: [0], volume: level};
  } // tapePilotSound

  /**
   * Data of no content in a block's timing: the two sync pulses and endless
   * random bits, until the tape loading stops them.
   * @param {number} sampleRate
   * @param {number} level - Bus volume.
   * @param {number} number - The block, 1-6.
   * @returns {Object|false} svision pulse data.
   */
  tapeNoiseSound(sampleRate, level, number) {
    var block = this.tapeBlock(number);
    if (!block) {
      return false;
    }
    var fragments = [block.sync[0], block.sync[1], block.zero, block.one].map(
      (tStates) => ZXMachineSounds.pulse(sampleRate, tStates));
    return {fragments: fragments, pulses: [0, 1], volume: level,
            infinityRndPulses: {fragments: [2, 3], quantity: 2}};
  } // tapeNoiseSound

  /**
   * How long a block with bytes plays, in ms, **as it sounds**: the pulse
   * lengths rounded to whole samples at the context's sample rate play
   * longer than the tape's `durationMs`, and a fallback timer has to count
   * with that (the lesson of Bobby Bearing, 2026-11-02).
   * @param {number} number - The block, 1-6.
   * @returns {number} Milliseconds, 0 without the data.
   */
  tapeBlockMs(number) {
    var sampleRate = this.getSampleRate();
    var audioData = this.tapeBlockSound(sampleRate, 1, number);
    if (!audioData) {
      return 0;
    }
    var samples = 0;
    for (var i = 0; i < audioData.pulses.length; i++) {
      samples += audioData.fragments[audioData.pulses[i]];
    }
    return Math.round(samples*1000/sampleRate);
  } // tapeBlockMs

  /**
   * The handler of a bus: the chip in a worklet for `sounds`, the pulse
   * handlers for `tape`, or the silent one when nothing would be heard
   * (unless the volume dialog says otherwise) or the browser cannot do it.
   * @param {string} bus - The bus asked for.
   * @param {Object} options - The bus options, which the chip's are put into.
   * @returns {Object} The handler.
   */
  createAudioHandler(bus, options) {
    var volume = this.volumeLevel(this.volume.sounds);

    if (options.audioSilentHandler != 'disable' && volume == 0.0) {
      return new AudioSilentHandler(this.app);
    }

    if (this.unsupportedAudioBus == false) {
      this.unsupportedAudioBus = Tool.readCookie('unsupportedAudioBus', false);
    }

    if (bus != 'tape') {
      // the chip: no fallback, a browser without AudioWorklet stays silent
      if (this.unsupportedAudioBus !== false) {
        Tool.writeCookie('unsupportedAudioBus', 'AudioChipHandler');
        return new AudioSilentHandler(this.app);
      }
      Object.assign(options, AudioManager.AY_OPTIONS);
      var chipHandler = new AudioChipHandler(this.app);
      chipHandler.setBusVolume(volume);
      return chipHandler;
    }

    // the tape: pulses, as the EAR input carries them
    var audioHandler = false;
    switch (this.unsupportedAudioBus) {
      case false:
        audioHandler = new AudioWorkletHandler(this.app);
        break;
      case 'AudioWorkletHandler':
        Tool.writeCookie('unsupportedAudioBus', 'AudioWorkletHandler');
        audioHandler = new AudioScriptProcessorHandler(this.app);
        break;
      default:
        Tool.writeCookie('unsupportedAudioBus', 'AudioScriptProcessorHandler');
        audioHandler = new AudioSilentHandler(this.app);
        break;
    }

    if (bus in this.restartSounds) {
      this.app.model.sendEvent(1, {id: 'playSound', bus: bus, sound: this.restartSounds[bus].sound, options: this.restartSounds[bus].options});
    }

    return audioHandler;
  } // createAudioHandler

  /**
   * A slider moved while its bus is open (the volume dialog): the chip's bus
   * gets the level again.
   * @param {string} bus - The bus whose level may have changed.
   */
  refreshVolume(bus) {
    var handler = this.buses[bus];
    if (handler && typeof handler.setBusVolume === 'function') {
      handler.setBusVolume(this.volumeLevel(this.volume.sounds));
    }
  } // refreshVolume

  audioData(bus, sound, options) {
    var data = super.audioData(bus, sound, options);
    if (data !== false) {
      return data;
    }

    if (sound == 'volumeSample') {
      return this.volumeSample();
    }
    var sampleRate = this.getSampleRate();
    var level = this.volumeLevel(this.volume.sounds);
    var tape = /^tape(Block|Pilot|Noise)(\d+)$/.exec(sound);
    if (tape) {
      return this['tape'+tape[1]+'Sound'](sampleRate, level, Number(tape[2]));
    }
    if (sound == 'keyboardSound') {
      // the keys of the 128K's editor, where LOAD TAPE types its command
      return ZXMachineSounds.keyClick128(sampleRate, level);
    }
    return false;
  } // audioData

  /**
   * ★ The writes of one step of the player (app/ayPlayer.js) into the chip.
   * The game steps the player once a pass and a pass is two frames of the
   * machine, so pass `n` is the frame `2n` of the stream — the writes keep
   * the original's spacing whatever the worker's timer does, and a pause
   * re-anchors the stream (svision `ChipStream`). ? Where in the frame the
   * original's step falls depends on how long its pass took (tools/
   * matchsound.mjs prints the range); the remake puts it at the frame's start.
   * @param {number} pass - The worker's pass counter.
   * @param {Array} writes - `[[register, value], …]` in the original's order.
   */
  writePass(pass, writes) {
    if (!writes || !writes.length) {
      return;
    }
    this.writeChip('sounds', {frame: 2*pass, writes: writes.map((write) => [0, write[0], write[1]])});
  } // writePass

  /**
   * ★ The writes of one step of the player stepped **every frame**, as the
   * original's menu steps it in its interrupt (`$EB2D`): step `n` is the
   * frame `n` of the stream (the about screen plays the menu's tune so).
   * @param {number} frame - The step counter.
   * @param {Array} writes - `[[register, value], …]` in the original's order.
   */
  writeFrame(frame, writes) {
    if (!writes || !writes.length) {
      return;
    }
    this.writeChip('sounds', {frame: frame, writes: writes.map((write) => [0, write[0], write[1]])});
  } // writeFrame

  /**
   * ★ The sample of the SOUNDS dialog: **an effect of the game** — the one
   * of a collected bonus (8) — played by the original's player the way the
   * game plays it, a step every other frame, up to the step in which its
   * track says it is over (`$C8BE`); then the chip is silenced (`$C3D7`),
   * because the player would go on with the hum of the engine. Without
   * data/music.json a plain note of the chip: channel A at 440 Hz.
   * @returns {Object} A script for the chip handler: one list of writes a frame.
   */
  volumeSample() {
    var frames = [];
    var place = (writes) => writes.map((write) => [0, write[0], write[1]]);
    var music = this.loadDataFile('music');
    if (music) {
      var player = new AyPlayer(music);
      player.pass(8);
      for (var step = 0; step < 200 && player.busy !== 0; step++) {
        frames.push(place(player.take()), []);
        player.pass(AyPlayer.NO_EFFECT);
      }
      player.take();
      player.silence();
      frames.push(place(player.take()));
      return {script: frames};
    }
    frames.push([[0, 0, 0xFC], [0, 1, 0x00], [0, 7, 0x3E], [0, 8, 0x0F]]);
    for (var i = 0; i < 12; i++) {
      frames.push([]);
    }
    frames.push([[0, 8, 0x00], [0, 7, 0x3F]]);
    return {script: frames};
  } // volumeSample

  volumeLevel(volume) {
    var levels = [0, 0.005, 0.01, 0.02, 0.04, 0.07, 0.1, 0.14, 0.18, 0.23, 0.29];
    return levels[volume];
  } // volumeLevel

} // AudioManager
