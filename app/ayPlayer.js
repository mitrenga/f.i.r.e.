// begin code

/**
 * The original's AY player, converted from its code at `$C350`-`$C834`
 * **over the original's memory** (sources/docs/disasm_notes.md §6).
 *
 * ★ **One player for everything the 128K sounds.** The tune of the menu, the
 * tune of the end of a game and the effects of the game are all "songs" of
 * the same player: a header of six bytes — three pointers, a track for each
 * channel of the chip — copied to `$C835`, `$C359` to start it and `$C544`
 * to step it. The menu steps it in its interrupt, 50 times a second
 * (`$EB2D`); the game once at the end of a pass, 25 times a second
 * (`$EE4F`). The effects of the game are the headers 0-10 of the table at
 * `$C83B`, the tune of the menu is the header 12 and the tune of the end of
 * a game the header 13 (data/music.json, tools/dumpmusic.py).
 *
 * ★ **The data are read by the original's addresses.** The tracks call and
 * jump into one another, the volume envelopes and the ornaments are shared,
 * and the player keeps its variables among them, so the whole range comes
 * as one block of bytes with its base address and this file reads and
 * writes it the way the code does. The variables of a channel (`IX`, 20
 * bytes at `$C460`, `$C474`, `$C488`):
 *
 *     +0  the track's pointer            +9   the volume
 *     +2  the note's steps to go         +A   the volume envelope's start
 *     +3  the mixer: bit 0 tone off,     +C   the ornament's pointer
 *         bit 3 noise off                +E   flags: 0 legato, 1 legato running,
 *     +4  the volume envelope's pointer       2 new note, 3 ornament by notes
 *     +6  its steps to go                +F   the transposition
 *     +7  the period                     +10  the ornament's start
 *                                        +12  the note
 *
 * ★ **A stack for each channel.** The original switches `SP` to a stack of
 * the channel (32 bytes below `$C420`, `$C440`, `$C460`) while it reads the
 * track: a call pushes where to return, a loop pushes its count and its
 * start. The stacks are in the block and are pushed and popped here the
 * same way; the return addresses of the code's own `CALL`s, which the
 * original leaves below the top, are not written.
 *
 * ★ **A step ends with fourteen writes**: the registers 13 down to 0 out of
 * their shadow at `$C3E6` (`$C585`), every step, whether they changed or
 * not — register 13 too, which restarts the chip's envelope. They are kept
 * in `writes` in the original's order; whoever steps the player takes them
 * ({@link AyPlayer#take}) and places them in time.
 *
 * ★ **The game's side** (`$EE1E`, {@link AyPlayer#pass}): a pass asks for an
 * effect through `($EF67)`; the latch `($F83C)` holds the effect playing,
 * and one with bit 7 set cannot be replaced until its track says it is over
 * — the track's command `$8C` calls `$C8BE`, which clears the byte `($FFFD)`
 * of the memory, and the pass that finds it clear opens the latch. A death
 * sets the latch to 1 before it asks for its effect (`$ED47`), a new life
 * clears it (`$F6FD`).
 *
 * ★ **The player reads the ROM.** `$C359` clears the ornament of every
 * channel (`($C470)` = 0) and a track that sets none of its own has its
 * notes bent by what is at the address 0: the bytes of the Spectrum's ROM
 * from `$0000` on (`$F3`, `$AF`, `$11`, `$FF`, `$FF`, `$C3`, … — a step of
 * the period each, and `$80` a jump). It is the original's sound, so the
 * data bring the bytes the player gets to (`rom`, tools/dumpmusic.py).
 *
 * Free of the DOM and of the audio: tools/matchsound.mjs steps it against
 * the writes recorded from the original (tools/tracesound.py).
 */
export class AyPlayer {

  /** ★ `($EF67)` when a pass asks for nothing (`$EE29`) */
  static get NO_EFFECT() { return 0x63; }

  /**
   * @param {Object} music - data/music.json: {base, headers, menu, over, busy, bytes, rom}.
   * @param {Uint8Array|Array} [rom] - The bytes of the ROM from `$0000`,
   * instead of the ones the data bring (a tool measures with the machine's).
   */
  constructor(music, rom) {
    this.id = 'AyPlayer';
    this.music = music;
    this.base = music.base;
    this.image = AyPlayer.bytesOf(music.bytes);
    // ★ the start of the ROM: an ornament nobody set is read from `$0000`
    this.rom = rom || (music.rom ? AyPlayer.bytesOf(music.rom) : new Uint8Array(0));
    // how far into the ROM the player has read (a tool's measure)
    this.romTop = 0;
    this.reset();
  } // constructor

  /**
   * @param {string} data - base64.
   * @returns {Uint8Array} The bytes.
   */
  static bytesOf(data) {
    var binary = atob(data);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } // bytesOf

  /** The memory as the tape brings it: nothing started yet. */
  reset() {
    this.mem = this.image.slice();
    // ★ `($F83C)` and `($FFFD)`
    this.latch = 0;
    this.busy = this.music.busy;
    // the stack of the channel being stepped
    this.sp = 0;
    // the writes of the steps not taken yet: [register, value]
    this.writes = [];
    // reads outside the block (a tool counts them as differences)
    this.strayReads = 0;
  } // reset

  // --------------------------------------------------------------- the memory

  rb(address) {
    address &= 0xFFFF;
    if (address < this.rom.length) {
      if (address >= this.romTop) {
        this.romTop = address+1;
      }
      return this.rom[address];
    }
    var offset = address-this.base;
    if (offset < 0 || offset >= this.mem.length) {
      this.strayReads++;
      return 0xFF;
    }
    return this.mem[offset];
  } // rb

  rw(address) {
    return this.rb(address) | (this.rb(address+1) << 8);
  } // rw

  wb(address, value) {
    var offset = (address & 0xFFFF)-this.base;
    if (offset < 0 || offset >= this.mem.length) {
      throw new Error('AyPlayer: a write outside the data, $'+(address & 0xFFFF).toString(16));
    }
    this.mem[offset] = value & 0xFF;
  } // wb

  ww(address, value) {
    this.wb(address, value);
    this.wb(address+1, value >> 8);
  } // ww

  push(value) {
    this.sp = (this.sp-2) & 0xFFFF;
    this.ww(this.sp, value);
  } // push

  pop() {
    var value = this.rw(this.sp);
    this.sp = (this.sp+2) & 0xFFFF;
    return value;
  } // pop

  /** ★ `$C59B`: a register's shadow. */
  shadow(register, value) {
    this.wb(0xC3E6+register, value);
  } // shadow

  /** ★ `$C585`: the registers 13 down to 0 out to the chip. */
  flush() {
    for (var register = 13; register >= 0; register--) {
      this.writes.push([register, this.rb(0xC3E6+register)]);
    }
  } // flush

  /**
   * The writes made since the last call, in the original's order.
   * @returns {Array} `[[register, value], …]`.
   */
  take() {
    var writes = this.writes;
    this.writes = [];
    return writes;
  } // take

  // --------------------------------------------------------------- the player

  /**
   * A song by its header: the six bytes copied to `$C835` and the player
   * started (`$EE2E`-`$EE43`, `$EA86`, `$E7F7`).
   * @param {number} number - The header of the table `$C83B`.
   */
  start(number) {
    var from = this.music.headers+6*number;
    for (var i = 0; i < 6; i++) {
      this.wb(0xC835+i, this.rb(from+i));
    }
    this.init();
  } // start

  /** ★ `$C359`: the three channels to the start of their tracks. */
  init() {
    var channels = [0xC460, 0xC474, 0xC488];
    for (var i = 0; i < 3; i++) {
      var ix = channels[i];
      this.ww(ix, this.rw(0xC835+2*i));
      this.wb(ix+0x02, 1);
      this.wb(ix+0x03, 8);
      this.ww(0xC3FA+2*i, 0xC420+0x20*i);
      this.ww(ix+0x0E, 0);
      this.ww(ix+0x10, 0);
    }
    this.wb(0xC3F4, 0);
  } // init

  /** ★ `$C3D7`: silence — the mixer closed and the registers out. */
  silence() {
    this.shadow(7, 0xFF);
    this.flush();
  } // silence

  /** ★ `$C544`: a step — the three channels, the mixer, the registers out. */
  step() {
    this.ww(0xC3FA, this.channel(0xC460, this.rw(0xC3FA), 1));
    this.ww(0xC3FC, this.channel(0xC474, this.rw(0xC3FC), 2));
    this.ww(0xC3FE, this.channel(0xC488, this.rw(0xC3FE), 3));
    var rlca = (value) => ((value << 1) | (value >> 7)) & 0xFF;
    var mixer = rlca(this.rb(0xC48B));
    mixer = rlca(this.rb(0xC477) | mixer);
    this.shadow(7, this.rb(0xC463) | mixer);
    this.flush();
  } // step

  /**
   * ★ `$C5B0`: a channel's step on its own stack.
   * @param {number} ix - The channel's variables.
   * @param {number} sp - Its stack.
   * @param {number} number - 1-3.
   * @returns {number} Its stack after the step (`$C5A4`).
   */
  channel(ix, sp, number) {
    this.sp = sp;
    this.wb(0xC3F5, number);
    var duration = (this.rb(ix+0x02)-1) & 0xFF;
    this.wb(ix+0x02, duration);
    if (duration !== 0 || this.track(ix)) {
      this.envelope(ix);
      this.ornament(ix);
    }
    this.output(ix);
    return this.sp;
  } // channel

  /**
   * ★ `$C6BF`: the track up to its next note.
   * @param {number} ix - The channel's variables.
   * @returns {boolean} True when the volume envelope goes on (`$C5BE`:
   * legato), false when the note started it anew (`$C682`).
   */
  track(ix) {
    for (var guard = 0; guard < 10000; guard++) {
      var hl = this.rw(ix);
      var a = this.rb(hl);
      hl = (hl+1) & 0xFFFF;
      this.ww(ix, hl);
      if (a & 0x80) {
        this.command(ix, a & 0x7F, hl);
        continue;
      }
      // a note (0 = a rest) and its length
      var period = 0;
      if (a !== 0) {
        a = (a+this.rb(ix+0x0F)) & 0xFF;
        this.wb(ix+0x12, a);
        this.wb(ix+0x0E, this.rb(ix+0x0E) & ~0x08);
        period = this.periodOf(a);
      }
      this.wb(ix+0x02, this.rb(hl));
      this.ww(ix, hl+1);
      this.ww(ix+0x07, period);
      this.wb(ix+0x0C, this.rb(ix+0x10));
      this.wb(ix+0x0D, this.rb(ix+0x11));
      var flags = this.rb(ix+0x0E) | 0x04;
      this.wb(ix+0x0E, flags);
      if (flags & 0x02) {
        return true;
      }
      if (flags & 0x01) {
        this.wb(ix+0x0E, flags | 0x02);
      }
      var bc = this.rw(ix+0x0A);
      this.wb(ix+0x09, this.rb(bc));
      this.wb(ix+0x06, this.rb(bc+1));
      this.ww(ix+0x04, bc+2);
      return false;
    }
    throw new Error('AyPlayer: a track without a note');
  } // track

  /**
   * ★ `$C6DF`: the period of a note out of the table `$C49C` — in the
   * code's eight bits (`DEC A` / `ADD A,A`).
   * @param {number} note
   * @returns {number}
   */
  periodOf(note) {
    return this.rw(0xC49C+((((note-1) & 0xFF)*2) & 0xFF));
  } // periodOf

  /**
   * ★ `$C73C`: a command of the track (`$80`-`$8E`, the table `$C752`).
   * @param {number} ix - The channel's variables.
   * @param {number} number - The command, 0-14.
   * @param {number} hl - The track behind the command's byte.
   */
  command(ix, number, hl) {
    switch (number) {
      case 0:                 // $C770: jump
        this.ww(ix, this.rw(hl));
        break;
      case 1:                 // $C77C: call
        this.ww(ix, this.rw(hl));
        this.push(hl+2);
        break;
      case 2:                 // $C78A: loop, so many times (C is whatever it was)
        this.push(this.rb(hl) << 8);
        this.push(hl+1);
        this.ww(ix, hl+1);
        break;
      case 3:                 // $C794: the loop's end
        var start = this.pop();
        var bc = this.pop();
        var count = ((bc >> 8)-1) & 0xFF;
        if (count !== 0) {
          this.push((count << 8) | (bc & 0xFF));
          this.push(start);
          this.ww(ix, start);
        }
        break;
      case 4:                 // $C7A6: the noise's period
        this.wb(0xC3F4, this.rb(hl));
        this.ww(ix, hl+1);
        break;
      case 5:                 // $C7B1: the mixer
        this.wb(ix+0x03, this.rb(hl));
        this.ww(ix, hl+1);
        break;
      case 6:                 // $C7DE: the ornament
        this.wb(ix+0x10, this.rb(hl));
        this.wb(ix+0x11, this.rb(hl+1));
        this.ww(ix, hl+2);
        break;
      case 7:                 // $C7BC: the volume envelope
        this.wb(ix+0x0A, this.rb(hl));
        this.wb(ix+0x0B, this.rb(hl+1));
        this.ww(ix, hl+2);
        break;
      case 8:                 // $C7CC: the transposition
        this.wb(ix+0x0F, this.rb(hl));
        this.ww(ix, hl+1);
        break;
      case 9:                 // $C7D7: return
        this.ww(ix, this.pop());
        break;
      case 10:                // $C7EE: legato on
        this.wb(ix+0x0E, (this.rb(ix+0x0E) | 0x01) & ~0x02);
        break;
      case 11:                // $C7FC: legato off
        this.wb(ix+0x0E, this.rb(ix+0x0E) & ~0x03);
        break;
      case 12:                // $C80A: a call of machine code
        var code = this.rw(hl);
        this.ww(ix, hl+2);
        this.code(code);
        break;
      case 13:                // $C817: the noise's period, relative
        this.wb(0xC3F4, (this.rb(0xC3F4)+this.rb(hl)) & 0x1F);
        this.ww(ix, hl+1);
        break;
      case 14:                // $C827: the transposition, relative
        this.wb(ix+0x0F, this.rb(hl)+this.rb(ix+0x0F));
        this.ww(ix, hl+1);
        break;
      default:
        throw new Error('AyPlayer: an unknown command $'+(0x80 | number).toString(16));
    }
  } // command

  /**
   * ★ `$C80A`: the machine code a track calls. The original's tracks call
   * one routine only, `$C8BE` (`XOR A` / `LD ($FFFD),A`): the effect is over.
   * @param {number} address
   */
  code(address) {
    if (address !== 0xC8BE) {
      throw new Error('AyPlayer: a track calls unknown code $'+address.toString(16));
    }
    this.busy = 0;
  } // code

  /**
   * ★ `$C5BE`: the volume envelope — pairs (volume, steps), a single byte of
   * `$1E` and more is the volume + `$32` for one step, `$80` jumps.
   * @param {number} ix - The channel's variables.
   */
  envelope(ix) {
    var steps = (this.rb(ix+0x06)-1) & 0xFF;
    this.wb(ix+0x06, steps);
    if (steps !== 0) {
      return;
    }
    var hl = this.rw(ix+0x04);
    var a = this.rb(hl);
    for (var guard = 0; a === 0x80; guard++) {
      if (guard > 10000) {
        throw new Error('AyPlayer: an envelope without an end');
      }
      hl = this.rw(hl+1);
      this.ww(ix+0x04, hl);
      a = this.rb(hl);
    }
    hl++;
    if (a >= 0x1E) {
      this.wb(ix+0x09, a-0x32);
      this.wb(ix+0x06, 1);
    } else {
      this.wb(ix+0x09, a);
      this.wb(ix+0x06, this.rb(hl));
      hl++;
    }
    this.ww(ix+0x04, hl);
  } // envelope

  /**
   * ★ `$C5F9`: the ornament — a byte a step, added to the period (signed) or,
   * after `$82`, to the note; `$83` back to the period, `$84` switches
   * between tone and noise, `$80` jumps. Not in a rest and not in the step
   * that started the note.
   * @param {number} ix - The channel's variables.
   */
  ornament(ix) {
    if (this.rw(ix+0x07) === 0 || (this.rb(ix+0x0E) & 0x04)) {
      return;
    }
    var hl = this.rw(ix+0x0C);
    var a;
    for (var guard = 0; ; guard++) {
      if (guard > 10000) {
        throw new Error('AyPlayer: an ornament without an end');
      }
      a = this.rb(hl);
      hl = (hl+1) & 0xFFFF;
      this.ww(ix+0x0C, hl);
      if (a === 0x80) {
        hl = this.rw(hl);
      } else if (a === 0x82) {
        this.wb(ix+0x0E, this.rb(ix+0x0E) | 0x08);
      } else if (a === 0x83) {
        this.wb(ix+0x0E, this.rb(ix+0x0E) & ~0x08);
      } else if (a === 0x84) {
        this.wb(ix+0x03, this.rb(ix+0x03) ^ 0x09);
      } else {
        break;
      }
    }
    if (this.rb(ix+0x0E) & 0x08) {
      a = (a+this.rb(ix+0x12)) & 0xFF;
      this.wb(ix+0x12, a);
      this.ww(ix+0x07, this.periodOf(a));
    } else {
      this.ww(ix+0x07, this.rw(ix+0x07)+(a & 0x80 ? a-0x100 : a));
    }
  } // ornament

  /**
   * ★ `$C682`: the channel into the shadow of the registers — the noise's
   * period, the volume (none in a rest) and the period.
   * @param {number} ix - The channel's variables.
   */
  output(ix) {
    this.shadow(6, this.rb(0xC3F4));
    this.wb(ix+0x0E, this.rb(ix+0x0E) & ~0x04);
    var number = this.rb(0xC3F5);
    this.shadow(number+7, this.rw(ix+0x07) !== 0 ? this.rb(ix+0x09) : 0);
    this.shadow((number-1)*2, this.rb(ix+0x07));
    this.shadow((number-1)*2+1, this.rb(ix+0x08));
  } // output

  // ----------------------------------------------------------------- the game

  /**
   * ★ `$EE1E`: the sound at the end of a pass of the game. The effect asked
   * for starts unless the one playing holds the latch (bit 7), the player
   * makes a step, and the latch opens when the effect's track has said it
   * is over.
   * @param {number} effect - `($EF67)`: the effect, `$63` = none.
   */
  pass(effect) {
    if (!(this.latch & 0x80) && effect !== AyPlayer.NO_EFFECT) {
      this.latch = effect & 0xFF;
      this.start(effect & 0x0F);
      this.busy = 0x63;
    }
    this.step();
    if (this.busy === 0) {
      this.latch = 0;
    }
  } // pass

} // AyPlayer

export default AyPlayer;
