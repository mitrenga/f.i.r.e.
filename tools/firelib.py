#!/usr/bin/env python3
"""Společné čtení kazety a obrazu paměti F.I.R.E.

Jedno místo, kde je napsané, co je na kazetě, odkud jsou kontrolní obrazy
programu a kde v paměti co leží. Nástroje `dump*`, `trace*` a `match*` to
berou odsud, aby se ta znalost nemusela opakovat (a rozcházet).

Kazetu, ochranu ARNOLD a zavaděč popisuje `sources/docs/tape_layout.md`,
původ souborů `sources/docs/provenance.md`.

Čtení TZX je převzaté z `bobbybearing/tools/bblib.py` (ten z
`thunderbirds/tools/tblib.py`); je to třetí konzument téhož kódu, takže je
kandidát do `svision/tools/retro/` (R-008).
"""
import os

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
# ★ předloha (operátor 2026-12-01)
TAPE = os.path.join(ROOT, 'sources', 'tape', 'F.I.R.E. (1988)(Ultrasoft)[128K].tzx')
# ★ kontrolní soubory: kazeta distributora (Busy Loader) a snapshot z menu po hře
TAPE_SK = os.path.join(ROOT, 'sources', 'tape', 'FIRE(Ultrasoft[SK]).tzx')
Z80 = os.path.join(ROOT, 'sources', 'snapshot', 'Fire.z80')
BUILD = os.path.join(ROOT, 'build')


def _skoolkit():
    """SkoolKit vendorovaný ve svision (R-008), přes symlink `app/svision`."""
    for base in (os.path.join(ROOT, 'app', 'svision'),
                 os.path.join(ROOT, '..', 'svision')):
        p = os.path.join(base, 'sources', 'skoolkit')
        if os.path.isdir(p):
            return os.path.normpath(p)
    raise FileNotFoundError('SkoolKit ve svision/sources/skoolkit neni '
                            '(stahne ho svision/tools/retro/fetchsources.py)')


SKOOLKIT = _skoolkit()
# the shared offline tools of svision (scr2png, pngread …)
RETRO = os.path.normpath(os.path.join(SKOOLKIT, '..', '..', 'tools', 'retro'))
TAP2SNA = os.path.join(SKOOLKIT, 'skoolkit-10.1.data', 'scripts', 'tap2sna.py')

# --- kazeta -----------------------------------------------------------------

TYPES = {0: 'Program', 1: 'Number array', 2: 'Character array', 3: 'Bytes'}

ARCHIVE_INFO = {0x00: 'title', 0x01: 'publisher', 0x02: 'author', 0x03: 'year',
                0x04: 'language', 0x05: 'type', 0x06: 'price',
                0x07: 'loader', 0x08: 'origin', 0xFF: 'comment'}


def tzx_all_blocks(path=TAPE):
    """TZX → seznam **všech** bloků, i těch bez dat (archivní info)."""
    raw = open(path, 'rb').read()
    if raw[:8] != b'ZXTape!\x1a':
        raise ValueError('%s neni TZX' % path)
    out, i = [], 10
    while i < len(raw):
        bid = raw[i]
        offset = i
        i += 1
        if bid == 0x32:
            length = raw[i] | (raw[i + 1] << 8)
            body = raw[i + 2:i + 2 + length]
            info, k = {}, 1
            for _ in range(body[0]):
                tid, n = body[k], body[k + 1]
                info[ARCHIVE_INFO.get(tid, '%02X' % tid)] = body[k + 2:k + 2 + n].decode('latin1')
                k += 2 + n
            out.append({'id': bid, 'offset': offset, 'info': info})
            i += 2 + length
            continue
        if bid == 0x30:
            length = raw[i]
            out.append({'id': bid, 'offset': offset,
                        'text': raw[i + 1:i + 1 + length].decode('latin1')})
            i += 1 + length
            continue
        timing = None
        if bid == 0x10:
            pause = raw[i] | (raw[i + 1] << 8)
            length = raw[i + 2] | (raw[i + 3] << 8)
            i += 4
        elif bid == 0x11:
            h = raw[i:i + 18]
            w = lambda k: h[k] | (h[k + 1] << 8)   # noqa: E731
            timing = {'pilot': w(0), 'sync1': w(2), 'sync2': w(4), 'zero': w(6),
                      'one': w(8), 'pilotPulses': w(10), 'lastBits': h[12]}
            pause = w(13)
            length = h[15] | (h[16] << 8) | (h[17] << 16)
            i += 18
        else:
            # schválně spadne: blok, který se tiše přeskočí, je ztracený blok
            raise NotImplementedError('blok ID $%02X na offsetu %d' % (bid, offset))
        blk = raw[i:i + length]
        i += length
        acc = 0
        for b in blk[:-1]:
            acc ^= b
        flag, body = blk[0], blk[1:-1]
        header = None
        if flag == 0 and len(body) == 17:
            header = {
                'type': body[0],
                'typeName': TYPES.get(body[0], str(body[0])),
                'name': body[1:11].decode('latin1'),
                'length': body[11] | (body[12] << 8),
                'param1': body[13] | (body[14] << 8),
                'param2': body[15] | (body[16] << 8),
            }
        out.append({'id': bid, 'offset': offset, 'flag': flag, 'data': body,
                    'raw': blk, 'checksum': blk[-1], 'ok': acc == blk[-1],
                    'header': header, 'pause': pause, 'timing': timing})
    return out


def tzx_blocks(path=TAPE):
    """Jen bloky s daty ($10, $11), v pořadí na kazetě."""
    return [b for b in tzx_all_blocks(path) if b['id'] in (0x10, 0x11)]


# ★ Předloha má šest standardních bloků (ID $10): tři hlavičky a tři těla.
BLOCK_BASIC, BLOCK_SCREEN, BLOCK_CODE = 1, 3, 5

PROG = 23755            # začátek programu v BASICu (bez mikrodrivu)


def basic_block(path=TAPE):
    """★ Program `F.I.R.E.` tak, jak ho ROM nahraje na PROG: řádky 1 (REM
    s textem ochrany), 2 (`RANDOMIZE USR 24082`) a 99 (strojový kód)."""
    blocks = tzx_blocks(path)
    assert blocks[0]['header'] and blocks[0]['header']['type'] == 0, blocks[0]
    return blocks[BLOCK_BASIC]['data']


def basic_lines(prog):
    """[(číslo řádku, adresa, tělo bez čísla, délky a koncového ENTER)]."""
    out, i = [], 0
    while i + 4 <= len(prog):
        num = (prog[i] << 8) | prog[i + 1]
        length = prog[i + 2] | (prog[i + 3] << 8)
        out.append((num, PROG + i, prog[i + 4:i + 4 + length]))
        i += 4 + length
    return out


# --- adresy zavaděče a programu (sources/docs/tape_layout.md) ----------------

USR = 0x5E12            # ★ `2 RANDOMIZE USR 24082`: první vrstva ochrany
LAYER_VIDEO = 0x4000    # ★ kód zkopírovaný do videopaměti
LAYER_EA00 = 0xEA00     # ★ odšifrování klíčem ze součtů ROM a videopaměti
LAYER_EA60 = 0xEA60     # ★ odšifrování klíčem z R (ne vstup do hry!)
LOADER_INIT = 0xFEB0    # ★ zavaděč ARNOLD: stránkování, mazání, nápis
LD_HEADER = 0xFE7E      # ★ hlavička + tělo jednoho bloku
LD_BYTES = 0xFC8A       # ★ LD-BYTES s háčkem mezi hranami
LD_HOOK = 0xFD3B        # ★ háček: odpočet v levém horním rohu
STUB = 0x5B00           # ★ konec: čekání na klávesu, posun, odšifrování
STUB_KEY = 0x5B0B       # ★ `CALL $028E` — čeká na klávesu
ENTRY = 0xEA60          # ★ vstup do hry (`JP $EA60` ze stubu)

SCREEN_ADDR = 0x6EBE    # ★ blok SCREEN: rutina + zabalený obrázek
SCREEN_CPL = 7000       # ★ `CPL` přes 7000 B od SCREEN_ADDR (blok má 4940)
CODE_LOAD = 0x61A8      # ★ kam se nahraje FIRE CODE
CODE_LEN = 38736
MOVE_LEN = 0x9790       # ★ `LDDR` 38 800 B: `$6168`–`$F8F7` → `$6870`–`$FFFF`
MOVE_DST = 0x6870
CODE_START = 0x68B0     # ★ odkud se odšifrovává; program je `$68B0`–`$FFFF`
SOUND_FLAG = 0xFFFC     # ★ `$00` na ROM 48K (`($39FE)` = `$FF`), jinak `$FF`

FRAME_T = {'48': 69888, '128': 70908}
INT_T = {'48': 32, '128': 36}


def decrypt(blob, address):
    """★ Smyčka stubu `$5B28` (kazeta `$FF5C`): `RRCA`, `XOR L`, `XOR H`
    nad bajtem na adrese `address`+i."""
    out = bytearray(len(blob))
    for i, b in enumerate(blob):
        a = address + i
        b = ((b >> 1) | (b << 7)) & 0xFF
        out[i] = b ^ (a & 0xFF) ^ (a >> 8)
    return bytes(out)


def code_image(path=TAPE):
    """★ Program `$68B0`–`$FFFF` (38 736 B) **jen aritmetikou z bloku FIRE
    CODE**, bez CPU: posun o `$708` a odšifrování. Bajt `SOUND_FLAG` je podle
    stroje; tady hodnota pro 48K (`$00`)."""
    data = tzx_blocks(path)[BLOCK_CODE]['data']
    assert len(data) == CODE_LEN, len(data)
    out = bytearray(decrypt(data, CODE_START))
    out[SOUND_FLAG - CODE_START] = 0x00
    return bytes(out)


# --- obraz paměti bez pulzů ---------------------------------------------------
#
# ★ memory_image() nechá ochranu a zavaděč běžet na CPU SkoolKitu od `USR`
# (snapshot build/atusr*.z80: hlavičku a BASIC nahrála ROM standardně), ale
# **pásku nepouští pulz po pulzu**: volání `LD_BYTES` nahradí bajty dalšího
# bloku TZX. Přeskočí se tím háček mezi hranami (odpočet vlevo nahoře), a tak
# se po rutině nechá to, co po ní zůstává doopravdy: stav odpočtu se měří
# v `tools/traceloading.py`, tady se dorovná jen zásobník (dvě návratové
# adresy pod SP — zásobník leží v oblasti, kterou stub posouvá do
# `$6870`–`$68AF`).

LD_RESIDUE = (0xFD06, 0xFD1F)   # ★ poslední `CALL $FD1C` z `$FD03` a v něm `CALL $FD20`


class Ports:
    """Porty pro běh mimo pásku: klávesnice (půlřádky) a nic dalšího."""

    def __init__(self, registers):
        self.registers = registers
        self.rows = [0] * 8          # bit = stisknutá klávesa
        self.out = []

    def read_port(self, registers, port):
        if port & 1 == 0:
            v = 0x1F
            for i in range(8):
                if not port & (0x100 << i):
                    v &= ~self.rows[i]
            return 0xA0 | (v & 0x1F)     # EAR v klidu = 0 (issue 3 bez signálu)
        return 0xFF

    def write_port(self, registers, port, value, *rest):
        self.out.append((port, value))


def atusr_path(machine='48'):
    return os.path.join(BUILD, 'atusr.z80' if machine == '48' else 'atusr128.z80')


def make_simulator(snapshot_path):
    """(simulátor, snapshot, porty) nad snapshotem; přerušení obsluhuje `step`."""
    skoolkit_path()
    from skoolkit.snapshot import Snapshot
    from skoolkit.simulator import Simulator
    from skoolkit.simutils import from_snapshot
    snap = Snapshot.get(snapshot_path)
    sim = from_snapshot(Simulator, snap)
    ports = Ports(sim.registers)
    sim.set_tracer(ports)
    return sim, snap, ports


class Runner:
    """Krokování s přerušením jednou za snímek (jako `Simulator.run`)."""

    def __init__(self, sim, machine='48'):
        self.sim = sim
        self.frame = FRAME_T[machine]
        self.int_len = INT_T[machine]
        t = sim.registers[25]
        self.next_int = (t // self.frame + 1) * self.frame
        self.steps = 0

    def step(self):
        sim = self.sim
        r = sim.registers
        pc = r[24]
        sim.run()
        self.steps += 1
        if r[25] >= self.next_int:
            if r[25] < self.next_int + self.int_len:
                if r[26]:
                    sim.accept_interrupt(r, sim.memory, pc)
            else:
                self.next_int += self.frame


def _mem64(sim):
    return bytes(sim.memory[a] for a in range(0x10000))


def memory_image(machine='48', path=TAPE, stop=ENTRY, key=(6, 0), on_block=None,
                 before_block=None, on_step=None):
    """64K paměti ve chvíli, kdy PC dojde na `stop` (výchozí vstup do hry),
    složené bez pulzů. Vrací (bytes 64K, registry SkoolKitu, [načtené bloky]).

    `key` je (půlřádek, bit) klávesy, kterou se odmáčkne čekání stubu
    (výchozí ENTER); `on_block(sim, n)` se volá po každém načteném bloku,
    `before_block(sim, n, blk)` na vstupu `LD_BYTES` před ním (registry po
    něm musí zůstat, jak byly) a `on_step(sim)` před každou instrukcí."""
    from_usr = atusr_path(machine)
    sim, snap, ports = make_simulator(from_usr)
    if snap.pc != USR:
        raise ValueError('snapshot %s neni na USR $%04X' % (from_usr, USR))
    r, mem = sim.registers, sim.memory
    blocks = tzx_blocks(path)
    nxt, used = 2, []
    run = Runner(sim, machine)
    # ★ `$EA60` je i adresa jedné vrstvy ochrany: `stop` platí až po zavaděči
    while r[24] != stop or (stop == ENTRY and len(used) < 4):
        pc = r[24]
        if on_step:
            on_step(sim)
        if pc == LD_BYTES:
            blk = blocks[nxt]
            if before_block:
                before_block(sim, nxt, blk)
            ix = r[8] * 256 + r[9]
            de = r[4] * 256 + r[5]
            sp = r[12]
            if blk['flag'] != r[0] or len(blk['data']) != de or not blk['ok'] or not r[1] & 1:
                raise RuntimeError('blok %d: flag $%02X delka %d, zavadec ceka flag $%02X delku %d'
                                   % (nxt, blk['flag'], len(blk['data']), r[0], de))
            for i, b in enumerate(blk['data']):
                mem[ix + i] = b
            ix += de
            r[8], r[9] = ix >> 8, ix & 0xFF
            r[4] = r[5] = 0
            # ★ co po rutině zůstane pod SP (měřeno proti simulovanému nahrání)
            for k, w in enumerate(LD_RESIDUE):
                a = sp - 2 * (k + 1)
                mem[a], mem[a + 1] = w & 0xFF, w >> 8
            r[1] |= 1                     # CY: blok načten, součet sedí
            r[26] = 0                     # rutina dělá DI
            r[24] = mem[sp] | (mem[sp + 1] << 8)
            r[12] = sp + 2
            used.append(nxt)
            nxt += 1
            if on_block:
                on_block(sim, used[-1])
            continue
        if pc == STUB_KEY:
            ports.rows[key[0]] |= 1 << key[1]
        run.step()
        if run.steps > 80_000_000:
            raise RuntimeError('zavadec se nedostal na $%04X (PC $%04X)' % (stop, r[24]))
    return _mem64(sim), r, used


def run_from(snapshot_path, stop=ENTRY, machine='48', key=(6, 0), limit=80_000_000):
    """Pokračuje ze snapshotu (typicky build/atkey*.z80, konec pásky) až na
    `stop`; čekání stubu odmáčkne klávesou. Vrací (bytes 64K, registry,
    simulátor)."""
    sim, snap, ports = make_simulator(snapshot_path)
    r = sim.registers
    run = Runner(sim, machine)
    while r[24] != stop:
        if r[24] == STUB_KEY:
            ports.rows[key[0]] |= 1 << key[1]
        run.step()
        if run.steps > limit:
            raise RuntimeError('beh se nedostal na $%04X (PC $%04X)' % (stop, r[24]))
    return _mem64(sim), r, sim


def write_z80(path, sim, pc, sp, border=0):
    """Snapshot Z80 v3 ze stavu simulátoru (DI, IM 1) — vstup pro playtrace.
    U 128K všech osm bank a ★ `$7FFD` = `$30`, jak ho nechal zavaděč
    (`$FEB1`: ROM 48 BASIC, banka 0, zámek stránkování)."""
    skoolkit_path()
    from skoolkit.snapshot import write_snapshot
    registers = ['PC=%d' % pc, 'SP=%d' % sp, 'I=63', 'IY=0']
    state = ['border=%d' % border, 'iff=0', 'im=1']
    banks = getattr(sim.memory, 'banks', None)
    if banks:
        write_snapshot(path, [list(b) for b in banks], registers, state + ['7ffd=48'], '128K')
    else:
        write_snapshot(path, list(sim.memory[0x4000:0x10000]), registers, state)


# --- pomůcky ------------------------------------------------------------------

def rom48():
    return open(os.path.join(SKOOLKIT, 'skoolkit', 'resources', '48.rom'), 'rb').read()


def skoolkit_path():
    import sys
    if SKOOLKIT not in sys.path:
        sys.path.insert(0, SKOOLKIT)


def snapshot_info(path):
    skoolkit_path()
    from skoolkit.snapshot import Snapshot
    return Snapshot.get(path)


def ram(path):
    """RAM `$4000`–`$FFFF` snapshotu jako bytes (48 KB; u 128K banky 5, 2
    a ta, která je přistránkovaná)."""
    snap = snapshot_info(path)
    data = snap.ram(-1)
    if len(data) == 0x20000:
        page = snap.out7ffd & 7
        data = data[5 * 0x4000:6 * 0x4000] + data[2 * 0x4000:3 * 0x4000] \
            + data[page * 0x4000:(page + 1) * 0x4000]
    return bytes(data)


def memory64(path):
    """64K: ROM 48K + RAM snapshotu."""
    return rom48() + ram(path)


def disassemble(mem, start, end):
    """Řádky `ADDR  bajty  instrukce` z 64K obrazu `mem` (SkoolKit)."""
    import types
    skoolkit_path()
    from skoolkit.disassembler import Disassembler

    class Instr:
        def __init__(self, address, operation, data):
            self.address, self.operation, self.bytes = address, operation, data
            self.variant = 0

    cfg = types.SimpleNamespace(asm_hex=True, asm_lower=False, defb_size=8,
                                defm_size=66, defw_size=1, handle_rst=False,
                                imaker=Instr, opcodes='', wrap=False)
    out = []
    for i in Disassembler(list(mem), cfg).disassemble(start, end, 'h'):
        out.append('$%04X  %-12s %s' % (i.address, bytes(i.bytes).hex(), i.operation))
    return out
