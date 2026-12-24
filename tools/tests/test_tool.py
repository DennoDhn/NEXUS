import json, sys, unittest
from pathlib import Path
sys.path.insert(0, str(Path(__file__).parent.parent))
import nexus_tool as n
GOOD = dict(v=1, pkg=5, bus=1, axp=1, axp_id=3, imu=1, imu_who=25, rtc=1, codec=0, pm1=0, lcd_power=1, panel_plus=0x00528581, panel_plus2=0, btn_a=1, btn_b=1)
MB4 = 4 << 20
class T(unittest.TestCase):
    def v(self, chip="ESP32", pkg=5, flash=MB4, **k): return n.verdict(chip, pkg, flash, {**GOOD, **k})[0]
    def test_verdict(self):
        self.assertEqual(self.v(), "PLUS1"); self.assertEqual(self.v(panel_plus=0x85), "PLUS1"); self.assertEqual(self.v(panel_plus=0), "PLUS1?")
        for bad in (dict(chip="ESP32-S3"), dict(pkg=6), dict(pkg=1), dict(flash=2 * MB4), dict(bus=0), dict(axp=0), dict(axp_id=0x4A), dict(panel_plus=0x7C)): self.assertEqual(self.v(**bad), "NEIN", bad)
        self.assertEqual(n.verdict("ESP32", 5, MB4, None)[0], "NEIN")
    def test_ident_line(self):
        t = "xx\r\nIDENT,v=1,pkg=5,bus=1,axp=1,axp_id=3,imu=1,imu_who=25,rtc=1,codec=0,pm1=0,lcd_power=1,panel_plus=00528581,panel_plus2=00000000,btn_a=1,btn_b=1\r\nIDENT,v=1,pkg="
        self.assertEqual(n.parse_ident(t), GOOD); self.assertIsNone(n.parse_ident("ets Jul 29"))
    def test_backup(self):
        with self.assertRaises(n.Stop): n.check_backup(b"\xff" * MB4)
        with self.assertRaises(n.Stop): n.check_backup(b"a")
        d = bytearray(b"\xff" * MB4); d[0x8000:0x8002] = b"\xaa\x50"; d[0x8020:0x8022] = b"\xaa\x50"; self.assertEqual(n.check_backup(d), 2)
    def test_sanitize(self):
        ls = ['1 < @{"t":"ap","bssid":"a0:b1:c2:d3:e4:f5","ssid":"Familie Muster","dev":"Flurkamera"}', '2 < @{"t":"host","mac":"a0:b1:c2:d3:e4:f5","ip":"192.168.178.20","ports":[80]}', '3 < @{"t":"bt","addr":"d2:00:00:00:00:01","name":"Annas iPhone"}', "4 MAC: A0:B1:C2:D3:E4:F5", '5 < @{"t":"pair"} Code: 123456', '6 < @{"t":"ap","ssid":"Fam', "7 Code: 99"]
        s = "\n".join(n.sanitize(ls))
        for x in ("Muster", "Flurkamera", "Annas", "d3:e4", "D3:E4", "192.168", "123456", "Fam", "99"): self.assertNotIn(x, s)
        self.assertEqual(s.count("Geraet-1"), 3); self.assertIn("a0:b1:c2", s)
    def test_judge(self):
        self.assertTrue(all(r[1] in ("fehlt", "ok") for r in n.judge([]))); ev = [{"t": "soak_end", "rounds": 8, "free_change": -9000}, {"t": "note", "text": "loss n=300 cuts=5 missing=2 x"}, {"t": "wifi", "error": "no_mem"}]
        r = {a: b for a, b, _ in n.judge(ev)}; self.assertEqual(r["Dauerlauf"], "auffällig"); self.assertEqual(r["Verbindungsabrisse"], "auffällig"); self.assertEqual(r["WLAN-Messung"], "auffällig")
if __name__ == "__main__": unittest.main()
