#!/usr/bin/env python3
"""Obraz paměti z kazety bez pulzů proti simulovanému nahrání a proti
kontrolním souborům.

    ./tools/matchimage.py

Akceptace M0 (`MILNIKY.md`). Kontroly, které musí dát **nulu**:

1. `firelib.memory_image()` (ochrana a zavaděč na CPU, bloky TZX místo
   pulzů) proti simulovanému nahrání pulz po pulzu (`build/fire128.bin`
   a `build/fire.bin` z tools/mksnapshot.sh) — celá RAM `$4000`–`$FFFF` na
   vstupu `$EA60`, na 128K (předloha remaku) i 48K.
2. `firelib.code_image()` (jen aritmetika nad blokem FIRE CODE, žádné CPU)
   proti programu `$68B0`–`$FFFF` ze simulovaného nahrání.
3. Program z **kontrolní kazety** distributora (Busy Loader,
   `build/fire_sk.bin`) proti programu z předlohy.

A jedna kontrola, která nulu dát nemůže a místo toho **třídí**:

4. **Snapshot** `sources/snapshot/Fire.z80` (menu po odehrané hře, z jiné
   kopie) proti programu z předlohy. Rozdíly se dělí podle mapy kódu
   (`sources/asm/code.map`, tools/mkasm.py --code-map) na „kód" — bajt leží
   uvnitř instrukce, tedy samomodifikující se operand, nebo jiný program —
   a „stav po hře" — data. Kódové rozdíly se vypíšou všechny.
"""
import os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L   # noqa: E402

CODEMAP = os.path.join(L.ROOT, 'sources', 'asm', 'code.map')


def diff(a, b, base):
    return [base + i for i in range(len(a)) if a[i] != b[i]]


def spans(addrs, gap=1):
    out = []
    for a in addrs:
        if out and a - out[-1][1] <= gap:
            out[-1][1] = a
        else:
            out.append([a, a])
    return out


def code_bytes():
    """{adresa bajtu: adresa instrukce} z mapy kódu."""
    import mkasm
    mem = L.memory64(mkasm.SNAPSHOT)
    starts = sorted(int(l[1:5], 16) for l in open(CODEMAP) if l.startswith('$'))
    seen = mkasm.static_closure(mem, starts)
    out = {}
    for a, n in seen.items():
        for k in range(n):
            out[a + k] = a
    return out, mem


def main():
    checks = fails = 0
    lo = L.CODE_START - 0x4000

    def report(name, d, n):
        nonlocal checks, fails
        checks += n
        fails += len(d)
        print('%-58s %7d kontrol, %d rozdilu' % (name, n, len(d)))
        for s, e in spans(d)[:12]:
            print('    $%04X-$%04X' % (s, e))

    refs = {}
    for machine, name in (('128', 'fire128'), ('48', 'fire')):
        path = os.path.join(L.BUILD, name + '.bin')
        if not os.path.exists(path):
            sys.exit('chybi %s - spust tools/mksnapshot.sh' % path)
        refs[machine] = ref = open(path, 'rb').read()
        mem, r, used = L.memory_image(machine)
        report('1. bez pulzu x simulovane nahrani, %sK, RAM $4000-$FFFF' % machine,
               diff(mem[0x4000:], ref, 0x4000), len(ref))

    code = bytearray(L.code_image())
    report('2. code_image() x simulovane nahrani 48K, $68B0-$FFFF',
           diff(code, refs['48'][lo:], L.CODE_START), len(code))
    code[L.SOUND_FLAG - L.CODE_START] = 0xFF
    report('2. code_image() x simulovane nahrani 128K (($FFFC) = $FF)',
           diff(code, refs['128'][lo:], L.CODE_START), len(code))

    sk = os.path.join(L.BUILD, 'fire_sk.bin')
    if os.path.exists(sk):
        skb = open(sk, 'rb').read()
        report('3. kontrolni kazeta (Busy Loader) x predloha, $68B0-$FFFF',
               diff(skb[lo:], refs['48'][lo:], L.CODE_START), len(code))
        rest = diff(skb[:lo], refs['48'][:lo], 0x4000)
        print('    mimo program ($4000-$68AF, zbytky zavadecu): %d bajtu jinak — nepocita se' % len(rest))

    # 4. snapshot: třídění
    snap = L.ram(L.Z80)
    d = diff(snap[lo:], refs['128'][lo:], L.CODE_START)
    print('\n4. snapshot Fire.z80 x predloha 128K, $68B0-$FFFF: %d B, shodnych %d, jinak %d'
          % (len(code), len(code) - len(d), len(d)))
    if os.path.exists(CODEMAP):
        cb, mem = code_bytes()
        # ★ `$FFFC` je příznak zvuku (snapshot je z režimu 48K), ne instrukce:
        # do mapy kódu ho zatáhl statický průchod přes `JR` na `$FFFF`
        cb.pop(L.SOUND_FLAG, None)
        in_code = [a for a in d if a in cb]
        data = [a for a in d if a not in cb]
        print('   stav po hre (data): %d B v %d usecich' % (len(data), len(spans(data, 4))))
        for s, e in spans(data, 4):
            print('      $%04X-$%04X %4d B' % (s, e, e - s + 1))
        print('   kod (bajt uvnitr instrukce z mapy kodu): %d B' % len(in_code))
        for a in in_code:
            ins = cb[a]
            text = L.disassemble(mem, ins, ins + 1)[0]
            role = 'operand' if a != ins else 'OPERACNI KOD'
            print('      $%04X  kazeta $%02X  snapshot $%02X  %-12s %s'
                  % (a, refs['128'][a - 0x4000], snap[a - 0x4000], role, text[19:]))
    else:
        print('   (chybi %s — tools/mkasm.py --code-map; netridim)' % CODEMAP)

    print('\nmatchimage: %d kontrol, %d rozdilu' % (checks, fails))
    sys.exit(1 if fails else 0)


if __name__ == '__main__':
    main()
