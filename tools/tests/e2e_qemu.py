"""Ganzer Ablauf gegen einen emulierten ESP32 im Lademodus. usage: e2e_qemu.py <port> <flash image> <refuse|install> <outdir>"""
import hashlib, sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent.parent)); sys.path.insert(0, str(Path(__file__).parent))
import nexus_tool as n
from test_tool import GOOD
port, image, mode, out = sys.argv[1:]; image = Path(image); before = image.read_bytes(); answers = iter(["j"])
n.ask = lambda t: (a := next(answers), print(">>", t, "->", a))[0]
t = n.Tool(f"socket://localhost:{port}", "no-reset", out)
if mode == "refuse":
    try: t.identify(); sys.exit("must refuse")
    except n.Stop as e: print("REFUSED:", e, t.state["ident"])
    try: t.install(); sys.exit("must refuse")
    except n.Stop as e: print("REFUSED:", e)
    assert image.read_bytes() == before; print("OK flash unchanged")
else:
    t.read_ident = lambda: ("ESP32", 5, n.FLASH, "00:00:00:00:00:01", GOOD)   # QEMU cannot be reset after the RAM program and has no AXP192
    t.look(); assert t.installed is None; t.identify(); t.backup(); assert Path(t.state["backup"]["datei"]).read_bytes() == before; t.install()
    fw = (n.HERE / "nexus-probe.bin").read_bytes(); now = image.read_bytes(); assert now[0x1000:len(fw)] == fw[0x1000:] and set(now[len(fw):]) == {255}
    # Aktualisieren: Einstellungen (0x9000) und Pakete (0x3A0000) bleiben, alles andere wird erneuert
    m = Path(out) / "marke.bin"; m.write_bytes(b"NEXUSBLEIBT!" * 100); t.esptool_any("write-flash", "0x9000", m, "0x3A8000", m, "0x40000", m); answers = iter(["j", "j"]); t.setup(); upd = image.read_bytes()
    k = m.read_bytes(); assert upd[0x9000:0x9000 + len(k)] == k and upd[0x3A8000:0x3A8000 + len(k)] == k and upd[0xF000:len(fw)] == fw[0xF000:] and upd[0x1000:0x9000] == fw[0x1000:0x9000]; print("OK updated")
    answers = iter(["j"]); t.restore(); assert image.read_bytes() == before; print('OK restored'); print("OK installed", hashlib.sha256(now).hexdigest()[:12])
