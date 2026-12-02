#!/usr/bin/env python3
"""Výchozí stav hry z programu: `data/global.json`.

    ./tools/mksnapshot.sh && ./tools/mkglobal.py [data/global.json]

Vstup je paměť na vstupu do hry `$EA60` z kazety na 128K
(`build/fire128.bin`). Co se bere (`sources/docs/hw_notes.md`,
`disasm_notes.md`):

- `lives` – **operand** `LD A,$03` na `$ECAD` (start hry, `($EDDD)`)
- `keys` – tabulka šesti kláves `$FB59` (maska, horní bajt portu) v pořadí
  bitů `($FB65)`: LEFT, RIGHT, UP, DOWN, FIRE, SELECT; jméno klávesy je
  dopočítané z půlřádku a masky
- `messages.lives` – zprávy řádku `Message:` na začátku života podle počtu
  životů (1, 2, 3): adresy jsou **operandy** `LD HL,nn` na `$ECF1`, `$ECF8`
  a `$ECFF`, text končí `$`
- `messages.bonuses` – zprávy po SELECT (SPEED, MULTI, LASER, SHIELD):
  operandy `LD HL,nn` na `$F3A0`, `$F3B5`, `$F3CA`, `$F3E0`
- `messages.shield` – varování před koncem štítu, `LD HL,nn` na `$F325`
- `messages.death` – zpráva při ztrátě života, `LD HL,nn` na `$ED51`
- `messages.cheat` – zpráva místo smrti, když je zapnutý cheat, `LD HL,nn`
  na `$ED80`
- `topFive` – výchozí tabulka `TOP FIVE KILLERS` od `$C307` (5 × 14 B:
  tři iniciály, dvě tečky, devět číslic)

Nic z toho se neopisuje z popisů; remake z toho bere životy a zprávy
(worker, `app/gameWorker.js`), zbytek je podklad pro M3 (ovládání) a M4
(síň slávy originálu).
"""
import argparse, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L                                                # noqa: E402

LIVES = 0xECAD          # ★ LD A,$03
KEYS = 0xFB59           # ★ šest dvojic (maska, horní bajt portu)
ACTIONS = ['left', 'right', 'up', 'down', 'fire', 'select']
TOP = (0xC307, 5, 14)   # ★ TOP FIVE KILLERS
LIFE_TEXTS = (0xECF1, 0xECF8, 0xECFF)   # ★ LD HL,nn: zpráva pro 1, 2 a 3 životy
BONUS_TEXTS = (0xF3A0, 0xF3B5, 0xF3CA, 0xF3E0)   # ★ SPEED, MULTI, LASER, SHIELD
SHIELD_TEXT = 0xF325    # ★ SHIELD RUNNING OUT !
DEATH_TEXT = 0xED51     # ★ AAARGH....!!!!
CHEAT_TEXT = 0xED80     # ★ YOU'D BE KILLED NOW! (zásah s cheatem `($FFFB)` = `$63`)
HALF_ROWS = {0xFE: ['CAPS SHIFT', 'Z', 'X', 'C', 'V'], 0xFD: ['A', 'S', 'D', 'F', 'G'],
             0xFB: ['Q', 'W', 'E', 'R', 'T'], 0xF7: ['1', '2', '3', '4', '5'],
             0xEF: ['0', '9', '8', '7', '6'], 0xDF: ['P', 'O', 'I', 'U', 'Y'],
             0xBF: ['ENTER', 'L', 'K', 'J', 'H'], 0x7F: ['SPACE', 'SYMBOL SHIFT', 'M', 'N', 'B']}


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('dst', nargs='?', default=os.path.join(L.ROOT, 'data', 'global.json'))
    args = ap.parse_args()
    path = os.path.join(L.BUILD, 'fire128.bin')
    if not os.path.exists(path):
        raise SystemExit('chybi %s (tools/mksnapshot.sh)' % path)
    mem = L.rom48() + open(path, 'rb').read()

    if mem[LIVES] != 0x3E:
        raise SystemExit('na $%04X neni LD A,n' % LIVES)
    keys = []
    for i, action in enumerate(ACTIONS):
        mask, port = mem[KEYS + 2 * i], mem[KEYS + 2 * i + 1]
        keys.append({'action': action, 'mask': mask, 'port': port,
                     'key': HALF_ROWS[port][mask.bit_length() - 1]})
    top = []
    for i in range(TOP[1]):
        rec = mem[TOP[0] + i * TOP[2]:TOP[0] + (i + 1) * TOP[2]].decode('ascii')
        top.append({'name': rec[:3], 'score': int(rec[5:])})

    def text_of(a):
        if mem[a] != 0x21:
            raise SystemExit('na $%04X neni LD HL,nn' % a)
        text = mem[a + 1] | (mem[a + 2] << 8)
        return mem[text:mem.index(b'$', text)].decode('ascii')

    lives = [text_of(a) for a in LIFE_TEXTS]
    messages = {'lives': lives, 'bonuses': [text_of(a) for a in BONUS_TEXTS],
                'shield': text_of(SHIELD_TEXT), 'death': text_of(DEATH_TEXT),
                'cheat': text_of(CHEAT_TEXT)}

    result = {'lives': mem[LIVES + 1], 'keys': keys, 'messages': messages,
              'topFive': top}
    os.makedirs(os.path.dirname(os.path.abspath(args.dst)), exist_ok=True)
    with open(args.dst, 'w') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    print('zivoty %d, klavesy %s' % (result['lives'], ' '.join(k['key'] for k in keys)))
    print('zpravy: %s' % ' | '.join(lives + messages['bonuses']
                                    + [messages['shield'], messages['death'],
                                       messages['cheat']]))
    print('TOP FIVE: %s' % ', '.join('%s %09d' % (t['name'], t['score']) for t in top))
    print('-> %s' % args.dst)


if __name__ == '__main__':
    main()
