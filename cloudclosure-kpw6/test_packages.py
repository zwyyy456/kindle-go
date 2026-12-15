#!/usr/bin/env python3
"""Run the delivered shell scripts on extracted firmware, mocking only host boundaries."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import tempfile
import unittest
import xml.etree.ElementTree as ET
import zipfile


VERSION = "5.20.1"
NAME = f"cloudclosure-kpw6-{VERSION}"
FIRMWARE = None
PACKAGES = None


class PackageTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix="cloudclosure-pw6-test-")
        self.addCleanup(directory.cleanup)
        self.root = Path(directory.name)
        self.bin = self.root / "bin"
        self.bin.mkdir()
        helpers = {
            "mount": """#!/bin/sh
[ "$1" = -o ] && [ "$3" = / ] || exit 2
printf '%s\\n' "$2" >> "$TEST_ROOT/mount-events"
if [ "$2" = remount,rw ] && [ "${TEST_RW_FAILURE:-0}" = 1 ]; then exit 1; fi
if [ "$2" = remount,ro ] && [ "${TEST_RO_FAILURE:-0}" = 1 ]; then exit 1; fi
""",
            "eips": "#!/bin/sh\nexit 0\n",
            "sync": "#!/bin/sh\nexit 0\n",
            "dd": """#!/bin/sh
count=0
if [ -f "$TEST_ROOT/dd-count" ]; then read -r count < "$TEST_ROOT/dd-count"; fi
count=$((count + 1))
printf '%s\\n' "$count" > "$TEST_ROOT/dd-count"
if [ "${TEST_DD_FAILURE:-0}" = "$count" ]; then exit 1; fi
if [ "${TEST_DD_DROP_WRITE:-0}" = 1 ]; then cat > /dev/null; exit 0; fi
exec /bin/dd "$@"
""",
            "mv": """#!/bin/sh
if [ "${TEST_MV_FAILURE:-0}" = 1 ]; then exit 1; fi
exec /bin/mv "$@"
""",
            "sha256sum": """#!/usr/bin/env python3
import hashlib
from pathlib import Path
import sys
p = Path(sys.argv[1])
print(hashlib.sha256(p.read_bytes()).hexdigest(), str(p))
""",
        }
        for name, content in helpers.items():
            path = self.bin / name
            path.write_text(content)
            path.chmod(0o755)
        self.env = dict(os.environ, PATH=str(self.bin) + os.pathsep + os.environ["PATH"], TEST_ROOT=str(self.root))
        self.target = self.root / "KPPMainApp.js.hbc"
        self.version_file = self.root / "version.txt"
        self.log = self.root / "patch.log"
        self.original = (FIRMWARE / "KPPMainApp.js.hbc").read_bytes()
        self.patched = (FIRMWARE / "KPPMainApp.js.hbc.patched").read_bytes()
        self.launchers = {}
        for variant in ("kual", "vera"):
            destination = self.root / variant
            with zipfile.ZipFile(PACKAGES / (NAME + "-" + variant + ".zip")) as archive:
                self.assertIsNone(archive.testzip())
                archive.extractall(destination)
            if variant == "kual":
                path = destination / "extensions" / NAME / "patch.sh"
                self.launchers[variant] = {action: path for action in ("apply", "restore")}
            else:
                self.assertFalse((destination / "extensions").exists())
                self.launchers[variant] = {
                    action: destination / "documents" / (f"CloudPopup-PW6-{VERSION}-" + label + ".sh")
                    for action, label in (("apply", "Disable"), ("restore", "Restore"))
                }
            for path in set(self.launchers[variant].values()):
                script = path.read_text()
                # Only platform boundaries are redirected in this test copy.
                script = script.replace("TARGET=/app/KPPMainApp/js/KPPMainApp.js.hbc", "TARGET=" + str(self.target))
                script = script.replace("VERSION_FILE=/etc/version.txt", "VERSION_FILE=" + str(self.version_file))
                script = script.replace("LOG=/mnt/us/" + NAME + ".log", "LOG=" + str(self.log))
                script = script.replace("/bin/mount -o", str(self.bin / "mount") + " -o")
                path.write_text(script)
        self.reset_target()

    def reset_target(self):
        self.target.write_bytes(self.original)
        self.target.chmod(0o644)
        shutil.copyfile(FIRMWARE / "version.txt", self.version_file)
        for name in ("mount-events", "dd-count", "patch.log"):
            (self.root / name).unlink(missing_ok=True)

    def run_patch(self, action, launcher="kual", **env):
        path = self.launchers[launcher][action]
        command = ["sh", str(path)] + ([action] if launcher == "kual" else [])
        result = subprocess.run(command, env=dict(self.env, **env), capture_output=True, text=True)
        self.assertEqual(list(self.root.glob("KPPMainApp.js.hbc.cloudclosure.*")), [])
        return result

    def mounts(self):
        path = self.root / "mount-events"
        return path.read_text().splitlines() if path.exists() else []

    def test_apply_restore_repeat_and_interoperate(self):
        for launcher, other in (("kual", "vera"), ("vera", "kual")):
            with self.subTest(launcher=launcher):
                self.reset_target()
                self.assertEqual(self.run_patch("apply", launcher).returncode, 0)
                self.assertEqual(self.target.read_bytes(), self.patched)
                self.assertEqual(self.target.stat().st_mode & 0o777, 0o644)
                self.assertEqual(hashlib.sha1(self.patched[:-20]).digest(), self.patched[-20:])
                self.assertEqual(self.run_patch("apply", other).returncode, 0)
                self.assertEqual(self.mounts(), ["remount,rw", "remount,ro"])
                self.assertEqual(self.run_patch("restore", other).returncode, 0)
                self.assertEqual(self.target.read_bytes(), self.original)
                self.assertEqual(self.run_patch("restore", launcher).returncode, 0)
                self.assertEqual(self.mounts(), ["remount,rw", "remount,ro"] * 2)

    def test_wrong_build_or_modified_content_is_refused(self):
        for launcher in self.launchers:
            for action in ("apply", "restore"):
                with self.subTest(launcher=launcher, action=action):
                    self.reset_target()
                    self.version_file.write_text("System Software Version: unsupported\n")
                    self.assertNotEqual(self.run_patch(action, launcher).returncode, 0)
                    self.assertEqual(self.target.read_bytes(), self.original)
                    self.assertEqual(self.mounts(), [])
                    self.reset_target()
                    modified = bytearray(self.original if action == "apply" else self.patched)
                    modified[100] ^= 1
                    self.target.write_bytes(modified)
                    self.assertNotEqual(self.run_patch(action, launcher).returncode, 0)
                    self.assertEqual(self.target.read_bytes(), modified)
                    self.assertEqual(self.mounts(), [])

    def test_failed_preparation_or_replacement_preserves_live_file(self):
        failures = (
            {"TEST_RW_FAILURE": "1"},
            # Each closure write and the final footer write must fail safely.
            *({"TEST_DD_FAILURE": str(i)} for i in range(1, 4 if VERSION == "5.20.1" else 3)),
            {"TEST_DD_DROP_WRITE": "1"},  # dd succeeds but staged hash is wrong.
            {"TEST_MV_FAILURE": "1"},
        )
        for launcher in self.launchers:
            for failure in failures:
                with self.subTest(launcher=launcher, failure=failure):
                    self.reset_target()
                    self.assertNotEqual(self.run_patch("apply", launcher, **failure).returncode, 0)
                    self.assertEqual(self.target.read_bytes(), self.original)
                    self.assertEqual(self.mounts(), ["remount,rw", "remount,ro"])
                    self.assertNotIn("Success;", self.log.read_text())

    def test_read_only_failure_reports_error_after_replacement(self):
        for launcher in self.launchers:
            with self.subTest(launcher=launcher):
                self.reset_target()
                self.assertNotEqual(self.run_patch("apply", launcher, TEST_RO_FAILURE="1").returncode, 0)
                self.assertEqual(self.target.read_bytes(), self.patched)
                self.assertNotIn("Success;", self.log.read_text())
                self.assertIn("could not restore read-only root", self.log.read_text())

    def test_menu_and_script_syntax(self):
        directory = self.root / "kual" / "extensions" / NAME
        config = ET.parse(directory / "config.xml").getroot()
        actions = json.loads((directory / config.findtext("menus/menu")).read_text())["items"][0]["items"]
        self.assertEqual([item["action"] for item in actions], ["sh ./patch.sh apply", "sh ./patch.sh restore"])
        for paths in self.launchers.values():
            for path in set(paths.values()):
                self.assertEqual(subprocess.run(["sh", "-n", str(path)]).returncode, 0)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--firmware-directory", type=Path, required=True)
    parser.add_argument("--package-directory", type=Path, required=True)
    parser.add_argument("--version", choices=("5.20.1", "5.18.1"), default="5.20.1")
    args, remaining = parser.parse_known_args()
    VERSION = args.version
    NAME = f"cloudclosure-kpw6-{VERSION}"
    FIRMWARE, PACKAGES = args.firmware_directory, args.package_directory
    unittest.main(argv=[__file__, *remaining])
