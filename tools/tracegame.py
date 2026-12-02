#!/usr/bin/env python3
"""Herní obrazovka originálu průchod po průchodu: reference pro
`tools/matchscroll.mjs` a `tools/matchpanel.mjs`.

    ./tools/mksnapshot.sh && ./tools/tracegame.py [--run JMENO] [--list]   # build/ref/game_*.{bin,json}

Pustí originál a **na vstupu každé rutiny, která píše do videopaměti**,
zapíše, s čím ji hra volá (`sources/docs/disasm_notes.md` §4, §9). Ve dvou
místech pak uloží celou videopaměť:

- `$ED0E` – hlavní smyčka čeká na obraz (plovoucí sběrnice): to, co je
  v tu chvíli ve videopaměti, je obraz, který hráč vidí (`pass`)
- `$ED70` – za `HALT` ve smyčce smrti, 60 × blikání barvy plochy (`death`);
  ne na `HALT` samém – ten procesor provádí znovu a znovu až do přerušení

Záznam je tedy řada **snímků**; každý má seznam operací od snímku minulého
a 6912 B videopaměti. `app/playfieldRenderer.js` ty operace provede svými
převody rutin nad daty z `data/` a musí dostat tutéž videopaměť.

Operace (jméno, argumenty) a místo, kde se berou:

| operace | kde | co nese |
|---|---|---|
| `start` | `$ECCB` | start hry: smazaná plocha, pruh řádku 16 (panel se nekreslí znovu – zůstává po minulé hře) |
| `score` | `$F656` | devět číslic `$F5C4` |
| `attributes` | `$F9F4` | barva plochy `($FB6A)` |
| `laser` | `$F8EA`, `$F90A` | paprsky z `$FF88` (linka, od, do) a ke každému bajt šumu (`LD A,R`, `OR $F0`) |
| `clear` | `$FA1C` | – |
| `stars` | `$FA5D` | 64 poloh **po** přičtení kroku |
| `sprites` | `$F913`, `$FA88` | objekty 24×16 (`$FD80`) a 16×8 (`$FDC0`) jako trojice číslo, linka, sloupec – tak, jak je `$F913` převedla na seznam `$FD00` |
| `message` | `$F67F` | barva řádku zprávy (0–3), index tištěného znaku nebo −1, znak, atribut kurzoru |
| `ground` | `$F4B2` | sedm slov vzoru pruhu po pootočení (u bosse se nevolá) |
| `bonuses` | `$F42C` | SPEED, MULTI, LASER, SHIELD svítí / nesvítí, poloha kurzoru SELECT (0 = není vidět) |
| `print` | `$E949` | proud tisku `$EC70` z pauzy (`Q TO QUIT, ENTER TO CONTINUE`) |

Běhy (`--list`): `rzx` je celá partie z nahrávky (`sources/rzx/fire.rzx`,
48K, vstupy i plovoucí sběrnice ze záznamu), ostatní jsou skripty kláves
z `tools/mkasm.py` na modelu 128K s modelem plovoucí sběrnice
(`tools/playtrace.py`).
"""
import argparse, json, os, sys, types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L                                                # noqa: E402

OUT = os.path.join(L.BUILD, 'ref')
RZX = os.path.join(L.ROOT, 'sources', 'rzx', 'fire.rzx')

BIG_BASE, SMALL_BASE = 0x81C0, 0x8000

# skripty kláves (od snímku : do snímku : klávesa) — tytéž jako v tools/mkasm.py
RUNS = {
    'idle': ('200:210:Y', 6000),
    'fire': ('200:210:Y,' + ','.join('%d:%d:Y' % (a, a + 6) for a in range(300, 9000, 12)), 9000),
    'fly': ('200:210:Y,' + ','.join(
        '%d:%d:%s' % (300 + 40 * i, 335 + 40 * i, 'TRWE'[(i * 7 + i // 3) % 4]) for i in range(210))
        + ',' + ','.join('%d:%d:Y' % (a, a + 5) for a in range(300, 9000, 10))
        + ',' + ','.join('%d:%d:SPACE' % (a, a + 5) for a in range(500, 9000, 333)), 9000),
    'pause': ('200:210:Y,400:420:CAPS,400:420:SPACE,600:610:ENTER,800:820:CAPS,800:820:SPACE,'
              '1000:1010:Q', 1500),
}


class Recorder:
    """Háčky na adresách rutin; `at(pc)` se volá před každou instrukcí."""

    def __init__(self):
        self.sim = None
        self.frames = []          # [{'kind', 'ops'}]
        self.screens = bytearray()
        self.ops = []
        self.in_game = False
        self.objects = ([], [])
        self.laser = None
        self.max_big = self.max_small = 0
        self.games = 0
        self.hooks = {
            0xECCB: self.h_start, 0xE7EE: self.h_end, 0xEA86: self.h_end,
            0xE949: self.h_print, 0xF656: self.h_score, 0xF9F4: self.h_attributes,
            0xF8EA: self.h_laser, 0xF90A: self.h_noise, 0xFA1C: self.h_clear,
            0xFA5D: self.h_stars, 0xF913: self.h_objects, 0xFA88: self.h_sprites,
            0xF67F: self.h_message, 0xF4B2: self.h_ground, 0xF42C: self.h_bonuses,
            0xED0E: lambda: self.capture('pass'), 0xED70: lambda: self.capture('death'),
        }

    def bind(self, sim):
        self.sim = sim
        self.mem = sim.memory
        self.reg = sim.registers

    def at(self, pc):
        f = self.hooks.get(pc)
        if f:
            f()

    def video(self):
        pages = getattr(self.mem, 'memory', None)
        if pages is not None:
            return bytes(pages[1][:0x1B00])
        return bytes(self.mem[0x4000:0x5B00])

    def op(self, *args):
        if self.in_game:
            self.ops.append(list(args))

    def capture(self, kind):
        if not self.in_game:
            return
        if len(self.frames) >= 100000:
            raise SystemExit('pres 100 000 snimku - hacek se nejspis vola opakovane')
        self.frames.append({'kind': kind, 'ops': self.ops})
        self.screens += self.video()
        self.ops = []

    # --- háčky

    def h_start(self):
        self.in_game = True
        self.games += 1
        # číslice už `$ECC8` vytiskla před `$ECCB`; pořadí je pro obraz lhostejné
        self.ops = [['start'], ['score', self.digits()]]

    def h_end(self):
        self.in_game = False
        self.ops = []

    def digits(self):
        return ''.join(chr(self.mem[a]) for a in range(0xF5C4, 0xF5CD))

    def h_score(self):
        self.op('score', self.digits())

    def h_print(self):
        if not self.in_game:
            return
        m, a = self.mem, (self.reg[6] << 8) | self.reg[7]
        out = []
        while True:
            c = m[a]
            out.append(c)
            a += 1
            if c == 0x24:
                break
            if c == 0:
                out += [m[a], m[a + 1]]
                a += 2
            elif c == 1:
                out.append(m[a])
                a += 1
        self.op('print', out)

    def h_attributes(self):
        self.op('attributes', self.mem[0xFB6A])

    def h_laser(self):
        m, a, beams = self.mem, 0xFF88, []
        while m[a] != 0xFF:
            beams.append([m[a], m[a + 1], m[a + 2]])
            a += 3
        self.laser = ['laser', beams, []]
        self.op(*self.laser)
        if self.in_game:
            self.laser = self.ops[-1]

    def h_noise(self):
        # ★ `$F908`: LD A,R — jeden bajt šumu na paprsek (`OR $F0` udělá převod)
        self.laser[2].append(self.reg[0])

    def h_clear(self):
        self.op('clear')

    def h_stars(self):
        m = self.mem
        self.op('stars', [(m[0xFF08 + 2 * i] + m[0xFF09 + 2 * i]) & 0xFF for i in range(64)])

    def read_objects(self, a):
        m, out = self.mem, []
        while m[a]:
            out.append([m[a], m[a + 1], m[a + 2]])
            a += 3
        return out

    def h_objects(self):
        self.objects = (self.read_objects(0xFD80), self.read_objects(0xFDC0))

    def h_sprites(self):
        if not self.in_game:
            return
        big, small = self.objects
        # kontrola: seznam `$FD00`, který rutina kreslí, je převod těch objektů
        m, a = self.mem, 0xFD00
        for n, row, col in big:
            want = (BIG_BASE + 48 * (4 * (n - 1) + (col & 3)), row & 0x7F, (col >> 2) & 0x1F)
            got = (m[a] | (m[a + 1] << 8), m[a + 2], m[a + 3])
            if want != got:
                raise SystemExit('seznam $FD00 nesedi na objekty: %r proti %r' % (got, want))
            a += 4
        a = 0xFD2A
        for n, row, col in small:
            want = (SMALL_BASE + 16 * (4 * (n - 1) + (col & 3)), row & 0x7F, (col >> 2) & 0x1F)
            got = (m[a] | (m[a + 1] << 8), m[a + 2], m[a + 3])
            if want != got:
                raise SystemExit('seznam $FD2A nesedi na objekty: %r proti %r' % (got, want))
            a += 4
        if len(big) > 10 or m[a] | m[a + 1]:
            raise SystemExit('seznam spritu ma jiny pocet polozek nez objekty')
        self.max_big = max([self.max_big] + [o[0] for o in big])
        self.max_small = max([self.max_small] + [o[0] for o in small])
        self.op('sprites', big, small)

    def h_message(self):
        m = self.mem
        colour = (m[0xF680] - 1) & 3
        index = m[0xF67E]
        if index == 0x64 or index + 1 >= 0x16:
            self.op('message', colour, -1, 0, 0)
        else:
            self.op('message', colour, index, m[0xF669 + index], m[0xF6B2])

    def h_ground(self):
        m = self.mem
        self.op('ground', [m[0xF471 + 2 * i] | (m[0xF472 + 2 * i] << 8) for i in range(7)])

    def h_bonuses(self):
        m = self.mem
        cursor = m[0xF387] if m[0xFFFE] else 0
        self.op('bonuses', int(m[0xF7B6] != 1), int(m[0xF540] != 1), int(m[0xF53E] != 0),
                int(m[0xF388] != 0), cursor)


def run_rzx(rec):
    """Celá partie z nahrávky; SkoolKit volá háček před každou instrukcí."""
    L.skoolkit_path()
    from skoolkit import rzxplay

    class Sink:
        def close(self):
            pass

    real = rzxplay.RZXContext

    def context(screen):
        ctx = real(screen)
        ctx.tracefile = Sink()
        return ctx

    def trace(tracefile, ctx, fetch_counter, pc):
        if rec.sim is not ctx.simulator:
            rec.bind(ctx.simulator)
        rec.at(pc)

    rzxplay.RZXContext = context
    rzxplay.trace_exec = trace
    options = types.SimpleNamespace(
        cmio=False, flags='0', force=False, fps=0, map=None, screen=False,
        python=False, quiet=True, scale=1, snapshot=None, stop=0, trace=None, dump=None)
    rzxplay.run(RZX, options)
    return '48'


def run_script(rec, script, frames):
    """Skript kláves na 128K s modelem plovoucí sběrnice (tools/playtrace.py)."""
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
    keys = P.parse_script(script)
    rec.bind(sim)

    def draw(scr, frame, border, kb):
        for i in range(8):
            kb[i] = 0
        for start, end, key in keys:
            if start <= frame < end:
                row, bit = P.KEYS[key]
                kb[P.ROWS[row]] |= 1 << bit
        return frame < frames

    def before(pc):
        rec.at(pc)
        return ''

    sim.trace(snapshot.pc, -1, 0, 0, True, draw, None, keyboard, before, lambda pc, i, t0: None)
    return '128'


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
    for name in args.run or names:
        rec = Recorder()
        if name == 'rzx':
            machine = run_rzx(rec)
        else:
            machine = run_script(rec, *RUNS[name])
        open(os.path.join(OUT, 'game_%s.bin' % name), 'wb').write(rec.screens)
        kinds = {}
        for f in rec.frames:
            kinds[f['kind']] = kinds.get(f['kind'], 0) + 1
        meta = {'run': name, 'machine': machine, 'games': rec.games, 'count': len(rec.frames),
                'maxBig': rec.max_big, 'maxSmall': rec.max_small, 'frames': rec.frames}
        json.dump(meta, open(os.path.join(OUT, 'game_%s.json' % name), 'w'),
                  separators=(',', ':'))
        print('build/ref/game_%s: %d snimku (%s), her %d, nejvyssi sprite velky %d, maly %d'
              % (name, len(rec.frames), ', '.join('%s %d' % kv for kv in sorted(kinds.items())),
                 rec.games, rec.max_big, rec.max_small))


if __name__ == '__main__':
    main()
