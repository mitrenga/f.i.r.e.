#!/usr/bin/env python3
"""Z programu vytáhne data přehrávače AY: `data/music.json`.

    ./tools/mksnapshot.sh && ./tools/dumpmusic.py [data/music.json] [--list]

Vstup je paměť na vstupu do hry `$EA60` z kazety na 128K
(`build/fire128.bin`). Co se bere (`sources/docs/disasm_notes.md` §6):

- **proměnné přehrávače** `$C3E6`–`$C49B` tak, jak jsou na kazetě: stín
  14 registrů, šum, ukazatele zásobníků, zásobníky tří kanálů a tři kanály
  po 20 B
- **tabulka period** `$C49C` (84 slov)
- **hlavičky skladeb** – hraná `$C835` a tabulka `$C83B` po šesti bajtech
  (tři ukazatele stop): 0–10 efekty hry (`$EE37`: číslo efektu `AND $0F`),
  12 hudba menu (`$EA86`: `$C883`), 13 hudba konce hry (`$E7F7`: `$C889`)
- **stopy, obálky hlasitosti a ozdoby** – až po `$D308`; od `$D309` je kód
  beeperové hudby 48K, která se nepřevádí

Ukazatele míří do paměti originálu, takže data jdou ven jako **jeden úsek
bajtů s adresou začátku** a `app/ayPlayer.js` je čte adresami originálu.
Kód přehrávače `$C544`–`$C834` v úseku leží mezi proměnnými a hlavičkami;
v datech je **vynulovaný** – remake má jeho převod. Že úsek stačí, hlídá
`tools/matchsound.mjs` (čtení mimo úsek je rozdíl).

- **začátek ROM** `$0000`–`$0018` (`rom`): ★ `$C359` nuluje ukazatel ozdoby
  každého kanálu a stopa, která si žádnou nenastaví, ohýbá tón bajty od
  adresy 0 – bajty ROM Spectra. Kam až přehrávač dočte, je změřeno
  (`tools/matchsound.mjs` pustí každou hlavičku samu s celou ROM, vypíše nejvyšší čtenou
  adresu a porovná ji s daty). Bere se ROM, kterou vidí hra na 128K (`build/ref/rules_rom128.bin`
  z `tools/tracerules.py`).

K tomu `busy`: bajt `($FFFD)` na vstupu do hry – příznak „efekt hraje",
který nuluje stopa efektu (`$C8BE`).

`--list` vypíše hlavičky.
"""
import argparse, base64, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L                                                # noqa: E402

BASE, END = 0xC3E6, 0xD308
CODE = (0xC544, 0xC834)         # převedeno v app/ayPlayer.js
PLAYING, HEADERS = 0xC835, 0xC83B
MENU, OVER = 0xC883, 0xC889     # ★ `$EA86`, `$E7F7`
BUSY = 0xFFFD                   # ★ `$EE4C`, `$C8BF`
ROM_TOP = 0x0018                # změřeno: tools/matchsound.mjs (každá hlavička sama)


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('out', nargs='?', default=os.path.join(L.ROOT, 'data', 'music.json'))
    ap.add_argument('--list', action='store_true')
    args = ap.parse_args()
    path = os.path.join(L.BUILD, 'fire128.bin')
    if not os.path.exists(path):
        raise SystemExit('chybi %s (tools/mksnapshot.sh)' % path)
    mem = bytes(0x4000) + open(path, 'rb').read()
    rom_path = os.path.join(L.BUILD, 'ref', 'rules_rom128.bin')
    if not os.path.exists(rom_path):
        raise SystemExit('chybi %s (tools/tracerules.py)' % rom_path)
    rom = open(rom_path, 'rb').read()[:ROM_TOP + 1]
    word = lambda a: mem[a] | (mem[a + 1] << 8)
    count = (MENU - HEADERS) // 6 + 2
    if args.list:
        for i in range(count):
            a = HEADERS + 6 * i
            print('%2d  $%04X  %s' % (i, a, ' '.join('$%04X' % word(a + 2 * j) for j in range(3))))
        return
    data = bytearray(mem[BASE:END + 1])
    for a in range(CODE[0], CODE[1] + 1):
        data[a - BASE] = 0
    out = {'base': BASE, 'headers': HEADERS, 'count': count,
           'menu': (MENU - HEADERS) // 6, 'over': (OVER - HEADERS) // 6,
           'busy': mem[BUSY], 'rom': base64.b64encode(rom).decode('ascii'), 'bytes': base64.b64encode(bytes(data)).decode('ascii')}
    json.dump(out, open(args.out, 'w'), separators=(',', ':'))
    print('%s: $%04X-$%04X, %d B, %d hlavicek, ($FFFD) = $%02X, ROM $0000-$%04X: %s'
          % (os.path.relpath(args.out, L.ROOT), BASE, END, len(data), count, mem[BUSY], ROM_TOP,
             ' '.join('%02X' % b for b in rom)))


if __name__ == '__main__':
    main()
