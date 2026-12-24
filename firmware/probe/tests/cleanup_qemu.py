"""Bereinigung des Zwischenspeichers beim Start: präpariert ein 4-MB-Abbild und prüft es nach dem Booten im Emulator.
usage: cleanup_qemu.py prepare|check <Abbild>"""
import struct, sys, zlib
from pathlib import Path
A, B, SEC = 0x3A0000 + 0x28000, 0x3A0000 + 0x28000 + 0x14000, 4096
def slot(starts_used, body):
    h = struct.pack("<8I", 0x314D584E, 0x11111111, 0x22222222, len(body), zlib.crc32(body), 1, 1800000000, 0)[:28]; h += struct.pack("<I", zlib.crc32(h)); h += struct.pack("<I", 0xFFFFFFFF << starts_used & 0xFFFFFFFF)
    return h.ljust(SEC, b"\xff") + body
f = Path(sys.argv[2]); d = bytearray(f.read_bytes())
if sys.argv[1] == "prepare":
    p = slot(20, b"\x02" + b"alt" * 9000); d[A:A + len(p)] = p                       # 20 Starts lang nicht abgeholt
    p = b"\xff" * SEC + b"Rest einer unterbrochenen Loeschung" * 900; d[B:B + len(p)] = p; f.write_bytes(d)
elif sys.argv[1] == "prepare-fresh": p = slot(3, b"\x02" + b"neu" * 9000); d[A:A + len(p)] = p; f.write_bytes(d)
elif sys.argv[1] == "check-fresh": assert d[A + 32:A + 36] == struct.pack("<I", 0xFFFFFFFF << 4 & 0xFFFFFFFF), d[A + 32:A + 36]; assert d[A + SEC:A + SEC + 27001] == b"\x02" + b"neu" * 9000; print("OK frisches Paket bleibt, Start gezählt")
else: assert set(d[A:B + 0x14000]) == {255}; print("OK beide Bereiche vollständig leer")
