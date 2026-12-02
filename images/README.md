# images/

`poster.png` is the game's poster (1448 × 1086, supplied by the operator
2026-12-02), `cover.png` is its 800 × 600 reduction (palette PNG8) for
`/about` (`../aboutPage.php`) — the same shape as the siblings':

    convert poster.png -resize 800x600 -colors 256 -strip PNG8:cover.png

`poster.png` is also the Open Graph image of `index.php`.

`app-icon.svg` and the PNG set are provisional, made from the game's logo by
`../tools/mkicons.py`.
