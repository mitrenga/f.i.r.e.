#!/usr/bin/env python3
"""Ikony aplikace z loga originálu: `images/app-icon*.png`, `.svg`, `favicon.ico`.

    ./tools/dumpscreen.py && ./tools/mkicons.py

? **Prozatímní ikona** (M1): písmeno `F` z loga `FIRE` (`data/screen.json`,
bitmapa `$77EC`), levých 72 × 64 px horní třetiny, bíle na černé jako
v menu originálu, vystředěné ve čtverci 80 × 80. Konečnou ikonu, `poster.png`
a `cover.png` určí operátor.
"""
import base64, json, os, struct, sys, zlib

HERE = os.path.dirname(os.path.abspath(__file__))
ROOT = os.path.dirname(HERE)
SIDE, WIDTH, HEIGHT = 80, 72, 64
SIZES = (192, 256, 512, 1024, 1980)


def png(pixels, side):
    """PNG ve stupních šedi z řádků bajtů 0/255."""
    raw = b''.join(b'\x00' + bytes(row) for row in pixels)

    def chunk(kind, data):
        body = kind + data
        return struct.pack('>I', len(data)) + body + struct.pack('>I', zlib.crc32(body) & 0xFFFFFFFF)
    return (b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', struct.pack('>IIBBBBB', side, side, 8, 0, 0, 0, 0))
            + chunk(b'IDAT', zlib.compress(raw, 9)) + chunk(b'IEND', b''))


def main():
    data = json.load(open(os.path.join(ROOT, 'data', 'screen.json')))
    logo = base64.b64decode(data['logo'])
    # horní třetina videopaměti: offset = linka << 8 | řádek << 5 | sloupec
    grid = [[0] * SIDE for _ in range(SIDE)]
    ox, oy = (SIDE - WIDTH) // 2, (SIDE - HEIGHT) // 2
    for y in range(HEIGHT):
        for x in range(WIDTH):
            byte = logo[((y & 7) << 8) | ((y >> 3) << 5) | (x >> 3)]
            if byte & (0x80 >> (x & 7)):
                grid[oy + y][ox + x] = 255
    out = os.path.join(ROOT, 'images')
    os.makedirs(out, exist_ok=True)
    images = {}
    for size in SIZES:
        pixels = [[grid[y * SIDE // size][x * SIDE // size] for x in range(size)] for y in range(size)]
        images[size] = png(pixels, size)
        open(os.path.join(out, 'app-icon-%dx%d.png' % (size, size)), 'wb').write(images[size])
    rects = []
    for y in range(SIDE):
        x = 0
        while x < SIDE:
            if grid[y][x]:
                x0 = x
                while x < SIDE and grid[y][x]:
                    x += 1
                rects.append('<rect x="%d" y="%d" width="%d" height="1"/>' % (x0, y, x - x0))
            else:
                x += 1
    svg = ('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 %d %d" shape-rendering="crispEdges">'
           '<rect width="%d" height="%d" fill="#000"/><g fill="#fff">%s</g></svg>\n'
           % (SIDE, SIDE, SIDE, SIDE, ''.join(rects)))
    open(os.path.join(out, 'app-icon.svg'), 'w').write(svg)
    # ICO s jedním obrázkem PNG 256 × 256
    body = images[256]
    ico = struct.pack('<HHH', 0, 1, 1) + struct.pack('<BBBBHHII', 0, 0, 0, 0, 1, 32, len(body), 22) + body
    for path in (os.path.join(out, 'favicon.ico'), os.path.join(ROOT, 'favicon.ico')):
        open(path, 'wb').write(ico)
    print('images/: app-icon %s, app-icon.svg, favicon.ico' % ', '.join('%d' % s for s in SIZES))


if __name__ == '__main__':
    main()
