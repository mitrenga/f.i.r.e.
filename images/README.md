# images/

`poster.png` is the game's poster (1448 × 1086, supplied by the operator
2026-12-02), `cover.png` is its 800 × 600 reduction (palette PNG8) for
`/about` (`../aboutPage.php`) — the same shape as the siblings':

    convert poster.png -resize 800x600 -colors 256 -strip PNG8:cover.png

`poster.png` is also the Open Graph image of `index.php`.

`app-icon.svg` (supplied by the operator, 2026-12-04) is the letter `F` of
the game's `FIRE` logo as vector paths along its pixel grid, centred on a
dark grey 1024 × 1024 canvas. The PNG set and the favicon are made from it by the library's tools,
run in this directory:

- `../app/svision/tools/make-app-icons` — `app-icon.svg` → PNG set
  (192, 256, 512, 1024, 1980), needs `rsvg-convert`
- `../app/svision/tools/make-favicon` — `favicon.ico`, copied to the
  project root (`../favicon.ico`) as well
