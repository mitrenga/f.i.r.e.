#!/usr/bin/env python3
"""Disassembly F.I.R.E.: obraz paměti → mapa kódu → SkoolKit `.ctl` → `.skool`.

    ./tools/mkasm.py                 # sources/asm/fire.skool z .ctl
    ./tools/mkasm.py --coverage      # sources/asm/coverage.map z běhů RUNS (minuty)
    ./tools/mkasm.py --code-map      # sources/asm/code.map: pokrytí + statický průchod
    ./tools/mkasm.py --ctl-from-map [--force]

Vstupem je **jen** RAM na vstupu do hry `$EA60` z kazety na modelu 128K
(`build/fire128.z80`, tools/mksnapshot.sh): program je tam už posunutý
a odšifrovaný stubem zavaděče. Nikdy surový blok FIRE CODE
(`sources/docs/tape_layout.md`). Disassembly začíná na `$68B0`.

`--coverage` sestaví mapu provedených adres ze skriptovaných běhů `RUNS`
(tools/playtrace.py, 128K) a z celé partie RZX (tools/playrzx.py, 48K). `--code-map` k ní přidá **statický průchod**: od každé
provedené instrukce a od vstupů `ENTRIES` jde po `CALL` / `JP` / `JR` / `DJNZ`
dál, takže zachytí i větve, které běhy neprovedly. Nepřímé skoky (`JP (HL)`,
tabulky) statický průchod nevidí — ty dodává jen pokrytí. Výpis říká, kolik
bajtů programu je doloženě kód.

`sources/asm/fire.ctl` je ručně udržovaný podklad: první podobu vyrobí
`--ctl-from-map` ze SkoolKit `sna2ctl.py`, co je ručně, se dopisuje a **znovu
se negeneruje** (bez `--force` to nástroj odmítne). `fire.skool` se z `.ctl`
dělá vždycky znovu.
"""
import argparse, os, re, subprocess, sys, types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L   # noqa: E402

ORG = L.CODE_START
SNAPSHOT = os.path.join(L.BUILD, 'fire128.z80')
ASM = os.path.join(L.ROOT, 'sources', 'asm')
CTL = os.path.join(ASM, 'fire.ctl')
SKOOL = os.path.join(ASM, 'fire.skool')
COVERAGE = os.path.join(ASM, 'coverage.map')
CODEMAP = os.path.join(ASM, 'code.map')
BIN = os.path.join(L.BUILD, 'fire_code.bin')
SCRIPTS = os.path.join(L.SKOOLKIT, 'skoolkit-10.1.data', 'scripts')

# ★ výchozí klávesy (tabulka `$FB59`, měřeno playtrace): W vlevo, E vpravo,
# T nahoru, R dolů, Y FIRE, SPACE SELECT; v menu R = předefinování, S = zvuk.
# (jméno, skript kláves, snímků)
RUNS = [
    ('menu', '', 1500),
    ('sound', '100:110:S,400:410:S', 800),
    ('redefine', '100:110:R,200:210:Q,300:310:A,400:410:O,500:510:P,600:610:M,700:710:N,900:910:M',
     1400),
    ('idle', '200:210:Y', 6000),
    ('fire', '200:210:Y,' + ','.join('%d:%d:Y' % (a, a + 6) for a in range(300, 9000, 12)), 9000),
    ('fly', '200:210:Y,' + ','.join(
        '%d:%d:%s' % (300 + 40 * i, 335 + 40 * i, 'TRWE'[(i * 7 + i // 3) % 4]) for i in range(210))
        + ',' + ','.join('%d:%d:Y' % (a, a + 5) for a in range(300, 9000, 10))
        + ',' + ','.join('%d:%d:SPACE' % (a, a + 5) for a in range(500, 9000, 333)), 9000),
    ('pause', '200:210:Y,400:420:CAPS,400:420:SPACE,600:610:ENTER,800:820:CAPS,800:820:SPACE,'
              '1000:1010:Q', 1500),
]

# vstupy, které nejsou cílem přímého skoku: start, obsluhy přerušení
ENTRIES = (0xEA60, 0xEB23)

# ★ doložené rutiny (sources/docs/disasm_notes.md); doplňují se ručně do .ctl
NAMES = {
    0x68B0: ('INIT', 'Jednorázová inicializace volaná ze vstupu (§1)'),
    0xC1DB: ('REDEFINE', 'Předefinování kláves z menu (§2)'),
    0xC356: ('AY_PLAY', 'Přehrávač AY, jednou za přerušení při ($FFFC) != 0 (§6)'),
    0xD309: ('BEEP_TUNE', 'Beeperová hudba menu v režimu 48K, blokuje (§6)'),
    0xE942: ('PAUSE', 'Pauza CAPS+SPACE (§3)'),
    0xEA60: ('ENTRY', 'Vstup do hry ze stubu zavaděče: semínko z R, IM 2, menu (§1)'),
    0xEAD1: ('MENU', 'Smyčka menu: S zvuk, R klávesy, FIRE start; HALT (§2)'),
    0xEB06: ('CLICK', 'Cvaknutí beeperem a zpoždění LDIR (§2)'),
    0xEB23: ('ISR_MENU', 'Obsluha přerušení v menu: AY, barvy a běžící text (§2)'),
    0xEB93: ('SET_ISR_MENU', 'Vektor $FFF4 = JP ISR_MENU, běžící text od $7060 (§2)'),
    0xEC3D: ('CLS', 'Smazání hrací plochy a řádku 16 (§2)'),
    0xEC70: ('PRINT', 'Tisk textu s řídicími kódy 0 = pozice, 1 = atribut, $ = konec (§2)'),
    0xECA6: ('START', 'Start hry: životy, skóre, panel (§3)'),
    0xED05: ('MAINLOOP', 'Hlavní smyčka; průchod = 2 snímky (§3)'),
    0xED0E: ('SYNC', 'Čekání na obraz čtením plovoucí sběrnice, port $28FF (§3)'),
    0xF5CF: ('PUTCHAR', 'Tisk znaku vlastním fontem na ($F5CD) (§2)'),
    0xF7F2: ('KEYS', 'Čtení šesti kláves z tabulky $FB59 do ($FB65) (§2)'),
    0xF83D: ('SFX', 'Konec průchodu: vektor $FFF4 = POP HL, RET; zvuk do přerušení (§3, §6)'),
    0xEE1E: ('SFX_AY', 'Totéž v režimu AY: efekt do přehrávače a JR $ do přerušení (§3, §6)'),
    0xF8EA: ('NOISE', 'Šum z R do videopaměti (§5)'),
    0xF913: ('SPRLIST', 'Seznam spritů $FD00 z objektů $FD80 / $FDC0 (§4)'),
    0xFA1C: ('CLEAR', 'Mazání hrací plochy zásobníkem (§4)'),
    0xFA5D: ('STARS', 'Hvězdy z tabulky $FF08 (§4)'),
    0xFA88: ('DRAW', 'Kreslení spritů 24x16 a 16x8 zásobníkem, OR (§4)'),
    0xFB3A: ('RANDOM', 'Generátor: čítač ($FB37) + bajty ROM přes ukazatel ($FB38) (§5)'),
}


def run(script, *args, out=None):
    env = dict(os.environ, PYTHONPATH=L.SKOOLKIT)
    res = subprocess.run([sys.executable, os.path.join(SCRIPTS, script), *args],
                         env=env, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL,
                         check=True)
    if out:
        open(out, 'wb').write(res.stdout)
    return res.stdout


def read_map(path):
    return {int(l[1:5], 16) for l in open(path) if l.startswith('$')}


def coverage():
    """Provedené adresy ze všech běhů RUNS."""
    import contextlib, io
    import playtrace
    addrs = set()
    for name, script, frames in RUNS:
        path = os.path.join(L.BUILD, 'coverage', name + '.map')
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with contextlib.redirect_stdout(io.StringIO()):
            playtrace.run(SNAPSHOT, frames, os.path.dirname(path), path,
                          playtrace.parse_script(script), (), None)
        got = read_map(path)
        print('  %-9s %5d snimku, %5d adres, novych %d' % (name, frames, len(got), len(got - addrs)))
        addrs |= got
    # celá partie z nahrávky RZX (48K, tools/playrzx.py)
    import playrzx
    if os.path.exists(playrzx.RZX):
        path = os.path.join(L.BUILD, 'coverage', 'rzx.map')
        playrzx.play(out=os.path.dirname(path), every=0, map_path=path)
        got = read_map(path)
        print('  %-9s %5s snimku, %5d adres, novych %d' % ('rzx', 'vse', len(got), len(got - addrs)))
        addrs |= got
    open(COVERAGE, 'w').write(''.join('$%04X\n' % a for a in sorted(addrs)))
    print('zapsano %s (%d adres, ROM %d)' % (
        COVERAGE, len(addrs), sum(1 for a in addrs if a < 0x4000)))


def static_closure(mem, starts):
    """{adresa instrukce: délka} — statický průchod od `starts`."""
    L.skoolkit_path()
    from skoolkit.disassembler import Disassembler

    class Instr:
        def __init__(self, address, operation, data):
            self.address, self.operation, self.bytes = address, operation, data
            self.variant = 0

    cfg = types.SimpleNamespace(asm_hex=True, asm_lower=False, defb_size=8, defm_size=66,
                                defw_size=1, handle_rst=False, imaker=Instr, opcodes='',
                                wrap=False)
    dis = Disassembler(list(mem), cfg)
    seen, todo = {}, list(starts)
    while todo:
        a = todo.pop()
        while a not in seen and ORG <= a < 0x10000:
            i = dis.disassemble(a, min(a + 4, 0x10000), 'h')[0]
            op = i.operation
            seen[a] = len(i.bytes)
            m = re.search(r'\$([0-9A-F]{4})$', op)
            if m and op.startswith(('CALL', 'JP ', 'JR ', 'DJNZ')):
                todo.append(int(m.group(1), 16))
            if op in ('RET', 'RETI', 'RETN') or op.startswith('JP (') \
                    or (op.startswith(('JP ', 'JR ')) and ',' not in op):
                break
            a += len(i.bytes)
    return seen


def code_map():
    mem = L.memory64(SNAPSHOT)
    cov = {a for a in read_map(COVERAGE) if a >= ORG}
    seen = static_closure(mem, sorted(cov) + list(ENTRIES))
    code = bytearray(0x10000)
    for a, n in seen.items():
        for k in range(n):
            code[a + k] = 1
    open(CODEMAP, 'w').write(''.join('$%04X\n' % a for a in sorted(seen)))
    covered = sum(seen[a] for a in cov if a in seen)
    total = 0x10000 - ORG
    print('zapsano %s: %d instrukci, %d B kodu z %d B programu ($%04X-$FFFF) = %.1f %%'
          % (CODEMAP, len(seen), sum(code), total, ORG, 100.0 * sum(code) / total))
    print('  z toho provedeno v bezich: %d instrukci, %d B' % (len(cov), covered))
    # souvislé úseky kódu a dat
    spans, a = [], ORG
    while a < 0x10000:
        b = a
        while b < 0x10000 and code[b] == code[a]:
            b += 1
        spans.append((a, b - 1, code[a]))
        a = b
    big = [(s, e, c) for s, e, c in spans if e - s + 1 >= 256]
    print('  useky >= 256 B:')
    for s, e, c in big:
        print('    $%04X-$%04X %6d B  %s' % (s, e, e - s + 1, 'kod' if c else 'data / neprovedeno'))
    return seen


def ctl_from_map(force):
    if os.path.exists(CTL) and not force:
        raise SystemExit('%s uz existuje a je rucne udrzovany – --force ho prepise' % CTL)
    raw = run('sna2ctl.py', '-h', '-o', '0x%04X' % ORG, '-m', CODEMAP, BIN).decode()
    head = ['; F.I.R.E. (Fuxoft 1988) – disassembly RAM $68B0-$FFFF na vstupu do hry',
            '; $EA60 (build/fire128.z80, tools/mksnapshot.sh). Prvni podoba z mapy kodu',
            '; (tools/mkasm.py --ctl-from-map), dal rucne.']
    out, named = [], set()
    for l in raw.splitlines():
        if not l.strip():
            continue
        p = l.split()
        if len(p) >= 2 and p[0] in 'bcgistuw' and p[1].startswith('$'):
            a = int(p[1][1:], 16)
            if a in NAMES and a not in named:
                name, text = NAMES[a]
                out.append('@ $%04X label=%s' % (a, name))
                l = '%s $%04X %s' % (p[0], a, text)
                named.add(a)
        out.append(l)
    for a in sorted(set(NAMES) - named):      # jména uvnitř bloků: jen štítek
        out.append('@ $%04X label=%s' % (a, NAMES[a][0]))
    open(CTL, 'w').write('\n'.join(head + out) + '\n')
    print('zapsano %s (%d radku)' % (CTL, len(head + out)))


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--coverage', action='store_true')
    ap.add_argument('--code-map', action='store_true')
    ap.add_argument('--ctl-from-map', action='store_true')
    ap.add_argument('--force', action='store_true')
    args = ap.parse_args()
    if not os.path.isfile(SNAPSHOT):
        sys.exit('chybi build/fire128.z80 - spust tools/mksnapshot.sh')
    os.makedirs(ASM, exist_ok=True)
    if args.coverage:
        coverage()
        return
    if args.code_map:
        code_map()
        return
    # obraz od ORG, aby sna2skool znal adresy (soubor .bin se čte od -o)
    open(BIN, 'wb').write(L.ram(SNAPSHOT)[ORG - 0x4000:])
    if args.ctl_from_map:
        ctl_from_map(args.force)
    run('sna2skool.py', '-H', '-o', '0x%04X' % ORG, '-c', CTL, BIN, out=SKOOL)
    n = sum(1 for _ in open(SKOOL))
    print('zapsano %s (%d radku)' % (SKOOL, n))


if __name__ == '__main__':
    main()
