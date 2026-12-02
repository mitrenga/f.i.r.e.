#!/usr/bin/env python3
"""Snímky obrazovky **během** nahrávání kazety – co ROM a zavaděč opravdu ukážou.

    ./tools/traceloading.py [--out build/loading] [--fast] [--analyze]

Pustí totéž simulované nahrání jako `tools/mksnapshot.sh` (SkoolKit
`tap2sna.py`, ROM 48K, BASIC, ochrana ARNOLD i její zavaděč pulz po pulzu)
a v každém snímku ULA se podívá na videopaměť. Kdykoli se obraz změní, uloží
ho (`.scr` + `.png`) a nakonec vypíše **události**: změny borderu, textu
a atributů levého horního rohu a stav **odpočtu zavaděče**.

Text se čte dvěma fonty: ROM (`$3D00`, obě polarity) a ROM ztučněný tak, jak
ho tiskne zavaděč (`$FEFA`: `RRCA`, `OR (HL)`) – nápis `FUXOFT PRESENTS...`.
Odpočet (čtyři číslice vlevo nahoře, `$FD3B`) se čte fontem zavaděče
z `$FC32`; číslice se **odvalují po pixelových řádcích** jako počítadlo
kilometrů, takže hodnota má osminy (`0153+3/8`).

Na tohle se ptá `MILNIKY.md` M1: co LOAD TAPE v remaku ukazuje, se neopisuje
od sourozenců, ale **ověří se snímky z nahrávání**. `--analyze` jen znovu
vyhodnotí snímky uložené minulým během (nahrávání trvá minuty).

Bez `--fast` se nahrává rychlostí pásky (fast-load=0), aby se obraz
zachytil i uprostřed bloků.
"""
import argparse, hashlib, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as B                                                # noqa: E402
RETRO = B.RETRO
sys.path.insert(0, B.SKOOLKIT)
sys.path.insert(0, RETRO)

from scr2png import scr_to_rgb, write_png                        # noqa: E402
from skoolkit import tap2sna, ROM48, read_bin_file               # noqa: E402

ROM = read_bin_file(ROM48, 16384)
FONT = {bytes(ROM[0x3D00 + 8 * i:0x3D08 + 8 * i]): chr(32 + i) for i in range(96)}
FONT[bytes(ROM[0x3D60:0x3D68])] = '©'                       # $7F = ©
# ★ zavaděč tiskne ROM font ztučněný: `LD A,(HL)`, `RRCA`, `OR (HL)` ($FEFA)
BOLD = {bytes(b | (b >> 1) | ((b & 1) << 7) for b in k): v for k, v in FONT.items() if v != ' '}


def loader_font():
    """★ Číslice odpočtu `$FC32`–`$FC89` (11 × 8 B: 0–9 a znovu 0) z paměti
    zavaděče: obraz na `LD_BYTES` složený bez pulzů."""
    mem, _, _ = B.memory_image(stop=B.LD_BYTES)
    return bytes(mem[0xFC32:0xFC8A])


def counter(scr, font):
    """Odpočet vlevo nahoře jako čtyři hodnoty v osminách (číslice * 8 +
    posun), nebo None, když tam číslice nejsou."""
    out = []
    for col in range(4):
        cell = bytes(scr[(line << 8) | col] for line in range(8))
        k = font.find(cell)
        if k < 0:
            return None
        out.append(k % 80)
    return tuple(out)


def counter_text(c):
    if c is None:
        return '-'
    return ''.join(str(v >> 3) for v in c) + ''.join(
        '+%d/8' % (v & 7) if v & 7 else '' for v in c[-1:])


def offset(row, line, col):
    return ((row >> 3) << 11) | (line << 8) | ((row & 7) << 5) | col


def cell(scr, row, col):
    return bytes(scr[offset(row, line, col)] for line in range(8))


def read_text(scr):
    """[(řádek, sloupec, text, atribut)] – souvislé úseky znaků ROM fontu."""
    out = []
    for row in range(24):
        line, start, attrs = '', None, set()
        for col in range(33):
            ch = None
            if col < 32:
                c = cell(scr, row, col)
                ch = FONT.get(c) or FONT.get(bytes(255 - b for b in c)) or BOLD.get(c)
                if ch == ' ' and not line:
                    ch = None
            if ch is not None:
                if start is None:
                    start = col
                line += ch
                attrs.add(scr[6144 + row * 32 + col])
            elif line:
                text = line.rstrip()
                if text:
                    out.append((row, start, text, sorted(attrs)))
                line, start, attrs = '', None, set()
    return out


class Recorder:
    def __init__(self, out_dir):
        self.out_dir = out_dir
        self.last = None
        self.shots = []

    @staticmethod
    def colour(border):
        """Barva borderu na konci snímku. SkoolKit předává buď číslo, nebo
        seznam změn `(T-stav, hodnota portu $FE)` během snímku."""
        if isinstance(border, list):
            return border[-1][1] & 7 if border else None
        return border

    def draw(self, scr, frame, border=None, *rest):
        digest = hashlib.sha1(bytes(scr)).digest()
        if digest != self.last:
            self.last = digest
            scr = bytes(scr)
            path = os.path.join(self.out_dir, 'load%05d' % frame)
            open(path + '.scr', 'wb').write(scr)
            write_png(path + '.png', scr_to_rgb(scr), 256, 2)
            self.shots.append((frame, self.colour(border), scr))
        return True


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--out', default=os.path.join(B.ROOT, 'build', 'loading'))
    ap.add_argument('--fast', action='store_true',
                    help='fast-load=1: bloky se nahrají naráz, snímky jen mezi nimi')
    ap.add_argument('--analyze', action='store_true',
                    help='nenahrávat, jen vyhodnotit uložené snímky')
    args = ap.parse_args()
    os.makedirs(args.out, exist_ok=True)

    if args.analyze:
        shots = []
        borders = {}
        bpath = os.path.join(args.out, 'borders.txt')
        if os.path.exists(bpath):
            borders = dict((int(a), int(b)) for a, b in
                           (line.split() for line in open(bpath)))
        for name in sorted(os.listdir(args.out)):
            if name.startswith('load') and name.endswith('.scr'):
                frame = int(name[4:9])
                shots.append((frame, borders.get(frame),
                              open(os.path.join(args.out, name), 'rb').read()))
    else:
        for name in os.listdir(args.out):
            if name.startswith('load'):
                os.remove(os.path.join(args.out, name))
        recorder = Recorder(args.out)

        class Screen:
            def draw(self, scr, frame, border=None, *rest):
                return recorder.draw(scr, frame, border)

        tap2sna.get_screen = lambda *a, **k: Screen()
        snap = os.path.join(args.out, 'fire_loaded.z80')
        argv = ['--screen', '--start', '0x%04X' % B.STUB_KEY, '-c', 'finish-tape=1',
                '-c', 'fast-load=%d' % (1 if args.fast else 0), B.TAPE, snap]
        tap2sna.main(argv)
        shots = recorder.shots
        with open(os.path.join(args.out, 'borders.txt'), 'w') as f:
            for frame, border, scr in shots:
                f.write('%d %s\n' % (frame, -1 if border is None else border))

    font = loader_font()
    # události: změna borderu, atributu rohu a textu. Změny textu snímek po
    # snímku (odkrývání obrázku přes nápis) se sbalí do první a poslední.
    events, last_border = [], None
    for frame, border, scr in shots:
        if border is None or border < 0:
            border = last_border
        last_border = border
        text = read_text(scr)
        events.append((frame, border, bytes(scr[6144:6148]),
                       tuple((r, col, t, tuple(a)) for r, col, t, a in text),
                       counter(scr, font)))
    print()

    def show(e, note=''):
        frame, border, corner, text, c = e
        print('snímek %5d  (%.2f s)  border %s  roh atributů %s  odpočet %s%s'
              % (frame, frame / 50.08, border, corner.hex(), counter_text(c), note))
        for row, col, t, attrs in text:
            visible = all((a & 7) != ((a >> 3) & 7) for a in attrs)
            print('    řádek %2d sloupec %2d  %-32s atribut %s%s'
                  % (row, col, repr(t), ' '.join('$%02X' % a for a in attrs),
                     '' if visible else '  ← inkoust = papír, NEVIDITELNÉ'))

    previous, burst, counting = None, None, None
    for e in events:
        key = e[1:4]
        if key != previous:
            if counting:
                print('    … odpočet do snímku %d: %s' % (counting[0], counter_text(counting[4])))
                counting = None
            quick = previous is not None and e[0] - last_frame <= 8 and e[1:3] == previous[0:2]
            if quick:
                burst = e
            else:
                if burst:
                    show(burst, '  ← konec série změn snímek po snímku')
                    burst = None
                show(e)
            previous = key
        elif e[4] is not None:
            counting = e
        last_frame = e[0]
    if burst:
        show(burst, '  ← konec série změn snímek po snímku')
    if counting:
        print('    … odpočet do snímku %d: %s' % (counting[0], counter_text(counting[4])))
    print('%d snímků s jiným obrazem v %s' % (len(shots), args.out))


if __name__ == '__main__':
    main()
