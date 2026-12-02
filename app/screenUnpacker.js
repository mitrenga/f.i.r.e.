// begin code

/**
 * The original's screen unpacker, converted from its code at `$68B6`
 * (sources/docs/disasm_notes.md).
 *
 * ★ **One routine, two places.** The game calls it once on entry (`$68B0`)
 * to put the panel into the lower third of the screen, and the very same
 * bytes sit at the head of the `SCREEN` block of the tape (`$6EBE`), where
 * the ARNOLD loader calls them to unpack the loading picture
 * (sources/docs/tape_layout.md). So the panel of the menu and LOAD TAPE are
 * drawn by one conversion here, and tools/matchscreen.mjs and
 * tools/matchtape.mjs each check it against the original's video memory.
 *
 * The routine is position independent: it finds itself through the ROM
 * (`CALL $007C`, a bare `RET`, and the return address off the stack) and
 * takes `IY` = that address − 7, the **header** of four bytes right behind
 * the `JR` it starts with:
 *
 *     +0  which picture (1 = the first)
 *     +1  the first third of the screen, `$FF` = take it from the picture
 *     +2  how many thirds, `$FF` = take it from the picture
 *     +3  flags; always overwritten from the picture
 *
 * The pictures follow at `IY + $12A`, one after another, each with a word
 * of its length in front (the next one is at the address of the high byte
 * of that word plus the word). A picture: first third, thirds, flags, and
 * the packed stream. Flag bit 0 says the order the bitmap is stored in:
 *
 * - set — **by rows**: third, character row, pixel line, 32 bytes of it
 *   (the panel)
 * - clear — **by columns**: column, third, character row, pixel line, one
 *   byte (the loading picture — which is why it is uncovered from the left,
 *   column by column)
 *
 * The attributes of those thirds follow, 256 bytes a third, in memory order.
 *
 * The stream is run-length packed around the zero byte: any other byte is
 * itself, `00 n v` is `v` written `n` times (`n` = 0 means 256).
 */
export class ScreenUnpacker {

  /**
   * Unpacks a picture into the list of video memory writes the original
   * makes, in its order — applying them all gives the picture, applying
   * them a part at a time gives what is seen while it is being unpacked.
   * @param {Uint8Array|number[]} header - The four bytes at `IY`.
   * @param {Uint8Array} images - The pictures, from `IY + $12A` on.
   * @returns {Object} {offsets: Uint16Array (from $4000), values: Uint8Array,
   *          third, thirds, flags}.
   */
  static unpack(header, images) {
    var picture = header[0], third = header[1], thirds = header[2];
    // $68CB: skip the pictures in front of the one asked for
    var hl = 0;
    var a = picture;
    for (;;) {
      a = (a-1) & 0xFF;
      if (a === 0) {
        break;
      }
      hl = hl+1+(images[hl] | (images[hl+1] << 8));
    }
    // $68D7: past the length; the two values the header leaves to the picture
    hl += 2;
    if (third === 0xFF) {
      third = images[hl];
    }
    hl++;
    if (thirds === 0xFF) {
      thirds = images[hl];
    }
    hl++;
    var flags = images[hl];
    // $68F6-$691D: whatever does not fit the screen is brought back into it
    if (third >= 3) {
      third = 0;
    }
    if (thirds >= 4) {
      thirds = 1;
    }
    if (thirds+third >= 4) {
      thirds = 1;
    }
    if (thirds === 0) {
      thirds = 1;
    }
    hl++;

    // $6994: the next byte of the stream
    var left = 0, value = 0;
    var next = () => {
      if (left) {
        left--;
        if (left) {
          return value;
        }
      }
      var byte = images[hl++];
      if (byte) {
        return byte;
      }
      left = images[hl++] || 256;
      value = images[hl++];
      return value;
    };

    var count = thirds*(2048+256);
    var offsets = new Uint16Array(count);
    var values = new Uint8Array(count);
    var n = 0;
    var byRows = !!(flags & 1);
    // $6922: DE = the first byte of the first third; C keeps its high byte
    var d = 0x40+third*8, c = d, e = 0;
    for (var column = byRows ? 1 : 32; column > 0; column--) {
      for (var t = thirds; t > 0; t--) {
        for (var row = 8; row > 0; row--) {
          for (var line = 8; line > 0; line--) {
            var de = (d << 8) | e;
            for (var k = byRows ? 32 : 1; k > 0; k--) {
              offsets[n] = de-0x4000;
              values[n++] = next();
              de++;
            }
            d++;
          }
          d -= 8;
          e = (e+0x20) & 0xFF;
        }
        d += 8;
      }
      d = c;
      e = (e+1) & 0xFF;
    }
    // $6971: the attributes of those thirds
    var attributes = ((0x58+third) << 8)-0x4000;
    for (var i = 0; i < thirds*256; i++) {
      offsets[n] = attributes+i;
      values[n++] = next();
    }
    return {offsets: offsets, values: values, third: third, thirds: thirds, flags: flags};
  } // unpack

  /**
   * Applies a part of the writes to a screen.
   * @param {Uint8Array} screen - 6912 bytes of video memory.
   * @param {Object} writes - What {@link unpack} returned.
   * @param {number} [from] - The first write, 0 by default.
   * @param {number} [to] - One past the last, all of them by default.
   * @returns {number} `to`, clamped to the number of writes.
   */
  static apply(screen, writes, from, to) {
    var end = Math.min(to === undefined ? writes.offsets.length : to, writes.offsets.length);
    for (var i = from || 0; i < end; i++) {
      screen[writes.offsets[i]] = writes.values[i];
    }
    return end;
  } // apply

  /**
   * Decodes a base64 block of a data file.
   * @param {string} data - base64.
   * @returns {Uint8Array} The bytes.
   */
  static base64(data) {
    var binary = atob(data);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return bytes;
  } // base64

} // ScreenUnpacker
