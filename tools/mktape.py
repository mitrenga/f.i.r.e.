#!/usr/bin/env python3
"""Z kazety udělá podklady pro LOAD TAPE: `data/tape.json` a `data/loading.json`.

    ./tools/mksnapshot.sh && ./tools/mktape.py

**`data/tape.json`** – šest bloků v pořadí kazety (`sources/docs/tape_layout.md`)
a u každého, **jak zní**: všechny jsou standardní (TZX ID `$10`), takže pilot,
synchronizace a bity jsou časování ROM (`SA-BYTES`): pulz pilotu 2168 T,
8063 pulzů před hlavičkou a 3223 před daty, synchronizace 667 / 735 T, bity
855 / 1710 T. ★ Bloky 3–6 nečte ROM, ale zavaděč ARNOLD kopií `LD-BYTES`
(`$FC8A`) – tvar a časování jsou ale tytéž.

Bajty nesou jen **tři hlavičky** (19 B s flagem a součtem: jména `F.I.R.E.`,
`SCREEN`, `FIRE CODE`). BASIC (ochrana ARNOLD, text s telefonem autora)
a program `FIRE CODE` remake nepotřebuje a v datech nejsou – hrají se jako
šum v časování bloku (`app/audioManager.js`); `durationMs` je přitom
z bajtů kazety, jak zní.

**`data/loading.json`** – co LOAD TAPE kreslí:

- `screen`: blok `SCREEN` tak, jak leží na pásce (flag, 4940 B, součet) –
  **rutina rozbalení + zabalený úvodní obrázek, bitově invertované**. Zvuk
  bloku jsou právě tyhle bajty a obrázek z nich rozbalí převod rutiny
  (`app/screenUnpacker.js`) po `CPL` jako zavaděč (`$FF0C`)
- `page`: stránka `$FC00`–`$FCFF` paměti zavaděče na vstupu `LD-BYTES`: stav
  odpočtu `$FC16`–`$FC1F`, vyrovnávací paměť hlavičky `$FC21` a **font
  číslic** `$FC32`–`$FC89` (11 × 8 B: 0–9 a znovu 0). Háček `$FD3B` čte font
  přes osmibitový ukazatel, takže se drží celá stránka; kód `LD-BYTES`, který
  v ní leží od `$FC8A`, se vynuluje (háček ho nečte a do dat nepatří)
- `text`: nápis zavaděče (`$FF79`, 18 znaků)
"""
import argparse, base64, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L                                                # noqa: E402

ROM = {'pilot': 2168, 'sync': [667, 735], 'zero': 855, 'one': 1710}
ROM_PILOT_PULSES = {0x00: 8063, 0xFF: 3223}   # podle flagu: hlavička / data
PAGE = 0xFC00
PAGE_CODE = 0xFC8A      # ★ LD-BYTES: od téhle adresy je ve stránce kód
TEXT = (0xFF79, 0x12)   # ★ `$FEE2`: LD HL,$FF79 / `$FEE8`: LD B,$12


def b64(data):
    return base64.b64encode(bytes(data)).decode('ascii')


def tape():
    blocks = []
    for n, blk in enumerate(L.tzx_blocks(), 1):
        data = bytes(blk['raw'])
        if blk['id'] != 0x10 or not blk['ok']:
            raise SystemExit('blok %d: neni standardni blok se spravnym souctem' % n)
        out = {'block': n, 'flag': blk['flag'], 'length': len(data), 'pauseMs': blk['pause'],
               'pilot': ROM['pilot'], 'pilotPulses': ROM_PILOT_PULSES[blk['flag']],
               'sync': ROM['sync'], 'zero': ROM['zero'], 'one': ROM['one']}
        if blk['header']:
            h = blk['header']
            # ★ the only bytes of the tape in this file: the three headers
            out.update({'header': True, 'type': h['typeName'], 'name': h['name'],
                        'dataLength': h['length'], 'param1': h['param1'], 'bytes': data.hex()})
        ones = sum(bin(b).count('1') for b in data)
        tstates = (out['pilot'] * out['pilotPulses'] + sum(out['sync'])
                   + 2 * (ones * out['one'] + (8 * len(data) - ones) * out['zero']) + 945)
        out['durationMs'] = round(tstates / 3500)
        blocks.append(out)
    return {'blocks': blocks}


def loading():
    mem, _, _ = L.memory_image('128', stop=L.LD_BYTES)
    page = bytearray(mem[PAGE:PAGE + 0x100])
    for a in range(PAGE_CODE - PAGE, 0x100):
        page[a] = 0
    screen = L.tzx_blocks()[L.BLOCK_SCREEN]['raw']
    return {
        'screen': b64(screen),
        'address': L.SCREEN_ADDR,
        'page': b64(page),
        'text': bytes(mem[TEXT[0]:TEXT[0] + TEXT[1]]).decode('ascii'),
    }


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('--dir', default=os.path.join(L.ROOT, 'data'))
    args = ap.parse_args()
    os.makedirs(args.dir, exist_ok=True)

    result = tape()
    dst = os.path.join(args.dir, 'tape.json')
    with open(dst, 'w') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    for b in result['blocks']:
        print('%d  %-10s %6d B  pilot %4d×%d T  %6d ms  pauza %d ms%s'
              % (b['block'], (b.get('name') or '').strip() or '-', b['length'],
                 b['pilotPulses'], b['pilot'], b['durationMs'], b['pauseMs'],
                 '  (bajty v datech)' if 'bytes' in b else ''))
    print('-> %s' % dst)

    result = loading()
    dst = os.path.join(args.dir, 'loading.json')
    with open(dst, 'w') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    print('blok SCREEN %d B na $%04X, stranka $%04X, napis %r'
          % (len(base64.b64decode(result['screen'])), result['address'], PAGE, result['text']))
    print('-> %s' % dst)


if __name__ == '__main__':
    main()
