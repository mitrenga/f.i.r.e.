#!/usr/bin/env python3
"""Nepřátelé originálu jeden po druhém a místa mimo dosah běžné hry:
reference pro `tools/matchentities.mjs` (M5).

    ./tools/mksnapshot.sh && ./tools/dumplevels.py && ./tools/traceentities.py [--run JMENO] [--jobs N] [--list]
        # build/ref/entities_*.{bin,json}, build/ref/entities_code.json

Snímky, paměť i kreslicí operace jsou tytéž jako v `tools/tracerules.py`
(M4) – originál běží **celý a bez záplat kódu**. Navíc se u každého běhu
ukládá, **které instrukce kódu nepřátel** `$EE64`–`$F318` (skript úrovní,
nepřátelé, jejich střely, zásahy, boss) hra provedla; `matchentities` z toho
vypíše pokrytí bloků.

Celé partie M4 projdou všech 72 druhů, ale jen tak, jak je posílá skript
úrovní a jak je hráč stihne. Tady se každý druh pouští **sám**, a to
záplatou startu – vždycky jen na datech, nikdy na kódu:

- **vlastní skript úrovní** (`poke`): na místo skriptu originálu `$E00F` se
  před startem hry zapíše krátký skript – čekání, nepřítel(é), čekání ve
  smyčce. Čte ho týž kód `$EF78`; `matchentities` dá tytéž bajty workeru
  v datech pravidel.
- **výbava** (`equip`): MULTI, LASER, SPEED a štít zapsané na začátku
  prvního života (za `$ECD8`, před prvním průchodem) – totéž, co by udělal
  SELECT, jen bez bonusů.
- `start` a `cheat` jako v `tools/tracerules.py`.

Běhy (`--list`):

- `kind01`–`kind72` – druh sám na lince lodi, loď stojí a střílí (MULTI 3):
  zničitelný padne a dá své body, nezničitelný doletí k lodi a zabije ji
  (smrt vrací skript na začátek, takže přiletí třikrát), nebo odletí
- `laser…` – zničitelné druhy ještě jednou s LASER 3 a jednou střelou, z místa,
  kde je paprsek zasáhne dřív než střela
- `far…` – druh sám mimo dosah lodi: jeho dráha, dokud neodletí
- `tenth` – skript chce deset nepřátel naráz: originál skočí do menu (`$EFC0`)
- `crowd` – devět nepřátel, kteří střílí: osmá střela se nevystřelí (`$F09A`)
- `point` – mířená střela od nepřítele, který stojí přesně na lodi (`$F0EA`)
- `shield` – nepřítel a střely do lodi pod štítem
- `boss4` – **čtvrtý boss a druhé kolo na 128K**: start od úrovně 4
  s cheatem, loď na lince bosse; po něm jde skript na `$E00F`
"""
import argparse, json, os, re, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L                                                # noqa: E402
import tracephysics as P                                           # noqa: E402
import tracerules as R                                             # noqa: E402

OUT = os.path.join(L.BUILD, 'ref')
RANGES = R.RANGES
# kód nepřátel: `$EE64` střely nepřátel … `$F318` konec průchodu seznamem
CODE = (0xEE64, 0xF318)
SCRIPT = 0xE00F         # skript úrovní originálu (`data/levels.json`: script)

MULTI, LASER, SPEED, SHIELD = 0xF540, 0xF53E, 0xF7B6, 0xF388


def data():
    path = os.path.join(L.ROOT, 'data', 'levels.json')
    if not os.path.exists(path):
        raise SystemExit('chybi %s (tools/dumplevels.py)' % path)
    return json.load(open(path))


def kinds():
    """Druh → body (None = nezničitelný) z tabulky druhů."""
    import base64
    d = data()
    b = base64.b64decode(d['bytes'])
    out = {}
    for k in range(1, d['typeCount'] + 1):
        o = d['types'] - d['base'] + 2 * (k - 1)
        p = (b[o] | (b[o + 1] << 8)) - d['base']
        points = b[p + 3] | (b[p + 4] << 8)
        out[k] = None if points == 0xFFFF else points
    return out


def script(enemies, before=20, after=255):
    """Skript úrovní: čekej, pošli nepřátele, čekej dokola."""
    out = [0x00, before]
    for kind, line, column in enemies:
        out += [kind, line & 0xFF, column & 0xFF]
    loop = SCRIPT + len(out)
    out += [0x00, after, 0xFD, loop & 0xFF, loop >> 8]
    return [[SCRIPT, out]]


def fire(end, period=4, hold=2):
    return P.taps('Y', 300, end, period, hold)


# kde druh začíná, aby ho stojící loď (linka 30, sloupec 8) sestřelila:
# většina přilétá zprava po lince lodi; výjimky našel
# `tools/searchentities.mjs` ve workeru (střelou / laserem)
DEFAULT_PLACE = (30, 120)
PLACE = {9: (30, 70), 14: (32, 90), 15: (30, 40), 16: (30, 110), 17: (30, 110), 18: (30, 110),
         43: (30, 75), 44: (30, 70), 60: (34, 20), 69: (54, 20), 71: (44, 110)}
LASER_PLACE = {5: (54, 45), 9: (30, 90), 14: (34, 120), 15: (28, 65), 16: (30, 70), 17: (30, 70),
               18: (30, 70), 31: (38, 110), 32: (38, 110), 33: (38, 110), 34: (38, 110), 40: (38, 120),
               42: (22, 120), 43: (30, 90), 44: (30, 90), 60: (54, 45), 69: (54, 20), 71: (46, 20),
               **{k: (26, 95) for k in range(45, 54)}}
# sám a daleko od lodi; výjimky = odkud druh přečte víc ze své dráhy
FAR = (54, 110)
FAR_PLACE = {35: (6, 30), 45: (6, 120), 65: (6, 120)}


def runs():
    """Jméno → (skript kláves, snímků, záplata)."""
    points = kinds()
    out = {}
    for k in sorted(points):
        out['kind%02d' % k] = (P.keys(fire(1000)), 1000,
                               {'poke': script([(k,) + PLACE.get(k, DEFAULT_PLACE)]), 'equip': {MULTI: 3}})
        # sám a daleko od lodi: celá dráha, dokud neodletí (nebo do konce běhu)
        out['far%02d' % k] = (P.keys(''), 1500,
                              {'poke': script([(k,) + FAR_PLACE.get(k, FAR)]), 'cheat': True})
        if points[k] is not None or k in (16, 17, 18):
            out['laser%02d' % k] = (P.keys(fire(1000)), 1000,
                                    {'poke': script([(k,) + LASER_PLACE.get(k, DEFAULT_PLACE)]),
                                     'equip': {LASER: 3}})
    # ★ `$EFC0`: desátý nepřítel – skok do menu bez konce hry
    # (devět naráz, desátý o pět průchodů později)
    nine = script([(2, 3 + 6 * i, 120) for i in range(9)], 20, 5)[0][1][:-5]
    out['tenth'] = (P.keys(''), 600,
                    {'poke': [[SCRIPT, nine + [0x00, 5, 2, 57, 120, 0x00, 255]]]})
    # ★ `$F0EA`: mířená střela (druh 2) od nepřítele, který stojí přesně na
    # lodi – rozdíl poloh nula se bere jako −1 linka (druh 4 střílí po 20
    # průchodech letu doleva, loď je na lince 30 ve sloupci 8)
    out['point'] = (P.keys(''), 600, {'poke': script([(4, 30, 28)]), 'cheat': True})
    # ★ `$F09A`: devět střílejících nepřátel, střel smí být sedm
    out['crowd'] = (P.keys(''), 1500,
                    {'poke': script([(4, 2 + 6 * i, 120) for i in range(5)]
                                    + [(24, 4 + 12 * i, 110) for i in range(4)]), 'cheat': True})
    # nepřítel a jeho střely do lodi pod štítem (zásah neplatí)
    out['shield'] = (P.keys(''), 1500,
                     {'poke': script([(2, 30, 60), (4, 30, 120), (10, 30, 100)], 20, 100),
                      'equip': {SHIELD: 0xFE}})
    # ★ čtvrtý boss a druhé kolo na 128K: loď na linku 12 (zničitelné části
    # bosse jsou na linkách 9 a 17, sloupec 68) a střílí
    out['boss4'] = (P.keys('300:336:T,' + fire(14000)), 14000,
                    {'start': 4, 'cheat': True, 'equip': {MULTI: 3}})
    return out


class Recorder(P.Recorder):
    """Recorder M4 a k němu: výbava na začátku prvního života a adresy
    provedených instrukcí kódu nepřátel."""

    def __init__(self, patch):
        starts = data()['levels']

        def setup(m):
            if 'start' in patch:
                a = starts[patch['start'] - 1]
                m[0xD9A2] = a & 0xFF
                m[0xD9A3] = a >> 8
            if patch.get('cheat'):
                m[0xFFFB] = 0x63
            for address, values in patch.get('poke', []):
                for i, v in enumerate(values):
                    m[address + i] = v

        super().__init__({}, RANGES, False, setup)
        self.equip = dict(patch.get('equip', {}))
        self.pcs = set()

    def at(self, pc):
        if self.in_game and CODE[0] <= pc <= CODE[1]:
            self.pcs.add(pc)
        super().at(pc)

    def h_loop(self):
        if self.life and self.equip:
            for address, value in self.equip.items():
                self.mem[address] = value
            self.equip = {}
        super().h_loop()


def code_listing():
    """Instrukce `$EE64`–`$F318` z disassembly: adresa → text."""
    path = os.path.join(L.ROOT, 'sources', 'asm', 'fire.skool')
    out = []
    for line in open(path, encoding='utf-8'):
        m = re.match(r'^[ c*]\$([0-9A-F]{4}) (.*?)\s*(;.*)?$', line.rstrip('\n'))
        if not m:
            continue
        a = int(m.group(1), 16)
        text = m.group(2).strip()
        if CODE[0] <= a <= CODE[1] and not text.startswith('DEF'):
            out.append([a, text])
    return out


def one(name):
    keys_, frames, patch = runs()[name]
    rec = Recorder(patch)
    sim = P.run(rec, keys_, frames)
    rom = bytes(sim.memory[x] for x in range(0x3000))
    rom_path = os.path.join(OUT, 'entities_rom128.bin')
    if not os.path.exists(rom_path) or open(rom_path, 'rb').read() != rom:
        open(rom_path, 'wb').write(rom)
    open(os.path.join(OUT, 'entities_%s.bin' % name), 'wb').write(rec.data)
    count = {}
    for f in rec.frames:
        count[f[0]] = count.get(f[0], 0) + 1
    out_patch = {k: v for k, v in patch.items() if k != 'equip'}
    out_patch['equip'] = [[a, v] for a, v in sorted(patch.get('equip', {}).items())]
    meta = {'run': name, 'machine': '128', 'patch': out_patch,
            'start': data()['levels'][patch['start'] - 1] if 'start' in patch else None,
            'seed': rec.seed, 'pointer': rec.pointer, 'ranges': RANGES,
            'size': sum(b - a + 1 for a, b in RANGES),
            'count': len(rec.frames), 'end': rec.end, 'frames': rec.frames,
            'ops': [[f['kind'], f['ops']] for f in rec.ops.frames],
            'pcs': sorted(rec.pcs)}
    json.dump(meta, open(os.path.join(OUT, 'entities_%s.json' % name), 'w'), separators=(',', ':'))
    return 'build/ref/entities_%s: %d snimku (%s), konec: %s, instrukci %d' % (
        name, len(rec.frames), ', '.join('%s %d' % kv for kv in sorted(count.items())),
        rec.end or 'pocet snimku', len(rec.pcs))


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--run', action='append', help='jen tenhle beh (jde opakovat)')
    ap.add_argument('--jobs', type=int, default=1, help='behu naraz')
    ap.add_argument('--list', action='store_true')
    args = ap.parse_args()
    names = list(runs())
    if args.list:
        print(' '.join(names))
        return
    os.makedirs(OUT, exist_ok=True)
    json.dump({'range': CODE, 'code': code_listing(), 'runs': names},
              open(os.path.join(OUT, 'entities_code.json'), 'w'), separators=(',', ':'))
    todo = args.run or names
    for name in todo:
        if name not in names:
            raise SystemExit('neznamy beh %s' % name)
    if args.jobs > 1:
        from multiprocessing import Pool
        with Pool(args.jobs) as pool:
            for line in pool.imap(one, todo):
                print(line, flush=True)
    else:
        for name in todo:
            print(one(name), flush=True)


if __name__ == '__main__':
    main()
