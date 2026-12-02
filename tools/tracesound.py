#!/usr/bin/env python3
"""Zvuk AY originálu zápis po zápisu: reference pro `tools/matchsound.mjs`
(M6 – přehrávač `$C356`, hudba menu a konce hry, efekty hry).

    ./tools/mksnapshot.sh && ./tools/tracesound.py [--run JMENO] [--list]
        # build/ref/sound_*.{json,bin}

Pustí originál na modelu 128K (`tools/playtrace.py`, model plovoucí sběrnice)
a zapisuje **každý zápis do AY** – port `$FFFD` vybírá registr, `$BFFD` do něj
píše – tak, jak ho hra udělala, v pořadí. Zápisy se berou z portů, ne ze
stínu registrů v paměti. K nim události, mezi kterými zápisy leží:

| událost | kde | co nese |
|---|---|---|
| `init` | `$C359` | start skladby: šest bajtů hlavičky `$C835` (tři ukazatele stop) |
| `silence` | `$C3D7` | ticho (pauza, vstup do hry): registr 7 = `$FF` a všech 14 registrů |
| `step` | `$C544` … `$C59A` | krok přehrávače: 14 zápisů a po něm proměnné přehrávače (`VARS`); T-stav ve snímku |
| `request` | `$EE1E` | konec průchodu hry: efekt `($EF67)` a závora `($F83C)` před krokem |
| `done` | `$EE57` | po kroku: `($FFFD)` – nula, když stopa efektu došla na konec (`$C8BE`) |
| `latch` | `$ED4C`, `$F700` | závora přepsaná hrou: 1 při smrti, 0 na začátku života |
| `frame` | jako `tools/tracerules.py` | snímek záznamu pravidel (`life`, `pass`, `death`, `over`) – zvuk za ním patří k němu |
| `game`, `menu`, `over` | `$ECA6`, `$EA86`, `$E7EE` | start hry, vstup do menu, konec hry |

Kroky jsou v `.bin` po `RECORD` bajtech: 14 × (registr, hodnota) a `VARS`.

Běhy (`--list`):

- `menu` – bez kláves: hudba menu v přerušení, 50× za sekundu
- `over` – hra bez kláves až do konce a dál: hudba konce hry (`$E7EE`,
  hlavička `$C889`) v přerušení
- `pause` – pauza a návrat, pauza a `Q` (ticho `$C353`)
- `bonus`, `burst` – běhy `tools/tracephysics.py` (hra bez nepřátel,
  bonusy skriptem): výbava včetně **laseru**, na který skripty celé hry
  nedosáhnou (efekt 2) – měří se jen přehrávač
- ostatní jsou **běhy `tools/tracerules.py` na 128K** se stejnými skripty
  a záplatami startu, takže snímky sedí na `build/ref/rules_*.json` a
  `matchsound` k nim pustí worker. (Nahrávka RZX je 48K – ta AY nehraje.)
"""
import argparse, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L                                                # noqa: E402
import tracegame as G                                              # noqa: E402
import tracephysics as P                                           # noqa: E402
import tracerules as R                                             # noqa: E402

OUT = os.path.join(L.BUILD, 'ref')

# proměnné přehrávače ukládané po každém kroku (od, do včetně)
VARS = [
    (0xC3E6, 0xC3F5),   # stín 14 registrů, šum `($C3F4)`, číslo kanálu
    (0xC3FA, 0xC3FF),   # ukazatele zásobníků tří kanálů
    (0xC460, 0xC49B),   # tři kanály po 20 B
    (0xC835, 0xC83A),   # hlavička hrané skladby
]
VARS_SIZE = sum(b - a + 1 for a, b in VARS)
RECORD = 28 + VARS_SIZE

# (skript kláves, snímků, záplata startu, snímků po konci hry)
RUNS = {
    'menu': ('', 16000, {}, 0),
    'over': (P.keys(''), 30000, {}, 9000),
    'pause': (G.RUNS['pause'][0], G.RUNS['pause'][1], {}, 0),
}
for _name, (_script, _frames, _patch) in R.RUNS.items():
    if _name != 'idle':
        RUNS[_name] = (_script, _frames, _patch, 0)
RUNS['idle'] = (R.RUNS['idle'][0], R.RUNS['idle'][1], {}, 0)
# hra bez nepřátel s událostmi `tracephysics` (záplata `RET`): (…, události)
for _name in ('bonus', 'burst'):
    RUNS[_name] = (P.RUNS[_name][0], P.RUNS[_name][1], {}, 0, P.RUNS[_name][2])


class Recorder(P.Recorder):
    """Háčky pravidel (snímky jako `tracerules`) a k nim zvuk."""

    def __init__(self, setup, linger, events=None):
        super().__init__(events or {}, [], events is not None, setup)
        self.linger = linger
        self.stop_at = None
        self.log = []
        self.steps = bytearray()
        self.count = 0
        self.writes = []
        self.select = None
        self.stepping = False
        self.sound_hooks = {
            0xC359: self.s_init, 0xC3D7: self.s_silence_in, 0xC3E4: self.s_silence_out,
            0xC544: self.s_step_in, 0xC59A: self.s_step_out,
            0xEE1E: self.s_request, 0xEE57: self.s_done,
            0xED4C: lambda: self.event('latch', self.mem[0xF83C]),
            0xF700: lambda: self.event('latch', self.mem[0xF83C]),
            0xECA6: lambda: self.event('game'), 0xEA86: lambda: self.event('menu'),
            0xE7EE: lambda: self.event('over'),
            0xC8BE: lambda: self.event('code', 0xC8BE),
        }
        self.calls = set()

    def at(self, pc):
        f = self.sound_hooks.get(pc)
        if f:
            f()
        if pc == 0xC815:
            # ★ příkaz stopy `$8C`: volání strojového kódu `PUSH DE` / `RET`
            r = self.sim.registers
            self.calls.add(r[5] | (r[4] << 8))
        super().at(pc)

    def event(self, *args):
        self.log.append(list(args))

    def snap(self, kind):
        if self.in_game:
            self.event('frame', kind)
        super().snap(kind)

    def h_over(self):
        was = self.in_game
        super().h_over()
        if was and self.linger:
            self.done = False

    def h_game(self):
        if self.games and self.linger:
            return
        super().h_game()

    # --- porty

    def port(self, port, value):
        if port & 0xC002 == 0xC000:
            self.select = value
        elif port & 0xC002 == 0x8000:
            self.writes.append((self.select, value))

    def take(self):
        w, self.writes = self.writes, []
        return w

    # --- přehrávač

    def s_init(self):
        self.event('init', [self.mem[0xC835 + i] for i in range(6)])

    def s_silence_in(self):
        self.stray()

    def s_silence_out(self):
        self.event('silence', [x for w in self.take() for x in w])

    def s_step_in(self):
        self.stray()
        self.stepping = True
        self.t = self.sim.registers[25] % self.sim.frame_duration

    def s_step_out(self):
        if not self.stepping:
            return
        self.stepping = False
        w = self.take()
        if len(w) != 14:
            raise SystemExit('krok prehravace s %d zapisy' % len(w))
        for reg, value in w:
            self.steps += bytes((reg, value))
        for a, b in VARS:
            self.steps += bytes(self.mem[x] for x in range(a, b + 1))
        self.event('step', self.count, self.t)
        self.count += 1

    def stray(self):
        if self.writes:
            self.event('stray', [x for w in self.take() for x in w])

    def s_request(self):
        self.event('request', self.mem[0xEF67], self.mem[0xF83C])

    def s_done(self):
        self.event('done', self.mem[0xFFFD])


def run(rec, script, frames):
    import playtrace as T
    from skoolkit.snapshot import Snapshot
    from skoolkit.simutils import from_snapshot
    if T.CSimulator is None:
        raise SystemExit('chybi CSimulator SkoolKitu')
    snapshot = Snapshot.get(os.path.join(L.BUILD, 'fire128.z80'))
    sim = from_snapshot(T.CSimulator, snapshot, {}, {'ay': [None] * 16},
                        {'fast_djnz': False, 'fast_ldir': False}, None)
    tracer = T.FireTracer(sim, snapshot.border, snapshot.out7ffd, snapshot.outfffd,
                          list(snapshot.ay), snapshot.outfe, True)
    inner = tracer.write_port

    def write_port(registers, port, value, offset):
        rec.port(port, value)
        inner(registers, port, value, offset)

    tracer.write_port = write_port
    sim.set_tracer(tracer)
    tracer.keyboard = keyboard = [0] * 8
    keys_ = T.parse_script(script) if script else []
    rec.bind(sim)
    rec.busy0 = sim.memory[0xFFFD]
    state = {'frame': 0}

    def draw(scr, frame, border, kb):
        state['frame'] = frame
        for i in range(8):
            kb[i] = 0
        for start, end, key in keys_:
            if start <= frame < end:
                row, bit = T.KEYS[key]
                kb[T.ROWS[row]] |= 1 << bit
        if rec.end == 'over' and rec.linger:
            if rec.stop_at is None:
                rec.stop_at = frame + rec.linger
            return frame < rec.stop_at
        return frame < frames and not rec.done

    def before(pc):
        rec.at(pc)
        return ''

    sim.trace(snapshot.pc, -1, 0, 0, True, draw, None, keyboard, before, lambda pc, i, t0: None)
    return state['frame']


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
    for name in args.run or list(RUNS):
        script, frames, patch, linger = RUNS[name][:4]
        events = RUNS[name][4] if len(RUNS[name]) > 4 else None
        rec = Recorder(R.setup_of(patch) if patch else None, linger, events)
        last = run(rec, script, frames)
        open(os.path.join(OUT, 'sound_%s.bin' % name), 'wb').write(rec.steps)
        kinds = {}
        for e in rec.log:
            kinds[e[0]] = kinds.get(e[0], 0) + 1
        meta = {'run': name, 'patch': patch, 'vars': VARS, 'record': RECORD, 'steps': rec.count,
                'busy': rec.busy0, 'end': rec.end, 'frames': last,
                'calls': sorted(rec.calls), 'events': rec.log}
        json.dump(meta, open(os.path.join(OUT, 'sound_%s.json' % name), 'w'),
                  separators=(',', ':'))
        print('build/ref/sound_%s: %d snimku stroje, %d kroku, %s; volany kod: %s'
              % (name, last, rec.count, ', '.join('%s %d' % kv for kv in sorted(kinds.items())),
                 ' '.join('$%04X' % a for a in sorted(rec.calls)) or '-'))


if __name__ == '__main__':
    main()
