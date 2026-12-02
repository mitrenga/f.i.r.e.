#!/usr/bin/env python3
"""Z programu vytáhne sprity hry: `data/sprites.json`.

    ./tools/mksnapshot.sh && ./tools/dumpsprites.py [data/sprites.json]

Vstup je paměť na vstupu do hry `$EA60` z kazety na 128K
(`build/fire128.bin`). Co se bere (`sources/docs/disasm_notes.md` §4):

- **velké sprity** 24×16 od `$81C0` (★ `$F951`: `LD DE,$81C0`): kus má 48 B,
  sprite čtyři kusy (192 B). ★ Adresa kusu je
  `$81C0 + 48 × (4 × (číslo − 1) + (sloupec AND 3))` – čtvrtý kus tedy
  vybírají **dva dolní bity sloupce**. U většiny spritů jsou to kopie
  předsunuté o 0, 2, 4 a 6 pixelů, ale ne u všech: některé mají v kusech
  jinou kresbu (animace vázaná na polohu, části velkých objektů). Proto se
  berou **všechny čtyři kusy tak, jak leží v paměti**, nic se nedopočítává.
- **malé sprity** 16×8 od `$8000` (★ `$F9C3`: `LD HL,$8000`): kus 16 B,
  sprite čtyři kusy (64 B), adresa `$8000 + 16 × (4 × (číslo − 1) +
  (sloupec AND 3))`.

Bajty kusu jsou v pořadí, v jakém je kreslicí rutina `$FA88` bere ze
zásobníku (`POP HL`) – „hadem": velký kus po šesti bajtech na dvě linky
(vlevo, uprostřed, vpravo, o linku níž vpravo, uprostřed, vlevo), malý po
čtyřech (vlevo, vpravo, o linku níž vpravo, vlevo). Pořadí se nemění;
rozplétá ho až `app/playfieldRenderer.js`, stejně jako rutina originálu.

★ Kolik spritů je: velkých **82** (`$81C0`–`$BF3F`) – nejvyšší číslo
v tabulce druhů nepřátel (`($D9A0)`, 72 druhů) je `$52`, loď má 1–6, výbuch
`$1E`–`$22`; za nimi je do `$C0BF` už něco jiného (nuly, pak data, od
`$C0C0` jména kláves). Malých **7** (`$8000`–`$81BF`, hned za nimi velké).
Že hra nic jiného nekreslí, hlídá `tools/tracegame.py` (čísla spritů všech
záznamů) a `tools/matchsprites.mjs`.
"""
import argparse, base64, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L                                                # noqa: E402

BIG = 0x81C0            # ★ `$F951`
BIG_PIECE = 48
BIG_COUNT = 82
SMALL = 0x8000          # ★ `$F9C3`
SMALL_PIECE = 16
SMALL_COUNT = 7
TYPES = 0xD9A0          # ★ `$EFEE`: ukazatel na tabulku druhů nepřátel


def memory():
    path = os.path.join(L.BUILD, 'fire128.bin')
    if not os.path.exists(path):
        raise SystemExit('chybi %s (tools/mksnapshot.sh)' % path)
    return L.rom48() + open(path, 'rb').read()


def type_sprites(mem):
    """Čísla spritů z tabulky druhů nepřátel: (poslední, první) kus animace."""
    table = mem[TYPES] | (mem[TYPES + 1] << 8)
    a, first, used = table, 0xFFFF, set()
    while a < first:
        p = mem[a] | (mem[a + 1] << 8)
        first = min(first, p)
        used.update((mem[p], mem[p + 1]))
        a += 2
    return (a - table) // 2, used


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('dst', nargs='?', default=os.path.join(L.ROOT, 'data', 'sprites.json'))
    args = ap.parse_args()
    mem = memory()

    if SMALL + SMALL_COUNT * 4 * SMALL_PIECE != BIG:
        raise SystemExit('male sprity nekonci tam, kde zacinaji velke')
    types, used = type_sprites(mem)
    if max(used) > BIG_COUNT:
        raise SystemExit('tabulka druhu ma sprite %d, beru jen %d' % (max(used), BIG_COUNT))

    big = mem[BIG:BIG + BIG_COUNT * 4 * BIG_PIECE]
    small = mem[SMALL:SMALL + SMALL_COUNT * 4 * SMALL_PIECE]
    result = {
        'big': {'count': BIG_COUNT, 'pieces': 4, 'pieceBytes': BIG_PIECE,
                'bytes': base64.b64encode(big).decode('ascii')},
        'small': {'count': SMALL_COUNT, 'pieces': 4, 'pieceBytes': SMALL_PIECE,
                  'bytes': base64.b64encode(small).decode('ascii')},
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.dst)), exist_ok=True)
    with open(args.dst, 'w') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    print('velke  $%04X-$%04X  %d spritu 24x16 po 4 kusech (%d B)'
          % (BIG, BIG + len(big) - 1, BIG_COUNT, len(big)))
    print('male   $%04X-$%04X  %d spritu 16x8 po 4 kusech (%d B)'
          % (SMALL, SMALL + len(small) - 1, SMALL_COUNT, len(small)))
    print('tabulka druhu: %d druhu, nejvyssi sprite %d' % (types, max(used)))
    print('-> %s' % args.dst)


if __name__ == '__main__':
    main()
