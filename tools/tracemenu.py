#!/usr/bin/env python3
"""Menu originálu přerušení po přerušení: reference pro `tools/matchscreen.mjs`.

    ./tools/mksnapshot.sh && ./tools/tracemenu.py [--frames 600]    # build/ref/menu.*

Pustí originál od vstupu `$EA60` na modelu 128K (`build/fire128.z80`) bez
kláves a **na konci každé obsluhy přerušení menu** (`$EB7C`, `EI` před `RET`)
uloží celou videopaměť. Obsluha `$EB23` (`sources/docs/hw_notes.md`) každý
snímek posune barvy řádku 16, dvakrát posune jeho bitmapu o pixel a každý
čtvrtý snímek vytiskne další znak běžícího textu – obrazovka menu je tedy
funkce **počtu obsluh**, a tak se i měří.

Prvních pár obsluh proběhne dřív, než hlavní program menu dokreslí (logo,
texty); ty se ukládají také, ale `first` říká, od které obsluhy je menu celé
(hlavní program došel na smyčku `$EAD1`).

Výstup:

- `build/ref/menu.bin` – `count` × 6912 B videopaměti, po obsluhách 1…count
- `build/ref/menu.json` – `count`, `first`, fáze čítače `($EF68)` a ukazatel
  textu `($EB91)` po každé obsluze, text originálu od `$7060` (celý, i
  s adresou autora – `build/` je mimo git) pro měření běžícího textu
"""
import argparse, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L                                                # noqa: E402

ISR_END = 0xEB7C        # ★ `EI` na konci obsluhy `$EB23`
MENU_LOOP = 0xEAD1      # ★ smyčka menu: `CALL $028E`
PHASE = 0xEF68          # ★ čítač snímků mezi znaky běžícího textu
POINTER = 0xEB91        # ★ ukazatel do běžícího textu
SCROLL = 0x7060
OUT = os.path.join(L.BUILD, 'ref')


def video(mem):
    """Videopaměť `$4000`–`$5AFF`; paměť 128K SkoolKitu neumí řezy."""
    pages = getattr(mem, 'memory', None)
    if pages is not None:
        return bytes(pages[1][:0x1B00])
    return bytes(mem[0x4000:0x5B00])


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--frames', type=int, default=600, help='kolik obsluh preruseni ulozit')
    args = ap.parse_args()

    sim, snap, ports = L.make_simulator(os.path.join(L.BUILD, 'fire128.z80'))
    r, mem = sim.registers, sim.memory
    if snap.pc != L.ENTRY:
        raise SystemExit('build/fire128.z80 neni na vstupu $%04X' % L.ENTRY)
    start_phase = mem[PHASE]
    run = L.Runner(sim, '128')
    shots = bytearray()
    states = []
    first = None
    in_menu = False
    while len(states) < args.frames:
        pc = r[24]
        if pc == MENU_LOOP:
            in_menu = True
        if pc == ISR_END:
            if in_menu and first is None:
                first = len(states) + 1
            shots += video(mem)
            states.append([mem[PHASE], mem[POINTER] | (mem[POINTER + 1] << 8)])
        run.step()
        if run.steps > 200_000_000:
            raise SystemExit('beh se nedostal na %d obsluh (PC $%04X)' % (args.frames, r[24]))

    end = SCROLL
    while mem[end] != 0x24:
        end += 1
    os.makedirs(OUT, exist_ok=True)
    open(os.path.join(OUT, 'menu.bin'), 'wb').write(shots)
    meta = {'count': len(states), 'first': first, 'startPhase': start_phase,
            'states': states, 'text': bytes(mem[a] for a in range(SCROLL, end)).decode('ascii'),
            'soundFlag': mem[L.SOUND_FLAG]}
    json.dump(meta, open(os.path.join(OUT, 'menu.json'), 'w'), separators=(',', ':'))
    print('build/ref/menu.bin: %d obsluh preruseni, menu cele od obsluhy %s, ($FFFC) $%02X'
          % (len(states), first, mem[L.SOUND_FLAG]))


if __name__ == '__main__':
    main()
