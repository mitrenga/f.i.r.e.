#!/usr/bin/env python3
"""Kreslicí rutina originálu kus po kusu: reference pro `tools/matchsprites.mjs`.

    ./tools/mksnapshot.sh && ./tools/tracesprites.py      # build/ref/sprites.{bin,json}

Nad pamětí hry (`build/fire128.z80`) volá v simulátoru **rutiny originálu**
`$F913` (objekty `$FD80` / `$FDC0` → seznam `$FD00`) a `$FA88` (kreslení)
pro předepsané objekty na smazanou obrazovku a ukládá bitmapu (`$4000`–
`$57FF`, 6144 B). Případy:

- **každý kus každého spritu**: 82 velkých × 4 a 7 malých × 4 (čtvrtý kus
  vybírají dva dolní bity sloupce)
- **okraje**: vybrané sprity na mřížce linek a sloupců včetně těch, kde
  rutina přetéká – linky 56–63 (spodek plochy), 64–127 (adresa 0, kreslí se
  do ROM), 120–127 (tabulka adres se přetočí na začátek) a sloupce 0–3
  a 112–127 (`INC E` přes okraj řádku)
- **víc objektů naráz** (plný seznam: 10 velkých a 10 malých přes sebe, `OR`)

Běžná hra těmi okraji prochází jen zčásti; tady jsou všechny, takže převod
(`app/playfieldRenderer.js`) je doložený i tam, kam záznamy her nedošly.
"""
import json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L                                                # noqa: E402

OUT = os.path.join(L.BUILD, 'ref')
LIST, DRAW = 0xF913, 0xFA88     # ★ seznam spritů, kreslení
BIG_OBJECTS, SMALL_OBJECTS = 0xFD80, 0xFDC0
BIG_COUNT, SMALL_COUNT = 82, 7
STOP = 0x5B00                   # návratová adresa volání (nic se tam neprovede)
STACK = 0x5BFE

EDGE_ROWS = [0, 1] + list(range(54, 66)) + [100] + list(range(118, 128))
EDGE_COLS = list(range(0, 5)) + list(range(110, 128))


def cases():
    out = []
    for n in range(1, BIG_COUNT + 1):
        for s in range(4):
            out.append(([[n, 20, 40 + s]], []))
    for n in range(1, SMALL_COUNT + 1):
        for s in range(4):
            out.append(([], [[n, 20, 40 + s]]))
    for n in (1, 12, 50):
        for row in EDGE_ROWS:
            for col in EDGE_COLS:
                out.append(([[n, row, col]], []))
    for n in (1, 7):
        for row in EDGE_ROWS:
            for col in EDGE_COLS:
                out.append(([], [[n, row, col]]))
    # plný seznam, objekty přes sebe
    for k in range(8):
        big = [[1 + (k * 11 + i * 7) % BIG_COUNT, 4 + (i * 5 + k) % 52, 6 + (i * 9 + k * 3) % 100]
               for i in range(10)]
        small = [[1 + (k + i) % SMALL_COUNT, 6 + (i * 5 + k) % 50, 8 + (i * 9 + k * 3) % 100]
                 for i in range(10)]
        out.append((big, small))
    return out


def call(sim, address):
    r, mem = sim.registers, sim.memory
    r[12] = STACK
    mem[STACK], mem[STACK + 1] = STOP & 0xFF, STOP >> 8
    sim.run(address, STOP)


def main():
    sim, snap, ports = L.make_simulator(os.path.join(L.BUILD, 'fire128.z80'))
    mem = sim.memory
    sim.registers[26] = 0           # DI
    shots = bytearray()
    todo = cases()
    for big, small in todo:
        for a in range(0x4000, 0x5800):
            mem[a] = 0
        a = BIG_OBJECTS
        for obj in big:
            mem[a], mem[a + 1], mem[a + 2] = obj
            a += 3
        mem[a] = 0
        a = SMALL_OBJECTS
        for obj in small:
            mem[a], mem[a + 1], mem[a + 2] = obj
            a += 3
        mem[a] = 0
        call(sim, LIST)
        call(sim, DRAW)
        shots += bytes(mem[a] for a in range(0x4000, 0x5800))
    os.makedirs(OUT, exist_ok=True)
    open(os.path.join(OUT, 'sprites.bin'), 'wb').write(shots)
    json.dump({'count': len(todo), 'cases': todo}, open(os.path.join(OUT, 'sprites.json'), 'w'),
              separators=(',', ':'))
    print('build/ref/sprites.bin: %d pripadu x 6144 B' % len(todo))


if __name__ == '__main__':
    main()
