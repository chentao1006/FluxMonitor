import importlib.machinery
import importlib.util
import ipaddress
import json
from pathlib import Path
import socket
import struct
import subprocess
import sys
import tempfile
import unittest
from unittest import mock

SCRIPT = Path(__file__).resolve().parents[1] / "scripts/pf/fluxmonitor-pf-log"
loader = importlib.machinery.SourceFileLoader("firewall_log", str(SCRIPT))
spec = importlib.util.spec_from_loader(loader.name, loader)
log = importlib.util.module_from_spec(spec)
loader.exec_module(log)
ANCHOR = "com.apple/000.ct106.flux-monitor"
NOW = 1_800_000_000_000


def frame(seq=1001, flags=2, proto=6, sport=4000, dport=443, v6=False, fragment=False):
    source, dest = ("2001:db8::1", "2001:db8::2") if v6 else ("192.0.2.1", "192.0.2.2")
    pf = bytearray(64)
    pf[:4] = bytes((61, socket.AF_INET6 if v6 else socket.AF_INET, 1, 0))
    pf[4:7] = b"en0"
    pf[20:35] = ANCHOR.split("/")[-1].encode()[:15]
    pf[60] = 1
    transport = (struct.pack("!HHIIHHHH", sport, dport, seq, 0, 5 << 12 | flags, 65535, 0, 0)
                 if proto == 6 else struct.pack("!HHHH", sport, dport, 8, 0))
    src, dst = ipaddress.ip_address(source).packed, ipaddress.ip_address(dest).packed
    if v6:
        ext = bytes((44 if fragment else proto, 0)) + b"\0" * 6
        if fragment:
            ext += struct.pack("!BBHI", proto, 0, 8, 123)
        ip = struct.pack("!IHBB16s16s", 6 << 28, len(ext + transport), 0, 64, src, dst) + ext
    else:
        ip = struct.pack("!BBHHHBBH4s4s", 0x45, 0, 20 + len(transport), 0, int(fragment), 64, proto, 0, src, dst)
    return bytes(pf) + ip + transport


class CaptureTests(unittest.TestCase):
    def test_darwin_header_checks_and_ip_transport(self):
        self.assertEqual(log.decode(frame(), ANCHOR), ("192.0.2.1", 4000, "192.0.2.2", 443, "tcp", 1001))
        self.assertEqual(log.decode(frame(proto=17, v6=True), ANCHOR),
                         ("2001:db8::1", 4000, "2001:db8::2", 443, "udp", None))
        self.assertEqual(log.decode(frame(v6=True), ANCHOR)[-1], 1001)
        for v6 in (True, False):
            self.assertEqual(log.decode(frame(v6=v6, fragment=True), ANCHOR)[1::2], (None, None, None))
        for ack in (0x10, 0x12):
            self.assertIsNone(log.decode(frame(flags=ack), ANCHOR)[-1])
        self.assertEqual(log.decode(frame(flags=0xc2), ANCHOR)[-1], 1001)
        self.assertIsNone(log.decode(frame(), "com.apple/other"))
        for offset in (2, 60):
            packet = bytearray(frame())
            packet[offset] = 0
            self.assertIsNone(log.decode(packet, ANCHOR))

    @unittest.skipUnless(sys.platform == "darwin", "uses macOS libpcap/tcpdump")
    def test_native_darwin_pflog_replay(self):
        with tempfile.TemporaryDirectory() as tmp:
            capture = Path(tmp, "test.pcap")
            frames = [frame(), frame(), frame(v6=True, proto=17, dport=53)]
            with capture.open("wb") as out:
                out.write(struct.pack("<IHHIIII", 0xa1b2c3d4, 2, 4, 0, 0, 65535, 117))
                for packet in frames:
                    out.write(struct.pack("<IIII", NOW // 1000, 120000, len(packet), len(packet)))
                    out.write(packet)
            replay = subprocess.run(["/usr/sbin/tcpdump", "-n", "-S", "-e", "-r", str(capture)],
                                    capture_output=True, text=True, check=True)
            self.assertEqual(replay.stdout.count("192.0.2.1.4000 > 192.0.2.2.443:"), 2, replay.stdout)
            self.assertIn("seq 1001", replay.stdout)
            self.assertIn("2001:db8::1 > 2001:db8::2: HBH 4000 > 53", replay.stdout)


class LogTests(unittest.TestCase):
    def setUp(self):
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.path = Path(self.tmp.name)
        self.db = log.database(self.path)
        self.addCleanup(lambda: self.db.close())

    def add(self, at=NOW, **fields):
        log.record(self.db, [(at, log.decode(frame(**fields), ANCHOR))])

    def read(self, **fields):
        return log.query(self.path, dict(action="logs", **fields), NOW + 600_000)

    def test_raw_packets_and_distinct_alerts_survive_restart(self):
        for retry in range(12):
            self.add(NOW + retry)
        self.add(NOW + 1100, v6=True, proto=17)
        self.add(NOW + 1200, flags=0x12)
        for seq in range(2, 10):
            self.add(NOW + 2000, seq=seq)
        self.assertEqual(self.read()["alerts"], [])
        self.db.close()
        self.db = log.database(self.path)
        self.add(NOW + 3000)  # Retry after restarting the collector
        self.assertEqual(self.read()["alerts"], [])
        self.add(NOW + 4000, sport=4001)  # Same ISN, different connection
        snapshot = self.read()
        self.assertEqual(snapshot["alerts"], [{"id": 1, "ip": "192.0.2.1", "attempts": 10, "at": NOW + 4000}])
        self.assertEqual(snapshot["sources"][0], {"ip": "192.0.2.1", "packets": 23,
                                                  "firstAt": NOW, "lastAt": NOW + 4000})
        detail = self.read(ip="192.0.2.1")["details"]
        self.assertEqual(len(detail), snapshot["sources"][0]["packets"])
        self.assertEqual(detail[0], {"at": NOW + 4000, "sourcePort": 4001, "destination": "192.0.2.2",
                                     "destinationPort": 443, "protocol": "tcp"})
        self.assertEqual(len(self.read(ip="2001:0db8::1")["details"]), 1)
        for seq in range(11, 30):
            self.add(NOW + 4100, seq=seq)
        self.assertEqual(len(self.read()["alerts"]), 1)

    def test_window_crossing_retry_and_cooldown(self):
        self.add()
        for seq in range(2, 11):
            self.add(NOW + log.ATTEMPT_WINDOW + 1, seq=seq)
        self.add(NOW + log.ATTEMPT_WINDOW + 100, seq=1001)
        self.assertEqual(self.read()["alerts"], [])
        self.add(NOW + log.ATTEMPT_WINDOW + 300, seq=11)
        at = NOW + log.ATTEMPT_WINDOW + 300
        for seq in range(30, 40):
            self.add(at + log.COOLDOWN - 1, seq=seq)
        self.assertEqual(len(log.query(self.path, {"action": "alerts"}, at + log.COOLDOWN)["alerts"]), 1)
        self.add(at + log.COOLDOWN, seq=50)
        self.assertEqual(log.query(self.path, {"action": "alerts", "after": 1}, at + log.COOLDOWN)["alerts"],
                         [{"id": 2, "ip": "192.0.2.1", "attempts": 11, "at": at + log.COOLDOWN}])

    def test_retention_and_size_cap(self):
        self.add(NOW - log.RETENTION - 1)
        self.add(NOW - 1234)
        self.assertEqual(log.query(self.path, {"action": "logs"}, NOW)["sources"][0]["packets"], 1)
        log.expire(self.db, NOW)
        self.assertEqual(self.db.execute("SELECT count(*) FROM packets").fetchone()[0], 1)
        self.db.close()
        cap = 1024 * 1024
        self.db = log.database(self.path, limit=cap)
        meta = log.decode(frame(v6=True), ANCHOR)
        for start in range(0, 9000, 100):
            log.record(self.db, [(NOW + i, (*meta[:-1], i)) for i in range(start, start + 100)])
            self.assertLessEqual((self.path / log.DB_NAME).stat().st_size, cap)
        row = self.read()["sources"][0]
        self.assertLess(row["packets"], 9000)
        self.assertEqual(row["lastAt"], NOW + 8999)
        self.assertGreater(row["firstAt"], NOW)

    def test_heartbeat_and_paginated_history(self):
        for i in range(log.PAGE + 1):
            self.add(NOW + i)
        first = self.read(ip="192.0.2.1")
        self.assertTrue(first["hasMore"])
        self.assertEqual(len(first["details"]), 50)
        later = self.read(ip="192.0.2.1", offset=50)
        self.assertEqual(later["details"][0]["at"], NOW)
        self.assertFalse(later["hasMore"])
        with mock.patch.object(log, "now_ms", return_value=NOW):
            log.write_state(self.path, NOW - 500, True)
        state = log.query(self.path, {"action": "logs"}, NOW + 200)
        self.assertTrue(state["active"])
        self.assertEqual(state["startedAt"], NOW - 500)
        self.assertFalse(log.query(self.path, {"action": "logs"}, NOW + 30000)["active"])

    def test_cli_query_rejects_invalid_parameters(self):
        for request in ({"action": "logs", "offset": -1}, {"action": "logs", "ip": True},
                        {"action": "logs", "cookie": "any"}, {"action": "alerts", "after": False}):
            proc = subprocess.run([str(SCRIPT), "query", str(self.path)], input=json.dumps(request),
                                  capture_output=True, text=True)
            self.assertNotEqual(proc.returncode, 0)
            self.assertEqual(json.loads(proc.stdout)["error"], "invalid")
        proc = subprocess.run([str(SCRIPT), "query", str(self.path)], input='{"action":"logs"}',
                              capture_output=True, text=True, check=True)
        self.assertFalse(json.loads(proc.stdout)["active"])


if __name__ == "__main__":
    unittest.main()
