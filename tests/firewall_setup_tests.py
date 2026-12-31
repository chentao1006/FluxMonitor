"""Exercise the macOS installer's staging code without touching system services."""
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

PF = Path(__file__).resolve().parents[1] / "scripts/pf"
SCRIPT = (PF / "setup.sh").read_text()
FUNCTIONS = SCRIPT[SCRIPT.index("stage_resource()"):SCRIPT.index("do_install()")]


@unittest.skipUnless(sys.platform == "darwin", "macOS quarantine metadata")
class SetupTests(unittest.TestCase):
    def test_fresh_and_upgrade(self):
        with tempfile.TemporaryDirectory() as directory:
            for name in ("fluxmonitor-pf", "fluxmonitor-pf-log", "com.ct106.flux-monitor-pf-log.plist"):
                source = Path(directory) / name
                destination = source.with_suffix(".installed")
                source.write_bytes((PF / name).read_bytes())
                attr = "com.apple.quarantine"
                subprocess.run(["/usr/bin/xattr", "-w", attr, "0081;60000000;Test;", source], check=True)
                for upgrade in (False, True):
                    if upgrade:
                        subprocess.run(["/usr/bin/xattr", "-w", attr, "0081;60000000;Test;", destination], check=True)
                    subprocess.run(["/bin/bash", "-ec", FUNCTIONS + """
chown() { :; }
stage_resource "$1" "$2" 0644
mv "$staged" "$2"
""", "test", source, destination], check=True)
                    self.assertEqual(source.read_bytes(), destination.read_bytes())
                    self.assertIn(attr, subprocess.check_output(["/usr/bin/xattr", source], text=True))
                    self.assertNotIn(attr, subprocess.check_output(["/usr/bin/xattr", destination], text=True))

    def test_bootstrap_error(self):
        mock = FUNCTIONS.replace("/bin/launchctl", "mock_launchctl")
        result = subprocess.run(["/bin/bash", "-ec", mock + """
mock_launchctl() { return 155; }
bootstrap_service test.plist
"""], capture_output=True, text=True)
        self.assertEqual(result.returncode, 155)
        self.assertIn("test.plist failed (exit 155)", result.stderr)
