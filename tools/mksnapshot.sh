#!/bin/sh
# Z kazety udělá snapshoty a obrazy RAM v klíčových chvílích nahrávání
# (tools/firelib.py, sources/docs/tape_layout.md):
#
#   build/atusr.z80      USR 24082 — ROM nahrála BASIC, ochrana ještě neběžela
#   build/atkey.z80      konec pásky — stub na $5B0B čeká na klávesu, obrázek
#   build/fire.z80/.bin  vstup do hry $EA60 (po klávese ENTER)
#   …128                 totéž na modelu 128K — ★ předloha remaku (operátor
#                        2026-12-01: remake jen ve variantě 128K)
#
# Potřebuje sources/tape/*.tzx (mimo git, sources/tape/README.md) a SkoolKit
# ve svision (R-008). tap2sna.py nahrává pulz po pulzu: BASIC, ochranu ARNOLD
# i její zavaděč s háčkem mezi hranami. Úsek od klávesy po $EA60 dojede
# firelib.run_from() (tap2sna po konci pásky klávesu stisknout neumí).
# Výsledek porovná s obrazem složeným bez pulzů tools/matchimage.py.
set -e
ROOT=$(cd "$(dirname "$0")/.." && pwd)
SK=$(cd "$ROOT/tools" && python3 -c 'import firelib; print(firelib.SKOOLKIT)')
TAPE=$(cd "$ROOT/tools" && python3 -c 'import firelib; print(firelib.TAPE)')
TAPE_SK=$(cd "$ROOT/tools" && python3 -c 'import firelib; print(firelib.TAPE_SK)')
T2S="$SK/skoolkit-10.1.data/scripts/tap2sna.py"
mkdir -p "$ROOT/build"
[ -f "$TAPE" ] || { echo "chybi $TAPE - viz sources/tape/README.md"; exit 1; }
t2s() { PYTHONPATH="$SK" python3 "$T2S" "$@" | grep -v '^\[' || true; }

t2s --start 0x5E12 "$TAPE" "$ROOT/build/atusr.z80"
t2s -c machine=128 --start 0x5E12 "$TAPE" "$ROOT/build/atusr128.z80"
t2s -c finish-tape=1 --start 0x5B0B "$TAPE" "$ROOT/build/atkey.z80"
t2s -c machine=128 -c finish-tape=1 --start 0x5B0B "$TAPE" "$ROOT/build/atkey128.z80"
# kontrolní kazeta (Busy Loader) na témže čekání na klávesu
[ -f "$TAPE_SK" ] && t2s -c finish-tape=1 --start 0x5B0B "$TAPE_SK" "$ROOT/build/atkey_sk.z80"

cd "$ROOT/tools" && python3 - "$ROOT" <<'PY'
import os, sys
import firelib as L
root = sys.argv[1]
for name, machine in (('atkey', '48'), ('atkey128', '128'), ('atkey_sk', '48')):
    src = os.path.join(root, 'build', name + '.z80')
    if not os.path.exists(src):
        continue
    out = {'atkey': 'fire', 'atkey128': 'fire128', 'atkey_sk': 'fire_sk'}[name]
    mem, r, sim = L.run_from(src, machine=machine)
    open(os.path.join(root, 'build', out + '.bin'), 'wb').write(mem[0x4000:])
    L.write_z80(os.path.join(root, 'build', out + '.z80'), sim, L.ENTRY, r[12])
    print('build/%s.bin: RAM $4000-$FFFF, %d B, PC $%04X, SP $%04X, ($FFFC) $%02X'
          % (out, len(mem) - 0x4000, L.ENTRY, r[12], mem[L.SOUND_FLAG]))
PY
