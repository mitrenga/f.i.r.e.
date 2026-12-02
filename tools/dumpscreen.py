#!/usr/bin/env python3
"""Z programu vytáhne, z čeho se skládá obrazovka menu: `data/screen.json`.

    ./tools/mksnapshot.sh && ./tools/dumpscreen.py [--with-address] [data/screen.json]

Vstup je paměť na vstupu do hry `$EA60` z kazety na 128K
(`build/fire128.bin`). Co se bere (`sources/docs/disasm_notes.md` §2):

- **font** `$6D50`–`$705F`: 98 znaků po 8 B, kódy `$1E`–`$7F`. ★ Tisk `$F5CF`
  bere znak z `$6C60 + 8 × kód`; kódy pod `$1E` by ukazovaly do zabaleného
  panelu, hra je netiskne
- **logo** `$77EC`–`$7FEB`: 2048 B bitmapy horní třetiny obrazu tak, jak
  leží ve videopaměti (`$EBA7`: `LDIR` na `$4000`)
- **panel**: zabalený obraz dolní třetiny (řádky 16–23, bitmapa + atributy).
  ★ Jednorázová inicializace `$68B0` je obecný rozbalovač obrazovek: hlavička
  4 B na `$68B2` (číslo obrazu, první třetina, počet třetin, příznaky; `$FF`
  = vzít z dat) a od `$69DC` obrazy za sebou, každý se slovem délky. Program
  má jediný obraz (883 B). **Tatáž rutina** je na začátku bloku `SCREEN`
  kazety a rozbaluje úvodní obrázek — remake má jeden převod pro obojí
  (`app/screenUnpacker.js`)
- **texty menu** `$EBC0`–`$EC3C`: proud pro tisk `$EC70` (`0` + 2 B pozice,
  `1` + 1 B atribut, `$` konec)
- **běžící text** `$7060`–`$77E7` (konec `$`) a fáze čítače `($EF68)`, se
  kterou přerušení menu začíná

★ Běžící text nese **tehdejší adresu a telefon autora**. Bez rozhodnutí
operátora se do remaku nepřebírají (`ZADANI.md` §10), takže se z textu
vystřihnou (`ADDRESS_AT`, polohou – údaj v nástroji není); `--with-address` je nechá. `tools/matchscreen.mjs`
měří běžící text s textem originálu z paměti, ne s tímhle výstřižkem.
"""
import argparse, base64, hashlib, json, os, sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
import firelib as L                                                # noqa: E402

FONT_BASE = 0x6C60      # ★ `$F5D6`: LD DE,$6C60
FONT_FIRST = 0x1E       # první kód, který neleží v zabaleném panelu
FONT_END = 0x7060
LOGO = (0x77EC, 0x0800)             # ★ `$EBB4`
PANEL_HEADER = 0x68B2               # ★ `$68B0`: IY = návratová adresa − 7
PANEL_TABLE = PANEL_HEADER + 0x12A  # ★ `$68C7`: LD DE,$012A
MENU = 0xEBC0                       # ★ `$EABC`
SCROLL = 0x7060                     # ★ `$EB9F`
SCROLL_PHASE = 0xEF68               # ★ `$EB4B`: čítač snímků mezi znaky
# ★ osobní údaj autora z roku 1988 v běžícím textu (ZADANI.md §10)
# poloha výstřižku v textu a otisk – údaj sám tady napsaný není
ADDRESS_AT, ADDRESS_LEN = 135, 63
ADDRESS_SHA1 = '64ef29924e7dfb741cbe14e5d686636b0fd8ebef'


def memory():
    path = os.path.join(L.BUILD, 'fire128.bin')
    if not os.path.exists(path):
        raise SystemExit('chybi %s (tools/mksnapshot.sh)' % path)
    return L.rom48() + open(path, 'rb').read()


def b64(data):
    return base64.b64encode(bytes(data)).decode('ascii')


def menu_stream(mem):
    """Proud tisku `$EC70` od MENU po koncový `$` včetně."""
    i = MENU
    while True:
        c = mem[i]
        i += 1
        if c == 0x24:
            return mem[MENU:i]
        if c == 0:
            i += 2
        elif c == 1:
            i += 1


def scroll_text(mem):
    end = mem.index(b'$', SCROLL)
    return mem[SCROLL:end].decode('ascii')


def main():
    ap = argparse.ArgumentParser(description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('dst', nargs='?', default=os.path.join(L.ROOT, 'data', 'screen.json'))
    ap.add_argument('--with-address', action='store_true',
                    help='nechat v bezicim textu adresu a telefon autora')
    args = ap.parse_args()
    mem = memory()

    length = mem[PANEL_TABLE] | (mem[PANEL_TABLE + 1] << 8)
    # ★ `$68D1`: další obraz je na (adresa horního bajtu délky) + délka
    panel_end = PANEL_TABLE + 1 + length
    text = scroll_text(mem)
    if not args.with_address:
        cut = text[ADDRESS_AT:ADDRESS_AT + ADDRESS_LEN]
        if hashlib.sha1(cut.encode('ascii')).hexdigest() != ADDRESS_SHA1:
            raise SystemExit('v bezicim textu neni ocekavana adresa - zkontrolovat ADDRESS_AT')
        text = text[:ADDRESS_AT] + text[ADDRESS_AT + ADDRESS_LEN:]
    stream = menu_stream(mem)

    result = {
        'font': {'first': FONT_FIRST,
                 'bytes': b64(mem[FONT_BASE + 8 * FONT_FIRST:FONT_END])},
        'logo': b64(mem[LOGO[0]:LOGO[0] + LOGO[1]]),
        'panel': {'header': list(mem[PANEL_HEADER:PANEL_HEADER + 4]),
                  'images': b64(mem[PANEL_TABLE:panel_end])},
        'menu': b64(stream),
        'scroll': {'text': text, 'phase': mem[SCROLL_PHASE],
                   'address': bool(args.with_address)},
    }
    os.makedirs(os.path.dirname(os.path.abspath(args.dst)), exist_ok=True)
    with open(args.dst, 'w') as f:
        json.dump(result, f, indent=1)
        f.write('\n')
    print('font   $%04X-$%04X  %d znaku od kodu $%02X'
          % (FONT_BASE + 8 * FONT_FIRST, FONT_END - 1, (FONT_END - FONT_BASE) // 8 - FONT_FIRST,
             FONT_FIRST))
    print('logo   $%04X-$%04X  %d B' % (LOGO[0], LOGO[0] + LOGO[1] - 1, LOGO[1]))
    print('panel  $%04X-$%04X  %d B zabaleno, hlavicka %s'
          % (PANEL_TABLE, panel_end - 1, panel_end - PANEL_TABLE,
             ' '.join('%02X' % b for b in mem[PANEL_HEADER:PANEL_HEADER + 4])))
    print('menu   $%04X-$%04X  %d B proudu tisku' % (MENU, MENU + len(stream) - 1, len(stream)))
    print('text   $%04X  %d znaku%s, faze %d'
          % (SCROLL, len(text), '' if args.with_address else ' (bez adresy a telefonu)',
             mem[SCROLL_PHASE]))
    print('-> %s' % args.dst)


if __name__ == '__main__':
    main()
