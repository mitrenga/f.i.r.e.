#!/usr/bin/env python3
"""Celé partie originálu průchod po průchodu: reference pro
`tools/matchrules.mjs` (M4 – pravidla: nepřátelé, body, bossové, úrovně,
smrt od kontrolního bodu, konec hry).

    ./tools/mksnapshot.sh && ./tools/tracerules.py [--run JMENO] [--list]
        # build/ref/rules_*.{bin,json}, build/ref/rules_rom{48,128}.bin

Na rozdíl od `tools/tracephysics.py` (M3) běží originál **celý** – rutiny
nepřátel `$EF6E` a `$EE64` nejsou záplatované a žádné události se nedělají
skriptem. Snímky jsou tytéž (`life`, `pass`, `death`, `over`), paměť je širší
o to, co k pravidlům patří (`RANGES`): ukazatele skriptu úrovní a kontrolního
bodu, bosse, stránku `$FC00` se záznamy nepřátel a jejich střel a příznak
cheatu.

Běhy (`--list`):

- `rzx` – **celá partie z nahrávky** `sources/rzx/fire.rzx` (48K, vstupy
  i plovoucí sběrnice ze záznamu). Generátor na 48K čte ROM 48K – ukládá se
  jako `rules_rom48.bin`.
- ostatní jsou skripty kláves na modelu 128K (`tools/playtrace.py`). Protože
  skript hrát neumí, jsou to **záplatované starty** – nic se nemění na kódu,
  jen na výchozím stavu, a to způsobem, který originál sám zná:
  - `start` – skript úrovní začne jinde: do `($D9A2)` se před startem hry
    zapíše začátek úrovně 2, 3 nebo 4 (adresy z `data/levels.json`, jsou to
    cíle příkazů `$FC` skriptu)
  - `cheat` – `($FFFB)` = `$63`, totéž co udělá cheat originálu (`$E970`):
    loď neumírá a body se nepřičítají; jen tak skript bez hráče doletí
    k bossům (první tři porazí, čtvrtého ne – toho má jen nahrávka RZX)

  Běh končí koncem hry (`$E7EE`), návratem do menu, nebo počtem snímků.
"""
import argparse, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L                                                # noqa: E402
import tracegame as G                                              # noqa: E402
import tracephysics as P                                           # noqa: E402

OUT = os.path.join(L.BUILD, 'ref')

RANGES = P.RANGES + [
    (0xEDDE, 0xEDDF),   # kontrolní bod: odkud jde skript úrovní po smrti
    (0xEF63, 0xEF64),   # ukazatel skriptu úrovní
    (0xEF6B, 0xEF6D),   # zbývající zásahy bosse, kam skript pokračuje po něm
    (0xFC00, 0xFCFF),   # nepřátelé (9 × 14 B) a jejich střely (`$FCC0`, 7 × 9 B)
    (0xFFFB, 0xFFFB),   # cheat
]


def levels():
    path = os.path.join(L.ROOT, 'data', 'levels.json')
    if not os.path.exists(path):
        raise SystemExit('chybi %s (tools/dumplevels.py)' % path)
    return json.load(open(path))['levels']


def fire_and_fly(end, fire=(4, 2), step=40, hold=35, seq='TRWE', select=97):
    """Střelba klepáním, bloudění po ploše a SELECT co chvíli."""
    return ','.join([P.taps('Y', 300, end, *fire), P.wander(300, end, step, hold, seq),
                     P.taps('SPACE', 320, end, select, 4)])


def sweep(end, period=1400):
    """Loď jezdí nahoru a dolů přes celou plochu (bossové jsou vysocí)
    a drží se vlevo; střílí bez přestání a vybírá, co sebere."""
    parts = [P.taps('Y', 300, end, 4, 2), P.taps('SPACE', 310, end, 61, 4)]
    half = period // 2
    for a in range(300, end, period):
        parts.append('%d:%d:T' % (a, a + half - 60))
        parts.append('%d:%d:R' % (a + half, a + period - 60))
    return ','.join(parts)


# běhy: skript kláves, snímků, záplata startu {'start': úroveň 1–4, 'cheat': bool}
RUNS = {
    # bez kláves: tři životy a konec hry
    'idle': (P.keys(''), 6000, {}),
    # hráč, který střílí a bloudí: zásahy, body, bonusy, smrti, konec hry
    'play': (P.keys(fire_and_fly(30000)), 30000, {}),
    'play2': (P.keys(fire_and_fly(30000, (6, 3), 56, 50, 'RTEW', 53)), 30000, {}),
    # totéž od začátku dalších úrovní
    'level2': (P.keys(fire_and_fly(30000)), 30000, {'start': 2}),
    'level3': (P.keys(fire_and_fly(30000, (6, 3), 30, 26, 'TERW')), 30000, {'start': 3}),
    'level4': (P.keys(fire_and_fly(30000, (4, 2), 50, 44, 'RWTE')), 30000, {'start': 4}),
    # cheat: úrovně za sebou přes bosse, kam až skript dostřílí
    'cheat': (P.keys(sweep(150000)), 150000, {'cheat': True}),
    'cheat3': (P.keys(sweep(90000, 900)), 90000, {'cheat': True, 'start': 3}),
}


def setup_of(patch):
    starts = levels()

    def setup(m):
        if 'start' in patch:
            a = starts[patch['start'] - 1]
            m[0xD9A2] = a & 0xFF
            m[0xD9A3] = a >> 8
        if patch.get('cheat'):
            m[0xFFFB] = 0x63
    return setup


def run_rzx(rec):
    """Celá partie z nahrávky; SkoolKit volá háček před každou instrukcí."""
    L.skoolkit_path()
    from skoolkit import rzxplay
    import types

    class Sink:
        def close(self):
            pass

    real = rzxplay.RZXContext
    state = {'sim': None}

    def context(screen):
        ctx = real(screen)
        ctx.tracefile = Sink()
        return ctx

    def trace(tracefile, ctx, fetch_counter, pc):
        if state['sim'] is not ctx.simulator:
            state['sim'] = ctx.simulator
            rec.bind(ctx.simulator)
            rec.ops.bind(ctx.simulator)
        if not rec.done:
            rec.ops.at(pc)
        rec.at(pc)

    rzxplay.RZXContext = context
    rzxplay.trace_exec = trace
    options = types.SimpleNamespace(
        cmio=False, flags='0', force=False, fps=0, map=None, screen=False,
        python=False, quiet=True, scale=1, snapshot=None, stop=0, trace=None, dump=None)
    rzxplay.run(G.RZX, options)
    return state['sim']


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--run', action='append', help='jen tenhle beh (jde opakovat)')
    ap.add_argument('--list', action='store_true')
    args = ap.parse_args()
    names = ['rzx'] + list(RUNS)
    if args.list:
        print(' '.join(names))
        return
    os.makedirs(OUT, exist_ok=True)
    size = sum(b - a + 1 for a, b in RANGES)
    for name in args.run or names:
        if name == 'rzx':
            patch, machine = {}, '48'
            rec = P.Recorder({}, RANGES, False)
            rec.ops = G.Recorder()
            rec.ops.video = lambda: b''
            sim = run_rzx(rec)
        else:
            script, frames, patch = RUNS[name]
            machine = '128'
            rec = P.Recorder({}, RANGES, False, setup_of(patch))
            sim = P.run(rec, script, frames)
        rom = bytes(sim.memory[x] for x in range(0x3000))
        open(os.path.join(OUT, 'rules_rom%s.bin' % machine), 'wb').write(rom)
        open(os.path.join(OUT, 'rules_%s.bin' % name), 'wb').write(rec.data)
        kinds = {}
        for f in rec.frames:
            kinds[f[0]] = kinds.get(f[0], 0) + 1
        meta = {'run': name, 'machine': machine, 'patch': patch,
                'start': levels()[patch['start'] - 1] if 'start' in patch else None,
                'seed': rec.seed, 'pointer': rec.pointer, 'ranges': RANGES, 'size': size,
                'count': len(rec.frames), 'end': rec.end, 'frames': rec.frames,
                'ops': [[f['kind'], f['ops']] for f in rec.ops.frames]}
        json.dump(meta, open(os.path.join(OUT, 'rules_%s.json' % name), 'w'),
                  separators=(',', ':'))
        print('build/ref/rules_%s: %d snimku (%s), konec: %s, seminko $%02X'
              % (name, len(rec.frames), ', '.join('%s %d' % kv for kv in sorted(kinds.items())),
                 rec.end or 'pocet snimku', rec.seed if rec.seed is not None else 0))


if __name__ == '__main__':
    main()
