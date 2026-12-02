#!/usr/bin/env python3
"""Zavaděč ARNOLD krok po kroku: reference pro `tools/matchtape.mjs`.

    ./tools/mksnapshot.sh && ./tools/traceloader.py      # build/ref/loader.* (≈ 1 min)

Nahrání je bez pulzů jako `firelib.memory_image()` (ochrana a zavaděč běží
na CPU SkoolKitu od `USR`), ale **háček odpočtu běží doopravdy**: na vstupu
`LD-BYTES` (`$FC8A`) se pro každý blok provede kód `$FCD3` (C' = `($FC1A)`,
čítač `($FC1F)`) a pak `$FD3B` → `$FD23` tolikrát, kolikrát ho rutina zavolá
– **dvakrát na bit, 16× na bajt**, pro flag, data i součet
(`sources/docs/tape_layout.md` §4). Po každém volání se zaznamená stav
odpočtu `$FC16`–`$FC1F` a čtyři buňky levého horního rohu s atributy.

Dál se zaznamená:

- `page`: stránka `$FC00`–`$FCFF` na vstupu `LD-BYTES` prvního bloku (font
  číslic, stav) a u každého bloku hlavička, kterou zavaděč nechal na `$FC21`
- `writes`: **pořadí zápisů do videopaměti** při rozbalení obrázku (rutina
  na začátku bloku `SCREEN`, `LD (DE),A` na `$6FAE` a `$6FC8`)
- obrazovky `build/ref/loader_*.scr`: `presents` (nápis `FUXOFT PRESENTS...`
  před prvním blokem), `picture` (po rozbalení obrázku, `$FF22`), `end`
  (čekání stubu na klávesu `$5B0B`)

Kontrola na místě: `end` a stav odpočtu proti **simulovanému nahrání pulz po
pulzu** (`build/atkey128.z80`) – tím je doložené, že počet volání háčku na
blok je správně.
"""
import base64, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L                                                # noqa: E402

SYNC_DONE = 0xFCD3      # ★ po synchronizaci: EXX / C' = ($FC1A) / ($FC1F) = C' / EXX
SYNC_END = 0xFCDC
HOOK = 0xFD3B           # ★ háček mezi hranami
EDGE = 0xFD23           # ★ kam háček skáče: čekání na hranu
STATE = (0xFC16, 0xFC20)
AFTER_SCREEN = 0xFF22   # ★ návrat z rutiny obrázku
PICTURE_WRITES = (0x6FAE, 0x6FC8)   # ★ `LD (DE),A` rozbalovače v bloku SCREEN
CELLS = [(line << 8) | col for col in range(4) for line in range(8)] + [0x1800 + c for c in range(4)]
OUT = os.path.join(L.BUILD, 'ref')


def video(mem):
    pages = getattr(mem, 'memory', None)
    if pages is not None:
        return bytes(pages[1][:0x1B00])
    return bytes(mem[0x4000:0x5B00])


def main():
    rec = {'blocks': [], 'writes': []}
    screens = {}

    def run_to(sim, start, stop):
        r = sim.registers
        r[24] = start
        n = 0
        while r[24] != stop:
            sim.run()
            n += 1
            if n > 5000:
                raise SystemExit('kod od $%04X nedosel na $%04X (PC $%04X)' % (start, stop, r[24]))

    def before_block(sim, n, blk):
        r, mem = sim.registers, sim.memory
        saved = list(r)
        if 'page' not in rec:
            rec['page'] = base64.b64encode(bytes(mem[a] for a in range(0xFC00, 0xFD00))).decode()
            screens['presents'] = video(mem)
        run_to(sim, SYNC_DONE, SYNC_END)
        calls = 16 * len(blk['raw'])
        counts = bytearray()
        changes = []
        last = None
        for k in range(calls):
            run_to(sim, HOOK, EDGE)
            state = bytes(mem[a] for a in range(*STATE))
            cells = bytes(mem[0x4000 + o] for o in CELLS)
            counts.append(state[9])
            now = (state[:9], cells)
            if now != last:
                changes.append([k + 1, state[:9].hex(), cells.hex()])
                last = now
        rec['blocks'].append({
            'block': n + 1, 'flag': blk['flag'], 'bytes': len(blk['raw']), 'calls': calls,
            'header': bytes(mem[a] for a in range(0xFC21, 0xFC32)).hex(),
            'counts': base64.b64encode(bytes(counts)).decode(),
            'changes': changes})
        for i, v in enumerate(saved):
            r[i] = v

    def on_step(sim):
        r = sim.registers
        pc = r[24]
        if pc in PICTURE_WRITES:
            rec['writes'].append([(r[4] << 8 | r[5]) - 0x4000, r[0]])
        elif pc == AFTER_SCREEN and 'picture' not in screens:
            screens['picture'] = video(sim.memory)

    mem, r, used = L.memory_image('128', stop=L.STUB_KEY, before_block=before_block,
                                  on_step=on_step)
    screens['end'] = bytes(mem[0x4000:0x5B00])
    rec['endState'] = bytes(mem[STATE[0]:STATE[1]]).hex()

    os.makedirs(OUT, exist_ok=True)
    for name, scr in screens.items():
        open(os.path.join(OUT, 'loader_%s.scr' % name), 'wb').write(scr)
    json.dump(rec, open(os.path.join(OUT, 'loader.json'), 'w'), separators=(',', ':'))
    for b in rec['blocks']:
        print('blok %d  flag $%02X  %6d B  %7d volani hacku  %6d zmen'
              % (b['block'], b['flag'], b['bytes'], b['calls'], len(b['changes'])))
    print('rozbaleni obrazku: %d zapisu do videopameti' % len(rec['writes']))

    # the same moment of the load simulated pulse by pulse
    path = os.path.join(L.BUILD, 'atkey128.z80')
    if not os.path.exists(path):
        print('chybi %s (tools/mksnapshot.sh) - konec nahrani neporovnan' % path)
        return 1
    ram = L.ram(path)
    diffs = sum(1 for i in range(6912) if ram[i] != screens['end'][i])
    state = ram[STATE[0] - 0x4000:STATE[1] - 0x4000]
    sdiffs = sum(1 for i in range(len(state)) if state[i] != mem[STATE[0] + i])
    print('konec nahrani proti simulovanemu nahrani pulz po pulzu (build/atkey128.z80): '
          'obrazovka %d kontrol, %d rozdilu; stav odpoctu %d kontrol, %d rozdilu'
          % (6912, diffs, len(state), sdiffs))
    return 1 if diffs or sdiffs else 0


if __name__ == '__main__':
    sys.exit(main())
