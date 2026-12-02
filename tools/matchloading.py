#!/usr/bin/env python3
"""Úvodní obrázek: kazeta × simulátor × druhá kazeta.

    ./tools/matchloading.py [--write]

Obrázek je na kazetě v bloku `SCREEN` (4940 B na `$6EBE`) **zabalený
a bitově invertovaný**; zavaděč blok po nahrání přes `CPL` obrátí a zavolá
rutinu na jeho začátku, která obrázek rozbalí do videopaměti
(`sources/docs/tape_layout.md`). Tady se bere videopaměť ve chvíli, kdy se
rutina vrátí do zavaděče (`$FF22`), z běhu bez pulzů
(`firelib.memory_image`) — tedy **bez odpočtu**, který zavaděč kreslí přes
levý horní roh.

`--write` ho uloží jako `sources/media/screens/loading_screen.scr` + `.png`.
Kontroly:

1. uložený `.scr` proti obrázku z kazety (6912 B),
2. obrázek proti videopaměti **kontrolní kazety** (Busy Loader, bez odpočtu)
   na čekání na klávesu `build/atkey_sk.z80` mimo čtyři atributy rohu, které
   stub zhasíná (6908 B),
3. obrázek proti videopaměti **simulovaného nahrání předlohy** pulz po pulzu
   `build/atkey.z80` mimo čtyři buňky odpočtu (6876 B); těch 36 B (32 bitmapy
   + 4 atributy, které stub před čekáním zhasne) se vypíše zvlášť,
4. totéž na 128K (`build/atkey128.z80`).
"""
import argparse, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L   # noqa: E402
sys.path.insert(0, L.RETRO)
from scr2png import scr_to_rgb, write_png   # noqa: E402

AFTER_SCREEN = 0xFF22        # ★ návrat z rutiny obrázku do zavaděče
SCR = os.path.join(L.ROOT, 'sources', 'media', 'screens', 'loading_screen.scr')
# ★ odpočet: sloupce 0–3 znakového řádku 0 a jejich atributy
# ★ stub na `$5B00` před čekáním na klávesu zhasne atributy `$5800`–`$5803`
# (schová odpočet) — na obou kazetách, stub je týž
CORNER = {6144 + c for c in range(4)}
COUNTER = {(line << 8) | col for line in range(8) for col in range(4)} | {6144 + c for c in range(4)}


def picture(machine='48'):
    mem, r, used = L.memory_image(machine, stop=AFTER_SCREEN)
    return bytes(mem[0x4000:0x5B00])


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--write', action='store_true')
    args = ap.parse_args()
    pic = picture()
    if args.write:
        os.makedirs(os.path.dirname(SCR), exist_ok=True)
        open(SCR, 'wb').write(pic)
        write_png(SCR[:-4] + '.png', scr_to_rgb(pic), 256, 2)
        print('zapsano %s + .png' % SCR)
    checks = fails = 0

    def report(name, a, b, skip=()):
        nonlocal checks, fails
        d = [i for i in range(6912) if i not in skip and a[i] != b[i]]
        checks += 6912 - len(skip)
        fails += len(d)
        print('%-62s %5d kontrol, %d rozdilu' % (name, 6912 - len(skip), len(d)))
        return d

    if os.path.exists(SCR):
        report('1. loading_screen.scr x obrazek z kazety', open(SCR, 'rb').read(), pic)
    else:
        print('1. chybi %s (--write)' % SCR)
    for n, (name, path, skip) in enumerate((
            ('kontrolni kazeta mimo 4 atributy rohu', 'atkey_sk.z80', CORNER),
            ('simulovane nahrani predlohy 48K mimo odpocet', 'atkey.z80', COUNTER),
            ('simulovane nahrani predlohy 128K mimo odpocet', 'atkey128.z80', COUNTER)), 2):
        p = os.path.join(L.BUILD, path)
        if not os.path.exists(p):
            print('%d. chybi %s (tools/mksnapshot.sh)' % (n, p))
            continue
        video = L.ram(p)[:6912]
        report('%d. obrazek x %s' % (n, name), pic, video, skip)
        if skip:
            c = sum(1 for i in skip if pic[i] != video[i])
            print('    ve vynechanych bunkach jinak %d z %d B (odpocet zavadece, zhasnute atributy)'
                  % (c, len(skip)))
    if picture('128') != pic:
        fails += 1
        print('obrazek na 128K se lisi od 48K!')
    print('\nmatchloading: %d kontrol, %d rozdilu' % (checks, fails))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
