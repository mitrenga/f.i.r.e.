#!/usr/bin/env python3
"""Logika hry originálu průchod po průchodu: reference pro
`tools/matchphysics.mjs` (M3 – loď, střely, laser, výbava, smrt).

    ./tools/mksnapshot.sh && ./tools/tracephysics.py [--run JMENO] [--list]
        # build/ref/physics_*.{bin,json}, build/ref/physics_rom.bin

Pustí originál na modelu 128K se skriptem kláves (`tools/playtrace.py`,
model plovoucí sběrnice) a ukládá **paměť proměnných hry** (`RANGES`):

| snímek | kde | co je to za okamžik |
|---|---|---|
| `life` | `$ED05` po `$ED02` | začátek života – po `$ECD8`, před prvním průchodem |
| `pass` | `$EDD7` | konec logiky průchodu, před zvukem `$F83D`; nese bity kláves `($FB65)` |
| `death` | `$ED70` | za `HALT` ve smyčce smrti (60 × za smrt) |
| `over` | `$E7EE` | konec hry – životy na nule; běh tím končí |

★ **M3 je hra bez nepřátel**, takže se originál pouští **záplatovaný**: při
startu hry se na `$EF6E` (nepřátelé, vlny, bonusy, body) a `$EE64` (střely
nepřátel) zapíše `RET`. Všechno ostatní je kód originálu beze změny. Co by
jinak udělali nepřátelé, dělá skript událostí v místě, kde by je hlavní
smyčka volala (`$EDD4`, mezi `$EF6E` a `$EE64`):

- `bonus` – sebraný bonus, totéž co `$F1C7`: `$F421` (kurzor SELECT o jedno
  dál, nejvýš 4) a efekt 8 do `($EF67)`
- `dead` – zásah lodi, totéž co `$F1D8` / `$EEF3`: `($F6E9)` = 1, **když
  neběží štít** `($F388)`

Události jsou zadané číslem průchodu (počítá se od startu hry, průchod
= jedno `$ED17`). `tools/matchphysics.mjs` je do workeru dává ve stejném
místě (funkce `enemies` workeru).

Vedle paměti se ukládají i **kreslicí operace** každého snímku – háčky
`tools/tracegame.py` (bez videopaměti): s čím originál volá své kreslicí
rutiny mezi dvěma čekáními na obraz. `matchphysics` je porovná s operacemi,
které posílá worker; že z operací vznikne obraz originálu, dokládá M2
(`matchscroll`, `matchpanel`).

K tomu `build/ref/physics_rom.bin`: bajty ROM `$0000`–`$2FFF`, jak je vidí
generátor `$FB3A` na 128K (ROM 1; od ROM 48K se v tom rozsahu liší ve 20
bajtech).
"""
import argparse, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L                                                # noqa: E402
import tracegame as G                                              # noqa: E402

OUT = os.path.join(L.BUILD, 'ref')

# úseky paměti ukládané v každém snímku (od, do včetně)
RANGES = [
    (0xEDDD, 0xEDDD),   # životy
    (0xEF67, 0xEF6A),   # efekt, počet nepřátel, čítač skriptu úrovně, boss
    (0xEE63, 0xEE63),   # počet střel nepřátel
    (0xF387, 0xF388),   # kurzor SELECT, štít
    (0xF471, 0xF47E),   # vzor pruhu
    (0xF53E, 0xF547),   # LASER, paprsků, MULTI, střel, střely
    (0xF5C4, 0xF5CC),   # skóre
    (0xF669, 0xF67E),   # zpráva a její čítač
    (0xF680, 0xF680),   # barva řádku zprávy (operand)
    (0xF6B2, 0xF6B2),   # atribut kurzoru zprávy (operand)
    (0xF6E9, 0xF6E9),   # příznak smrti
    (0xF732, 0xF736),   # závora FIRE, ukazatele seznamů objektů
    (0xF7B6, 0xF7B8),   # SPEED, krok lodi
    (0xF832, 0xF832),   # maska kroku hvězdy (operand)
    (0xFB37, 0xFB39),   # generátor
    (0xFB65, 0xFB65),   # klávesy
    (0xFB6A, 0xFB6A),   # barva plochy
    (0xFD80, 0xFDFF),   # objekty 24×16 a 16×8
    (0xFF08, 0xFFA7),   # hvězdy, paprsky laseru
    (0xFFFE, 0xFFFE),   # sudý / lichý průchod
]


def keys(spec):
    """`od:do:KLAVESA` ve snímcích; hra startuje stiskem FIRE (`Y`) ve snímku 200."""
    return '200:210:Y,' + spec


def taps(key, start, end, period, hold):
    return ','.join('%d:%d:%s' % (a, a + hold, key) for a in range(start, end, period))


def wander(start, end, step=40, hold=35, seq='TRWE'):
    n = (end - start) // step
    return ','.join('%d:%d:%s' % (start + step * i, start + step * i + hold,
                                  seq[(i * 7 + i // 3) % len(seq)]) for i in range(n))


# kolik bonusů má skupina běhu `burst` (kurzor SELECT, na kterém se vybere)
BURST = [3, 3, 3, 2, 2, 1, 1, 4, 3, 2, 1, 4, 3, 3]

# běhy: skript kláves, snímků, události {průchod: 'bonus' | 'dead'}
RUNS = {
    # bez kláves: hvězdy, pruh, zpráva, animace lodi
    'idle': (keys(''), 4000, {}),
    # let všemi směry až na meze, střelba po jedné
    'fly': (keys(wander(300, 8800) + ',' + taps('Y', 300, 8800, 10, 5)
                 + ',' + '2000:2400:W,2400:2800:T,2800:3200:E,3200:3600:R,'
                 '3600:3900:W,3600:3900:T,3900:4200:E,3900:4200:R,4200:4500:E,4200:4500:T,'
                 '4500:4800:W,4500:4800:R'), 8800, {}),
    # výbava: bonusy a SELECT – SPEED, MULTI, LASER po třech stupních, štít
    # až do konce; střelba klepáním i držením (držený FIRE po 15 průchodech
    # vybírá sám)
    'bonus': (keys(wander(300, 12000, 30, 26) + ',' + taps('Y', 300, 5000, 6, 3)
                   + ',' + taps('SPACE', 320, 12000, 97, 4)
                   + ',5000:5600:Y,' + taps('Y', 5600, 9000, 44, 36)
                   + ',' + taps('Y', 9000, 12000, 4, 2)), 12000,
              dict([(40 + 23 * i, 'bonus') for i in range(60)]
                   + [(1600 + 61 * i, 'bonus') for i in range(60)])),
    # plná výbava po skupinách: n bonusů po sobě a SELECT (kurzor 3 = LASER
    # třikrát, pak MULTI, SPEED, štít…); FIRE klepe co druhý průchod, takže
    # letí tři střely a tři paprsky naráz a zanikají v pořadí
    'burst': (keys(taps('Y', 300, 9000, 4, 2) + ',' + wander(300, 9000, 50, 48, 'EWETRW')
                   + ',' + ','.join('%d:%d:SPACE' % (232 + 2 * (30 + 60 * i), 238 + 2 * (30 + 60 * i))
                                    for i in range(70))), 9000,
              dict((30 + 60 * i + j, 'bonus') for i in range(70)
                   for j in range(BURST[i % len(BURST)]))),
    # smrti: tři životy a konec hry; jednou se štítem (zásah neplatí)
    'death': (keys(wander(300, 3000) + ',' + taps('Y', 300, 3000, 8, 4)
                   + ',' + taps('SPACE', 300, 3000, 50, 4)), 3000,
              dict([(20, 'bonus'), (21, 'bonus'), (22, 'bonus'), (23, 'bonus'),
                    (60, 'dead'), (90, 'dead'), (150, 'bonus'), (300, 'dead'),
                    (520, 'dead'), (700, 'dead'), (1000, 'dead'), (1200, 'dead')])),
}


class Recorder:
    """Háčky na adresách hlavní smyčky; `at(pc)` se volá před každou instrukcí."""

    def __init__(self, events, ranges=RANGES, patch=True, setup=None):
        self.events = events
        # co se ukládá; `patch` = hra bez nepřátel (M3); `setup(mem)` se volá
        # na startu hry (`tools/tracerules.py`: záplatované starty)
        self.ranges = ranges
        self.patch = patch
        self.setup = setup
        self.frames = []
        self.data = bytearray()
        self.in_game = False
        self.done = False
        # čím běh skončil: 'over' konec hry, 'menu' návrat do menu (pauza
        # s `Q`, nebo `$EFC0` – desátý nepřítel), 'game' další hra, '' počet snímků
        self.end = ''
        self.games = 0
        self.passes = 0
        self.life = False
        self.seed = None
        self.fired = []
        self.hooks = {
            0xECA6: self.h_game, 0xED02: self.h_life, 0xED05: self.h_loop,
            0xED17: self.h_pass, 0xEDD4: self.h_events, 0xEDD7: lambda: self.snap('pass'),
            0xED70: lambda: self.snap('death'), 0xE7EE: self.h_over, 0xEA86: self.h_menu,
        }

    def bind(self, sim):
        self.sim = sim
        self.mem = sim.memory

    def at(self, pc):
        f = self.hooks.get(pc)
        if f:
            f()

    def snap(self, kind):
        if not self.in_game:
            return
        if len(self.frames) >= 100000:
            raise SystemExit('pres 100 000 snimku - hacek se nejspis vola opakovane')
        m = self.mem
        self.frames.append([kind, m[0xFB65] if kind == 'pass' else 0, self.passes])
        for a, b in self.ranges:
            self.data += bytes(m[x] for x in range(a, b + 1))

    def h_game(self):
        if self.games:
            # jen první hra: druhá začíná se zbytky první
            self.in_game = False
            self.done = True
            self.end = self.end or 'game'
            return
        self.games += 1
        self.in_game = True
        m = self.mem
        if self.patch:
            # ★ M3: hra bez nepřátel – `RET` na vstupu obou rutin
            m[0xEF6E] = 0xC9
            m[0xEE64] = 0xC9
        if self.setup:
            self.setup(m)
        self.seed = m[0xFB37]
        self.pointer = m[0xFB38] | (m[0xFB39] << 8)

    def h_life(self):
        self.life = True

    def h_loop(self):
        if self.life:
            self.life = False
            self.snap('life')

    def h_pass(self):
        if self.in_game:
            self.passes += 1

    def h_events(self):
        if not self.in_game:
            return
        event = self.events.get(self.passes)
        if not event:
            return
        m = self.mem
        if event == 'bonus':
            # ★ `$F1C7`: CALL $F421, efekt 8
            if m[0xF387] != 4:
                m[0xF387] += 1
            m[0xEF67] = 8
        elif event == 'dead':
            # ★ `$F1D2` / `$EECB`: jen bez štítu
            if m[0xF388] == 0:
                m[0xF6E9] = 1
        self.fired.append([self.passes, event])

    def h_over(self):
        if self.in_game:
            self.snap('over')
            self.end = 'over'
        self.in_game = False
        self.done = True

    def h_menu(self):
        if self.in_game:
            self.in_game = False
            self.done = True
            self.end = 'menu'


def run(rec, script, frames):
    import playtrace as P
    from skoolkit.snapshot import Snapshot
    from skoolkit.simutils import from_snapshot
    if P.CSimulator is None:
        raise SystemExit('chybi CSimulator SkoolKitu')
    snapshot = Snapshot.get(os.path.join(L.BUILD, 'fire128.z80'))
    sim = from_snapshot(P.CSimulator, snapshot, {}, {'ay': [None] * 16},
                        {'fast_djnz': False, 'fast_ldir': False}, None)
    tracer = P.FireTracer(sim, snapshot.border, snapshot.out7ffd, snapshot.outfffd,
                          list(snapshot.ay), snapshot.outfe, True)
    sim.set_tracer(tracer)
    tracer.keyboard = keyboard = [0] * 8
    keys_ = P.parse_script(script)
    rec.bind(sim)

    def draw(scr, frame, border, kb):
        for i in range(8):
            kb[i] = 0
        for start, end, key in keys_:
            if start <= frame < end:
                row, bit = P.KEYS[key]
                kb[P.ROWS[row]] |= 1 << bit
        return frame < frames and not rec.done

    # kreslicí operace: háčky tracegame, videopaměť se neukládá
    ops = G.Recorder()
    ops.video = lambda: b''
    ops.bind(sim)
    rec.ops = ops

    def before(pc):
        if not rec.done:
            ops.at(pc)
        rec.at(pc)
        return ''

    sim.trace(snapshot.pc, -1, 0, 0, True, draw, None, keyboard, before, lambda pc, i, t0: None)
    return sim


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--run', action='append', help='jen tenhle beh (jde opakovat)')
    ap.add_argument('--list', action='store_true')
    args = ap.parse_args()
    if args.list:
        print(' '.join(RUNS))
        return
    os.makedirs(OUT, exist_ok=True)
    size = sum(b - a + 1 for a, b in RANGES)
    rom = None
    for name in args.run or list(RUNS):
        script, frames, events = RUNS[name]
        rec = Recorder(events)
        sim = run(rec, script, frames)
        if rom is None:
            rom = bytes(sim.memory[x] for x in range(0x3000))
            open(os.path.join(OUT, 'physics_rom.bin'), 'wb').write(rom)
        open(os.path.join(OUT, 'physics_%s.bin' % name), 'wb').write(rec.data)
        kinds = {}
        for f in rec.frames:
            kinds[f[0]] = kinds.get(f[0], 0) + 1
        meta = {'run': name, 'machine': '128', 'patch': {'EF6E': 0xC9, 'EE64': 0xC9},
                'seed': rec.seed, 'pointer': rec.pointer, 'ranges': RANGES, 'size': size,
                'count': len(rec.frames), 'events': rec.fired, 'frames': rec.frames,
                'ops': [[f['kind'], f['ops']] for f in rec.ops.frames]}
        json.dump(meta, open(os.path.join(OUT, 'physics_%s.json' % name), 'w'),
                  separators=(',', ':'))
        print('build/ref/physics_%s: %d snimku (%s), udalosti %d, seminko $%02X'
              % (name, len(rec.frames), ', '.join('%s %d' % kv for kv in sorted(kinds.items())),
                 len(rec.fired), rec.seed))


if __name__ == '__main__':
    main()
