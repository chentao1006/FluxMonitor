from pathlib import Path
import re
import subprocess
import unittest

REPO_ROOT = Path(__file__).resolve().parent.parent
LOCALES_DIR = REPO_ROOT / "src" / "lib" / "locales"
EXPECTED_LOCALES = ("de", "en", "es", "fr", "it", "ja", "ko", "zh", "zh-TW")


def extract_firewall_entries(locale_text: str):
    sidebar_match = re.search(r"^\s+firewall:\s*(.+?),?\s*$", locale_text, re.M)
    firewall_match = re.search(r"^\s+firewall:\s*\{\n([\s\S]*?)^\s+\},?\s*$", locale_text, re.M)
    logs_match = re.search(r"^\s+firewallLogs:\s*\{\n([\s\S]*?)^\s+\},?\s*$", locale_text, re.M)
    return sidebar_match, firewall_match, logs_match


def parse_single_quoted_block(block: str, label: str, filename: str, test_case: unittest.TestCase) -> set[str]:
    keys = []
    for raw_line in block.splitlines():
        line = raw_line.strip()
        if not line:
            continue
        entry = re.fullmatch(r"([A-Za-z][A-Za-z0-9]*):\s*'((?:\\'|[^'])*)',?", line)
        test_case.assertIsNotNone(entry, f"{label} entry must use single quotes in {filename}: {line}")
        test_case.assertNotIn("’", entry.group(2), f"curly quote in {filename}: {line}")
        keys.append(entry.group(1))
    test_case.assertEqual(len(keys), len(set(keys)), f"duplicate {label} keys in {filename}")
    return set(keys)


class FirewallLocaleAndScriptTests(unittest.TestCase):
    def test_all_nine_locales_share_identical_single_quoted_firewall_keys(self):
        locale_files = sorted(p.stem for p in LOCALES_DIR.glob("*.ts"))
        self.assertEqual(tuple(locale_files), EXPECTED_LOCALES)

        firewall_key_sets = {}
        log_key_sets = {}
        for name in EXPECTED_LOCALES:
            path = LOCALES_DIR / f"{name}.ts"
            text = path.read_text(encoding="utf-8")
            sidebar_match, firewall_match, logs_match = extract_firewall_entries(text)
            self.assertIsNotNone(sidebar_match, f"missing sidebar.firewall in {path.name}")
            sidebar_val = sidebar_match.group(1).strip()
            self.assertTrue(
                sidebar_val.startswith("'") and sidebar_val.endswith("'"),
                f"sidebar.firewall must use single quotes in {path.name}: {sidebar_val}",
            )

            self.assertIsNotNone(firewall_match, f"missing firewall block in {path.name}")
            firewall_key_sets[name] = parse_single_quoted_block(
                firewall_match.group(1), "firewall", path.name, self
            )

            self.assertIsNotNone(logs_match, f"missing firewallLogs block in {path.name}")
            log_key_sets[name] = parse_single_quoted_block(
                logs_match.group(1), "firewallLogs", path.name, self
            )

        reference = firewall_key_sets["en"]
        self.assertIn("permissionDenied", reference)
        self.assertIn("install", reference)
        self.assertIn("enableNow", reference)
        self.assertIn("disableNow", reference)
        self.assertIn("disableConfirm", reference)
        for name, keys in firewall_key_sets.items():
            self.assertEqual(keys, reference, f"firewall key mismatch in {name}.ts")

        log_reference = log_key_sets["en"]
        self.assertIn("upgrade", log_reference)
        self.assertIn("alerts", log_reference)
        for name, keys in log_key_sets.items():
            self.assertEqual(keys, log_reference, f"firewallLogs key mismatch in {name}.ts")

    def test_packaging_scripts_pass_bash_syntax_check(self):
        for rel in ("scripts/pf/setup.sh", "launcher/bundle.sh", "deploy.sh"):
            res = subprocess.run(["bash", "-n", str(REPO_ROOT / rel)], capture_output=True, text=True)
            self.assertEqual(res.returncode, 0, f"{rel}: {res.stderr}")


if __name__ == "__main__":
    unittest.main()
