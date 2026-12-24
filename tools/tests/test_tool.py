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
    def test_installed(self):
        fw = (n.HERE / "nexus-probe.bin").read_bytes(); self.assertEqual(n.app_info(fw), ("nexus_probe", n.VERSION)); self.assertIsNone(n.app_info(b"\xff" * 0x21000)); self.assertIsNone(n.app_info(b"\xe9"))
        p = n.update_parts(fw, fw[:0x21000]); self.assertEqual(p, [(0, 0x9000), (0xF000, len(fw) - 0xF000)]); other = bytearray(fw[:0x21000]); other[0x8010] ^= 1
        self.assertIsNone(n.update_parts(fw, bytes(other))); self.assertIsNone(n.update_parts(fw, b"\xff" * 0x21000)); self.assertEqual(set(fw[0x9000:0xF000]), {255})
    def test_sanitize(self):
        ls = ['1 < @{"t":"ap","bssid":"a0:b1:c2:d3:e4:f5","ssid":"Familie Muster","dev":"Flurkamera","rssi":[-70,-60,-50]}', '2 < @{"t":"host","mac":"a0:b1:c2:d3:e4:f5","ip":"192.168.178.20","ports":[80]}', '3 < @{"t":"bt","addr":"d2:00:00:00:00:01","name":"Annas iPhone"}', "4 MAC: A0:B1:C2:D3:E4:F5", '5 < @{"t":"pair"} Code: 123456', '6 < @{"t":"ap","ssid":"Fam', "7 Code: 99", '8 < @{"t":"mdns","ip":"192.168.178.20","raw":"4f6d61"}', '9 < @{"t":"upnp","ip":"192.168.178.20","name":"Omas TV","mfr":"Geheim","neu":["Listentext",7]}', '10 < @{"t":"bt","addr":"d2:00:00:00:00:01","kind":"static","adv":"416e6e6173","rsp":"416e"}']
        s = "\n".join(n.sanitize(ls))
        for x in ("Muster", "Flurkamera", "Annas", "d3:e4", "D3:E4", "192.168", "123456", "Fam", "99", "4f6d61", "Oma", "Geheim", "Listentext", "416e"): self.assertNotIn(x, s)
        self.assertEqual(s.count("Geraet-1"), 3); self.assertIn("a0:b1:c2", s); self.assertIn("[-70, -60, -50]", s); self.assertIn("static", s)
    def test_judge(self):
        self.assertTrue(all(r[1] in ("fehlt", "ok") for r in n.judge([]))); ev = [{"t": "soak_end", "rounds": 8, "free_change": -9000}, {"t": "note", "text": "loss n=300 cuts=5 missing=2 x"}, {"t": "wifi", "error": "no_mem"}]
        r = {a: b for a, b, _ in n.judge(ev)}; self.assertEqual(r["Dauerlauf"], "auffällig"); self.assertEqual(r["Verbindungsabrisse"], "auffällig"); self.assertEqual(r["WLAN-Messung"], "auffällig")
if __name__ == "__main__": unittest.main()
