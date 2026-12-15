#!/usr/bin/env python3
"""Test packaged Oasis 3 entry points against independently analyzed firmware."""

import argparse
import hashlib
import json
import os
from pathlib import Path
import shutil
import shlex
import subprocess
import tempfile
import unittest
import zipfile
import xml.etree.ElementTree as ET


FIRMWARE = None
PACKAGE = None
FORMAT = "vera"
VERSION = "5.18.2"


class ScriptletTests(unittest.TestCase):
    def setUp(self):
        directory = tempfile.TemporaryDirectory(prefix="oasis3-scriptlet-")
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
        self.script = self.root / "patch.sh"
        self.original = (FIRMWARE / "KPPMainApp.js.hbc").read_bytes()
        self.patched = (FIRMWARE / "KPPMainApp.js.hbc.patched").read_bytes()
        self.scripts = {}
        with zipfile.ZipFile(PACKAGE) as archive:
            self.assertIsNone(archive.testzip())
            names = {"README.md"}
            if FORMAT == "kual":
                prefix = f"extensions/cloudclosure-oasis3-{VERSION}/"
                config = ET.fromstring(archive.read(prefix + "config.xml"))
                self.assertEqual(config.findtext("menus/menu"), "menu.json")
                items = json.loads(archive.read(prefix + "menu.json"))["items"][0]["items"]
                self.assertEqual([item["action"] for item in items],
                                 ["sh ./patch.sh apply", "sh ./patch.sh restore"])
                self.actions = dict(zip(("apply", "restore"), [item["action"] for item in items]))
                core = archive.read(prefix + "patch.sh").decode()
                self.scripts = {action: core for action in self.actions}
                names.update(prefix + name for name in ("config.xml", "menu.json", "patch.sh"))
            else:
                for action, label in (("apply", "Disable"), ("restore", "Restore")):
                    name = f"documents/CloudPopup-Oasis3-{VERSION}-" + label + ".sh"
                    names.add(name)
                    self.scripts[action] = archive.read(name).decode()
            self.assertEqual(set(archive.namelist()), names)
        self.reset_target()

    def reset_target(self, patched=False):
        self.target.write_bytes(self.patched if patched else self.original)
        self.target.chmod(0o644)
        shutil.copyfile(FIRMWARE / "version.txt", self.version_file)
        for name in ("mount-events", "dd-count", "patch.log"):
            (self.root / name).unlink(missing_ok=True)

    def run_script(self, action, **env):
        # Only the selected entry script exists on disk; no companion script
        # or separately installed core can accidentally satisfy a dependency.
        script = self.scripts[action]
        script = script.replace("TARGET=/app/KPPMainApp/js/KPPMainApp.js.hbc", "TARGET=" + str(self.target))
        script = script.replace("VERSION_FILE=/etc/version.txt", "VERSION_FILE=" + str(self.version_file))
        script = script.replace(f"LOG=/mnt/us/cloudclosure-oasis3-{VERSION}.log", "LOG=" + str(self.log))
        script = script.replace("/bin/mount -o", str(self.bin / "mount") + " -o")
        self.script.write_text(script)
        command = shlex.split(self.actions[action]) if FORMAT == "kual" else ["sh", str(self.script)]
        result = subprocess.run(command, cwd=self.root, env=dict(self.env, **env), capture_output=True, text=True)
        self.assertEqual(list(self.root.glob("KPPMainApp.js.hbc.cloudclosure.*")), [])
        return result

    def mounts(self):
        path = self.root / "mount-events"
        return path.read_text().splitlines() if path.exists() else []

    def test_standalone_apply_restore_and_repeat(self):
        self.assertEqual(self.run_script("apply").returncode, 0)
        self.assertEqual(self.target.read_bytes(), self.patched)
        self.assertEqual(self.target.stat().st_mode & 0o777, 0o644)
        self.assertEqual(hashlib.sha1(self.patched[:-20]).digest(), self.patched[-20:])
        self.assertEqual(self.run_script("apply").returncode, 0)
        self.assertEqual(self.mounts(), ["remount,rw", "remount,ro"])
        self.assertEqual(self.run_script("restore").returncode, 0)
        self.assertEqual(self.target.read_bytes(), self.original)
        self.assertEqual(self.run_script("restore").returncode, 0)
        self.assertEqual(self.mounts(), ["remount,rw", "remount,ro"] * 2)

    def test_wrong_build_or_modified_content_is_refused(self):
        for action in self.scripts:
            with self.subTest(action=action):
                self.reset_target(patched=action == "restore")
                before = self.target.read_bytes()
                self.version_file.write_text("System Software Version: unsupported\n")
                self.assertNotEqual(self.run_script(action).returncode, 0)
                self.assertEqual(self.target.read_bytes(), before)
                self.assertEqual(self.mounts(), [])
                self.reset_target(patched=action == "restore")
                modified = bytearray(self.target.read_bytes())
                modified[100] ^= 1
                self.target.write_bytes(modified)
                self.assertNotEqual(self.run_script(action).returncode, 0)
                self.assertEqual(self.target.read_bytes(), modified)
                self.assertEqual(self.mounts(), [])

    def test_failure_before_replacement_preserves_live_file(self):
        failures = (
            {"TEST_RW_FAILURE": "1"},
            {"TEST_DD_FAILURE": "2"},
            {"TEST_DD_FAILURE": "1"},
            {"TEST_DD_DROP_WRITE": "1"},
            {"TEST_MV_FAILURE": "1"},
        )
        for action in self.scripts:
            for failure in failures:
                with self.subTest(action=action, failure=failure):
                    self.reset_target(patched=action == "restore")
                    before = self.target.read_bytes()
                    self.assertNotEqual(self.run_script(action, **failure).returncode, 0)
                    self.assertEqual(self.target.read_bytes(), before)
                    self.assertEqual(self.mounts(), ["remount,rw", "remount,ro"])
                    self.assertNotIn("Success;", self.log.read_text())

    def test_read_only_failure_reports_error_after_replacement(self):
        for action in self.scripts:
            with self.subTest(action=action):
                self.reset_target(patched=action == "restore")
                self.assertNotEqual(self.run_script(action, TEST_RO_FAILURE="1").returncode, 0)
                self.assertEqual(self.target.read_bytes(), self.patched if action == "apply" else self.original)
                self.assertNotIn("Success;", self.log.read_text())
                self.assertIn("could not restore read-only root", self.log.read_text())

    def test_packaged_shell_syntax(self):
        for script in self.scripts.values():
            self.script.write_text(script)
            self.assertEqual(subprocess.run(["sh", "-n", str(self.script)]).returncode, 0)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--firmware-directory", type=Path, required=True)
    parser.add_argument("--package", type=Path, required=True)
    parser.add_argument("--format", choices=("vera", "kual"), default="vera")
    parser.add_argument("--version", choices=("5.18.2", "5.15.1"), default="5.18.2")
    args, remaining = parser.parse_known_args()
    FIRMWARE, PACKAGE = args.firmware_directory, args.package
    FORMAT = args.format
    VERSION = args.version
    unittest.main(argv=[__file__, *remaining])
