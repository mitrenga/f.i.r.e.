#!/usr/bin/env python3
"""Z programu vytáhne data pravidel: `data/levels.json`.

    ./tools/mksnapshot.sh && ./tools/dumplevels.py [data/levels.json] [--list]

Vstup je paměť na vstupu do hry `$EA60` z kazety na 128K
(`build/fire128.bin`). Co se bere (`sources/docs/disasm_notes.md` §11):

- **tabulka druhů nepřátel** – ukazatel `($D9A0)` (★ `$EFEE`), 72 slov na
  záznamy druhů: první a poslední sprite animace, perioda, body (slovo;
  `$FFFF` = nezničitelný) a za nimi **dráha**
- **dráhy** – trojice (krok linky, krok sloupce, počet průchodů) a příkazy
  `$80` skok, `$81` střela, `$82` efekt, `$83` zápis do záznamu nepřítele
- **skript úrovní** – ukazatel `($D9A2)` (★ `$ECB2`): trojice (druh, linka,
  sloupec) = nový nepřítel, `00 n` = čekej n průchodů, `$FF n` efekt,
  `$FD adr` skok, `$FC adr` boss (po něm skript pokračuje od `adr`)

Ukazatele míří do paměti originálu, takže data jdou ven jako **jeden úsek
bajtů s adresou začátku** a worker je čte adresami originálu
(`app/gameWorker.js`) – dráhy se sdílejí a skáčou do sebe, rozplétat je by
znamenalo je přepsat. Úsek je od tabulky druhů po poslední bajt, na který
skript a dráhy dosáhnou průchodem po skocích; že nic nechybí, hlídá
`tools/matchrules.mjs` (čtení mimo úsek je rozdíl).

K tomu operandy z kódu: zásahů na bosse (`$EFA2`: `LD A,$64`) a body za něj
(`$F286`: `LD HL,$1388`).

`--list` vypíše skript úrovní a druhy čitelně.
"""
import argparse, base64, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L                                                # noqa: E402

TYPES = 0xD9A0          # ★ `$EFEE`: LD DE,($D9A0)
SCRIPT = 0xD9A2         # ★ `$ECB2`: LD HL,($D9A2)
BOSS_HITS = 0xEFA2      # ★ LD A,$64
BOSS_SCORE = 0xF286     # ★ LD HL,$1388


def memory():
    path = os.path.join(L.BUILD, 'fire128.bin')
    if not os.path.exists(path):
        raise SystemExit('chybi %s (tools/mksnapshot.sh)' % path)
    return L.rom48() + open(path, 'rb').read()


def word(mem, a):
    return mem[a] | (mem[a + 1] << 8)


def walk_script(mem, start):
    """Skript úrovní po skocích: položky, druhy, začátky úrovní."""
    used, items, kinds, levels = set(), [], set(), [start]
    seen, todo = set(), [start]
    while todo:
        a = todo.pop()
        while a not in seen:
            seen.add(a)
            c = mem[a]
            if c == 0x00:
                items.append((a, 'wait', mem[a + 1]))
                used.update((a, a + 1))
                a += 2
            elif c == 0xFF:
                items.append((a, 'effect', mem[a + 1]))
                used.update((a, a + 1))
                a += 2
            elif c == 0xFD:
                items.append((a, 'jump', word(mem, a + 1)))
                used.update((a, a + 1, a + 2))
                a = word(mem, a + 1)
            elif c == 0xFC:
                target = word(mem, a + 1)
                items.append((a, 'boss', target))
                used.update((a, a + 1, a + 2))
                if target not in levels:
                    levels.append(target)
                todo.append(target)
                a += 3
            else:
                items.append((a, 'enemy', c, mem[a + 1], mem[a + 2]))
                kinds.add(c)
                used.update((a, a + 1, a + 2))
                a += 3
    return sorted(items), kinds, levels, used


def walk_path(mem, start, limit):
    """Dráha po skocích – jen po první návrat na už viděnou adresu, nebo
    po `limit` (dráhy nemají konec: nepřítel dřív opustí obraz)."""
    used, cmds, a, seen = set(), [], start, set()
    while a not in seen and a < limit:
        seen.add(a)
        c = mem[a]
        if c == 0x80:
            cmds.append('skok $%04X' % word(mem, a + 1))
            used.update((a, a + 1, a + 2))
            a = word(mem, a + 1)
        elif c == 0x82:
            cmds.append('efekt $%02X' % mem[a + 1])
            used.update((a, a + 1))
            a += 2
        elif c == 0x83:
            cmds.append('[%d]=$%02X' % (mem[a + 1], mem[a + 2]))
            used.update((a, a + 1, a + 2))
            a += 3
        elif c == 0x81:
            cmds.append('strela %d' % mem[a + 1])
            used.update((a, a + 1, a + 2, a + 3))
            a += 4
        else:
            cmds.append('(%d,%d)x%d' % ((c ^ 0x80) - 0x80, (mem[a + 1] ^ 0x80) - 0x80, mem[a + 2]))
            used.update((a, a + 1, a + 2))
            a += 3
    return cmds, used


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('dst', nargs='?', default=os.path.join(L.ROOT, 'data', 'levels.json'))
    ap.add_argument('--list', action='store_true')
    args = ap.parse_args()
    mem = memory()

    types, script = word(mem, TYPES), word(mem, SCRIPT)
    if mem[BOSS_HITS] != 0x3E or mem[BOSS_SCORE] != 0x21:
        raise SystemExit('operandy bosse nejsou tam, kde maji byt')
    items, kinds, levels, used = walk_script(mem, script)
    count = max(kinds)
    if sorted(kinds) != list(range(1, count + 1)):
        raise SystemExit('skript nepouziva souvislou radu druhu')
    records = []
    for k in range(1, count + 1):
        used.update((types + 2 * (k - 1), types + 2 * (k - 1) + 1))
        p = word(mem, types + 2 * (k - 1))
        used.update(range(p, p + 5))
        # dráha druhu končí nejpozději tam, kde začíná skript úrovní
        cmds, path_used = walk_path(mem, p + 5, script)
        used |= path_used
        records.append((k, p, mem[p], mem[p + 1], mem[p + 2], word(mem, p + 3), cmds))
    base, end = min(used), max(used) + 1
    if base != types:
        raise SystemExit('data zacinaji pred tabulkou druhu ($%04X)' % base)

    if args.list:
        for k, p, first, last, period, points, cmds in records:
            print('druh %2d $%04X  sprity $%02X-$%02X po %3d  body %-5s  %s'
                  % (k, p, first, last, period, '-' if points == 0xFFFF else points,
                     ' '.join(cmds[:12]) + (' …' if len(cmds) > 12 else '')))
        for it in items:
            if it[0] in levels:
                print('--- uroven %d' % (levels.index(it[0]) + 1))
            print('$%04X %-6s %s' % (it[0], it[1], ' '.join(
                ('$%04X' % v if it[1] in ('jump', 'boss') else str(v)) for v in it[2:])))
        return

    result = {
        'base': base,
        'types': types,
        'typeCount': count,
        'script': script,
        'levels': levels,
        'bossHits': mem[BOSS_HITS + 1],
        'bossScore': word(mem, BOSS_SCORE + 1),
        'bytes': base64.b64encode(mem[base:end]).decode('ascii'),
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.dst)), exist_ok=True)
    with open(args.dst, 'w') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    waits = sum(it[2] for it in items if it[1] == 'wait')
    print('data   $%04X-$%04X  %d B' % (base, end - 1, end - base))
    print('druhu %d (tabulka $%04X), skript od $%04X: %d polozek, %d nepratel, cekani %d pruchodu'
          % (count, types, script, len(items), sum(1 for it in items if it[1] == 'enemy'), waits))
    print('urovne: %s; boss %d zasahu, %d bodu'
          % (' '.join('$%04X' % a for a in levels), result['bossHits'], result['bossScore']))
    print('-> %s' % args.dst)


if __name__ == '__main__':
    main()
