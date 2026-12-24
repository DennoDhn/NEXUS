"""Startet die vier Dateien in einer echten Windows-Konsole (ConPTY) und tippt die Antworten. usage: console_windows.py <Ordner NEXUS>"""
import os, sys, threading, time
from winpty import PtyProcess
os.chdir(sys.argv[1]); os.environ.pop("NEXUS_TEST", None)                          # mit "Taste drücken" am Ende, wie beim Doppelklick
def run(name, steps, limit=60):
    p = PtyProcess.spawn(["cmd.exe", "/c", name], dimensions=(50, 160)); seen = [""]
    def read():
        try:
            while True: seen[0] += p.read(4096)
        except (EOFError, OSError): pass
    threading.Thread(target=read, daemon=True).start(); pos = 0
    for want, key in steps:
        end = time.time() + limit
        while want not in seen[0][pos:]:
            if time.time() > end or not p.isalive() and want not in seen[0][pos:]: print(seen[0]); sys.exit(f"{name}: '{want}' fehlt")
            time.sleep(.1)
        pos = seen[0].index(want, pos) + len(want); p.write(key)
    end = time.time() + 20
    while p.isalive():
        if time.time() > end: sys.exit(f"{name}: Fenster schließt nicht")
        time.sleep(.1)
    print("OK", name)
run("Weitere Optionen.cmd", [("Auswahl:", "0\r\n"), ("any key", " ")])
run("1 NEXUS installieren oder aktualisieren.cmd", [("abbrechen:", "e\r\n"), ("Kein Stick angeschlossen", ""), ("any key", " ")])
run("2 NEXUS testen.cmd", [("abbrechen:", "e\r\n"), ("Kein Stick angeschlossen", ""), ("any key", " ")])
run("3 Alte Firmware wiederherstellen.cmd", [("abbrechen):", "\r\n"), ("nichts verändert", ""), ("any key", " ")])
