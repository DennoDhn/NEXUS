"""PC-Tests und Paketbau gegen die gebootete Firmware im Emulator (ohne Funk, Display, Strombaustein). usage: e2e_console.py <port> <outdir> <web-port>"""
import sys, threading, time, urllib.request, zipfile
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent.parent))
import nexus_tool as n
n.ask = lambda t: "j" if "[j/n]" in t else ""
t = n.Tool(f"socket://localhost:{sys.argv[1]}", "no-reset", sys.argv[2]); t.state["geraet"] = "x"
with t.console() as s:
    press = lambda k: urllib.request.build_opener(urllib.request.ProxyHandler({})).open(f"http://localhost:{sys.argv[3]}/press?{k}", timeout=5).read()
    s.write(b"\nheap\nbattlog\nmode 1\n"); r = []; t.wait(s, lambda e: r.append(e) or len(r) >= 3, 5); assert r and all(e == {"t": "usb", "on": 0} for e in r), r; print("OK ohne Freigabe nichts")
    threading.Timer(3, press, "b").start()
    try: t.diagnosis(s); sys.exit("must refuse")
    except n.Stop as e: print("OK abgelehnt:", e)
    threading.Timer(3, press, "a").start(); t.diagnosis(s); print("OK freigegeben")
    assert t.run(s, "heap", 5); assert t.run(s, "buttons", 15); assert t.run(s, "irtest", 5); assert t.run(s, "note Müller's \"Test\"", 5)
    assert any(e.get("t") == "batt_end" for e in t.run(s, "battlog", 5)); assert t.run(s, "gibtsnicht", 5)
    s.write(b"mode 0\n"); assert t.wait(s, lambda e: e.get("t") == "ready" and e.get("mode") == 0, 25), "restart"
z = zipfile.ZipFile(t.export()); print(z.namelist()); text = z.read("protokoll.txt").decode(); assert "Müller" in text; print("OK")
