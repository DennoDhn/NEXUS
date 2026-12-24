"""Bereinigung des Zwischenspeichers beim Start: präpariert ein 4-MB-Abbild und prüft es nach dem Booten im Emulator.
usage: cleanup_qemu.py prepare|check <Abbild> <Kennung einer zugelassenen Datenbank, hex>"""
import struct, sys, zlib
from pathlib import Path
SPOOL, SEC, SLOT = 0x3A0000, 4096, 0x16000
BASE = [SPOOL + 0x8000 + i * SLOT for i in range(3)]; REST = SPOOL + 0x8000 + 3 * SLOT
def parcel(to, starts, body, magic=0x324D584E):
    h = struct.pack("<6I", magic, to, 0x22222222, len(body), zlib.crc32(body), 1); h += struct.pack("<2I", zlib.crc32(h), 0xFFFFFFFF << starts & 0xFFFFFFFF)
    return h.ljust(SEC, b"\xff") + body
mode, f, to = sys.argv[1], Path(sys.argv[2]), int(sys.argv[3], 16); d = bytearray(f.read_bytes()); fresh = b"\x02" + b"neu" * 9000
def put(at, b): d[at:at + len(b)] = b
if mode == "prepare":
    for b in BASE: put(b, b"\xff" * SLOT)
    put(BASE[0], parcel(to, 28, b"\x02" + b"alt" * 9000))                     # zu alt
    put(BASE[1], parcel(to, 3, fresh))                                       # frisch, bleibt
    put(BASE[2], parcel(0x33333333, 1, b"\x02" + b"fremd" * 5000))             # Empfänger nicht (mehr) zugelassen
    put(REST, struct.pack("<I", 0x3154534E) + bytes(range(256)) * 20); f.write_bytes(d)
elif mode == "prepare-broken":
    for b in BASE: put(b, b"\xff" * SEC + b"Rest einer unterbrochenen Loeschung" * 900)
    put(BASE[2], parcel(to, 1, b"\x02" * 3000, 0x314D584E)); f.write_bytes(d)   # Paket im Format von 0.3.2
elif mode == "check":
    assert set(d[BASE[0]:BASE[1]]) == {255} and set(d[BASE[2]:REST]) == {255}; at = BASE[1]
    assert d[at + 28:at + 32] == struct.pack("<I", 0xFFFFFFFF << 4 & 0xFFFFFFFF), d[at + 28:at + 32]; assert d[at + SEC:at + SEC + len(fresh)] == fresh; print("OK alt und fremd vollständig gelöscht, frisches Paket bleibt, Start gezählt")
else: assert set(d[BASE[0]:REST]) == {255}; print("OK alle Bereiche vollständig leer")
