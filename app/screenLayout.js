// begin code

/**
 * Geometry and timing of the F.I.R.E. screen, read out of the original's own
 * code (sources/docs/screen_layout.md, hw_notes.md).
 *
 * The screen is the plain ZX Spectrum one: 256x192 pixels, attributes in 8x8
 * cells. The game draws straight into video memory — the play area, the strip
 * and the panel are one picture, so ScreenComposer builds all 6912 bytes and
 * there is no separate panel surface.
 */
export const ScreenLayout = {

  WIDTH: 256,
  HEIGHT: 192,

  CELL: 8,
  COLS: 32,
  ROWS: 24,

  // ★ rows 0-15: the play area, wiped and drawn again every pass ($FA1C)
  PLAY_ROWS: 16,
  // ★ row 16: the scrolling message in the menu, the strip in the game
  STRIP_ROW: 16,
  // ★ rows 17-23: the panel, unpacked once on entry ($68B0)
  PANEL_ROW: 17,

  // ★ the remake is the 128K variant only (ZADANI chap. 10/1): 70 908
  // T states a frame at 3.5469 MHz, 50.02 Hz
  FRAME_TSTATES: 70908,
  CLOCK: 3546900,
  FRAME_MS: 70908*1000/3546900,

  // ★ a pass of the main loop ($ED05) is exactly two frames: it waits for
  // the picture on the floating bus and its sound for the interrupt
  // (tools/tracecadence.py: 596 passes of 600 at 2.00 frames) — 25 passes a
  // second, steady. The worker ticks in whole milliseconds, 40 against the
  // original's 39.98.
  PASS_FRAMES: 2,
  PASS_MS: 40

}; // ScreenLayout
