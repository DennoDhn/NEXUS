"""Baut NEXUS-Windows.zip. usage: build_package.py <entpacktes Windows-Python> <Ordner mit win_amd64-Wheels> <Ausgabe.zip>"""
import shutil, sys, tempfile, zipfile
from pathlib import Path
from packaging.markers import default_environment
from packaging.requirements import Requirement
from packaging.utils import canonicalize_name
py, whl, out = map(Path, sys.argv[1:]); here = Path(__file__).parent; tools = here.parent
with tempfile.TemporaryDirectory() as t:
    root = Path(t) / "NEXUS"; shutil.copytree(py, root / "runtime", ignore=shutil.ignore_patterns("pip*", "include", "libs", "idlelib", "tkinter", "turtledemo", "ensurepip", "__pycache__", "test", "tests", "lib2to3")); site = root / "runtime/Lib/site-packages"; site.mkdir(exist_ok=True)
    meta = {}
    for w in whl.glob("*.whl"):
        with zipfile.ZipFile(w) as z:
            z.extractall(site); m = next(n for n in z.namelist() if n.endswith(".dist-info/METADATA")); lines = z.read(m).decode().split("\n\n")[0].splitlines()
            meta[canonicalize_name(next(l[6:] for l in lines if l.startswith("Name: ")))] = (next(l[9:] for l in lines if l.startswith("Version: ")), [l[15:] for l in lines if l.startswith("Requires-Dist: ")])
    # Abhängigkeiten so prüfen, wie Windows sie sieht
    env = {**default_environment(), "platform_system": "Windows", "sys_platform": "win32", "os_name": "nt", "python_version": "3.13", "python_full_version": "3.13.17"}
    todo, seen = [("esptool", "")], set()
    while todo:
        name, extra = todo.pop()
        if (name, extra) in seen: continue
        seen.add((name, extra)); assert name in meta, f"{name} fehlt im Windows-Paket"
        for r in map(Requirement, meta[name][1]):
            if r.marker and not r.marker.evaluate({**env, "extra": extra}): continue
            c = canonicalize_name(r.name); assert c in meta and r.specifier.contains(meta[c][0], prereleases=True), f"{name} braucht {r}"
            todo += [(c, "")] + [(c, e) for e in r.extras]
    print("Abhängigkeiten vollständig:", ", ".join(sorted({n for n, _ in seen})))
    app = root / "app"; app.mkdir()
    for f in ("nexus_tool.py", "nexus-ident.bin", "nexus-probe.bin", "nexus-probe.sha256"): shutil.copy(tools / f, app)
    for f in (*(p.name for p in here.glob("*.cmd")), "ANLEITUNG.html", "LIZENZEN.txt"): shutil.copy(here / f, root)
    longest = max(len(str(p.relative_to(root))) for p in root.rglob("*")); print("längster Pfad", longest)
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        for p in sorted(root.rglob("*")):
            if p.is_file(): z.write(p, p.relative_to(root.parent))
print(out, out.stat().st_size // 1048576, "MB")
