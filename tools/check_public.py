"""Verhindert, dass Privates ins öffentliche Repository gelangt. Prüft alle versionierten und vorgemerkten Dateien.
usage: check_public.py          Einmalig einrichten, damit es vor jedem Commit läuft: git config core.hooksPath .githooks"""
import re, subprocess, sys
from pathlib import Path
PAGES = {"docs/index.html", "docs/sw.js", "docs/.nojekyll", "docs/docs/index.html"}               # genau das darf GitHub Pages ausliefern
LARGE = {"docs/index.html", "web/data/ir-pack.json", "web/data/ir-extra.json", "web/data/vendors.json"}
TEXT = {"", ".c", ".h", ".js", ".mjs", ".cjs", ".py", ".json", ".md", ".html", ".css", ".csv", ".txt", ".cmd", ".yml", ".defaults", ".projbuild", ".nojekyll", ".gitignore"}
NAMES = re.compile(r"sicherung|backup|testpaket|protokoll\.txt|stand\.json|bericht\.txt|\.env|\.(bin|zip|elf|teil|pem|key|p12|pcap|pcapng|log)$", re.I)
CONTENT = {
    "privater Schlüssel": r"-----BEGIN [A-Z ]*PRIVATE KEY-----",
    "Zugangstoken": r"\b(gh[pousr]_[A-Za-z0-9]{30,}|github_pat_\w{30,}|sk-[A-Za-z0-9_-]{30,}|AKIA[A-Z0-9]{16})\b",
    "E-Mail-Adresse": r"\b[\w.+-]+@(?!example\.)[\w-]+\.(?!js|mjs|json)[a-z]{2,}\b",
    "NEXUS-Sicherung oder Export mit Messdaten": r'"format"\s*:\s*"nexus-(backup|export)"[^\n]{0,400}"(records|remotes|created)"\s*:',
    "Messprotokoll": r'^@\{?"?(t|ap|bt|host)\b.*"(bssid|mac|addr)"\s*:\s*"[0-9a-f:]{17}"',
}
def problems(files, read):
    out = [f"{f}: gehört nicht in docs/, dieser Ordner wird veröffentlicht" for f in files if f.startswith("docs/") and f not in PAGES]
    out += [f"{f} fehlt" for f in PAGES - set(files)]
    for f in files:
        data = read(f); p = Path(f)
        if NAMES.search(p.name): out.append(f"{f}: Dateiname deutet auf private Daten hin")
        if p.suffix not in TEXT and p.name not in (".gitignore", ".nojekyll"): out.append(f"{f}: Dateityp {p.suffix} ist nicht vorgesehen")
        if len(data) > 150_000 and f not in LARGE: out.append(f"{f}: ungewöhnlich groß ({len(data) // 1024} KB)")
        if b"\0" in data: out.append(f"{f}: Binärdatei"); continue
        text = data.decode("utf-8", "replace")
        for what, rx in CONTENT.items():
            if what == "E-Mail-Adresse" and f in ("web/data/vendors.json", "docs/index.html"): continue   # Firmennamen aus der IEEE-Liste
            if f != "tools/check_public.py" and not f.startswith("tools/tests/") and (m := re.search(rx, text, re.M)): out.append(f"{f}: {what} (Zeile {text.count(chr(10), 0, m.start()) + 1})")
    return out
if __name__ == "__main__":
    git = lambda *a: subprocess.run(["git", *a], check=True, capture_output=True).stdout
    files = [f for f in git("ls-files", "-z").decode().split("\0") if f]
    bad = problems(files, lambda f: git("show", f":{f}"))                    # Inhalt aus dem Index, also genau das, was in den Commit geht
    print("\n".join(bad) if bad else f"OK, {len(files)} Dateien geprüft"); sys.exit(bool(bad))
