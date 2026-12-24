"""usage: python tools/tests/test_check_public.py"""
import sys
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent.parent))
from check_public import PAGES, problems
def bad(extra): files = {**{f: b"x" for f in PAGES}, **extra}; return problems(list(files), files.get)
assert bad({"web/a.js": b"const a = 1;"}) == []
for name, data in {"docs/neu.json": b"{}", "tools/bruce-sicherung.bin": b"\xe9", "a/export.json": b'{"format":"nexus-backup","version":2,"records":[]}', "a.md": b"mail an max.muster@web.de", "k.txt": b"-----BEGIN PRIVATE KEY-----",
                   "t.py": b"T='ghp_" + b"a" * 36 + b"'", "x.gz": b"1", "dump.txt": b"a\0b", "log.txt": b'@{"t":"ap","bssid":"02:11:22:33:44:55"}', "gross.txt": b"x" * 200_000}.items(): assert len(bad({name: data})) >= 1, name
files = {"docs/index.html": b"x"}; assert len(problems(list(files), files.get)) == len(PAGES) - 1
print("OK")
