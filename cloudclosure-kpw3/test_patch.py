#!/usr/bin/env python3
"""Exercise the actual shell plugins against extracted firmware files on a Mac."""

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
from zipfile import ZipFile

from build_packages import BUILDS, build


VERSIONS = tuple(BUILDS)
FIRMWARE_ROOT = None


class PatchTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        directory = tempfile.TemporaryDirectory(prefix="kpw3-packages-")
        cls.addClassCleanup(directory.cleanup)
        cls.packages = Path(directory.name)
        for version in VERSIONS:
            build(version, cls.packages)
            for variant in ("kual", "vera"):
                with ZipFile(cls.packages / f"cloudclosure-kpw3-{version}-{variant}.zip") as archive:
                    archive.extractall(cls.packages)

    def setUp(self):
        self.directory = tempfile.TemporaryDirectory(prefix="cloudclosure-test-")
        self.addCleanup(self.directory.cleanup)
        self.root = Path(self.directory.name)
        self.bin = self.root / "bin"
        self.bin.mkdir()
        helpers = {
            "mount": """#!/bin/sh
printf '%s\\n' "${2#remount,}" >> "$TEST_ROOT/mount-events"
if [ "$2" = remount,rw ] && [ "${TEST_RW_FAILURE:-0}" = 1 ]; then exit 1; fi
if [ "$2" = remount,ro ] && [ "${TEST_RO_FAILURE:-0}" = 1 ]; then exit 1; fi
""",
            "sync": "#!/bin/sh\nexit 0\n",
            "eips": "#!/bin/sh\nexit 0\n",
            "dd": """#!/bin/sh
if [ "${TEST_DD_FAILURE:-0}" = 1 ]; then exit 1; fi
exec /bin/dd "$@"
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
            file = self.bin / name
            file.write_text(content)
            file.chmod(0o755)
        self.env = dict(os.environ, PATH=str(self.bin) + os.pathsep + os.environ["PATH"], TEST_ROOT=str(self.root))

    def prepare(self, version, label=None):
        source = self.packages / "extensions" / ("cloudclosure-kpw3-" + version)
        self.target = self.root / "KPPMainApp.js.hbc"
        self.version_file = self.root / "version.txt"
        self.log = self.root / "patch.log"
        self.script = self.root / "patch.sh"
        # Remap only filesystem/platform boundaries in the test copy; production
        # scripts deliberately expose no target-path or firmware override.
        entry = source / "patch.sh"
        if label:
            entry = self.packages / "documents" / f"CloudPopup-PW3-{version}-{label}.sh"
        script = entry.read_text()
        script = script.replace("TARGET=/app/KPPMainApp/js/KPPMainApp.js.hbc", "TARGET=" + str(self.target))
        script = script.replace("VERSION_FILE=/etc/version.txt", "VERSION_FILE=" + str(self.version_file))
        script = script.replace("LOG=/mnt/us/cloudclosure-kpw3-" + version + ".log", "LOG=" + str(self.log))
        script = script.replace("/bin/mount -o", str(self.bin / "mount") + " -o")
        self.script.write_text(script)
        original = FIRMWARE_ROOT / version / "KPPMainApp.js.hbc"
        self.original = original.read_bytes()
        self.patched = (FIRMWARE_ROOT / version / "KPPMainApp.js.hbc.patched").read_bytes()
        shutil.copyfile(original, self.target)
        shutil.copyfile(FIRMWARE_ROOT / version / "version.txt", self.version_file)
        self.target.chmod(0o644)
        self.log.unlink(missing_ok=True)
        events = self.root / "mount-events"
        events.unlink(missing_ok=True)
        for file in self.root.glob("KPPMainApp.js.hbc.cloudclosure.*"):
            file.unlink()

    def run_patch(self, *args, **env):
        result = subprocess.run(["sh", str(self.script), *args], env=dict(self.env, **env), capture_output=True, text=True)
        self.assertEqual(list(self.root.glob("KPPMainApp.js.hbc.cloudclosure.*")), [])
        return result

    def mount_events(self):
        p = self.root / "mount-events"
        return p.read_text().splitlines() if p.exists() else []

    def test_apply_restore_and_repeat(self):
        for version in VERSIONS:
            with self.subTest(version=version):
                self.prepare(version)
                self.assertEqual(self.run_patch("apply").returncode, 0)
                self.assertEqual(self.target.read_bytes(), self.patched)
                self.assertEqual(self.target.stat().st_mode & 0o777, 0o644)
                self.assertEqual(hashlib.sha1(self.patched[:-20]).digest(), self.patched[-20:])
                self.assertEqual(self.mount_events(), ["rw", "ro"])
                self.assertEqual(self.run_patch("apply").returncode, 0)
                self.assertEqual(self.mount_events(), ["rw", "ro"])
                self.assertEqual(self.run_patch("restore").returncode, 0)
                self.assertEqual(self.target.read_bytes(), self.original)
                self.assertEqual(self.mount_events(), ["rw", "ro", "rw", "ro"])
                self.assertEqual(self.run_patch("restore").returncode, 0)
                self.assertEqual(self.mount_events(), ["rw", "ro", "rw", "ro"])

    def test_standalone_scripts(self):
        for version in VERSIONS:
            for label in ("Disable", "Restore"):
                with self.subTest(version=version, label=label):
                    self.prepare(version, label)
                    if label == "Restore":
                        self.target.write_bytes(self.patched)
                    self.assertEqual(self.run_patch().returncode, 0)
                    self.assertEqual(self.target.read_bytes(), self.patched if label == "Disable" else self.original)

    def test_other_kpw3_build_is_refused_before_mount(self):
        for version in VERSIONS:
            for other in BUILDS.keys() - {version}:
                for action in ("apply", "restore"):
                    with self.subTest(version=version, other=other, action=action):
                        self.prepare(version)
                        self.version_file.write_text(f"System Software Version: {BUILDS[other]}\n")
                        before = self.original if action == "apply" else self.patched
                        self.target.write_bytes(before)
                        self.assertNotEqual(self.run_patch(action).returncode, 0)
                        self.assertEqual(self.mount_events(), [])
                        self.assertEqual(self.target.read_bytes(), before)

    def test_wrong_build_and_modified_application_are_rejected(self):
        for version in VERSIONS:
            with self.subTest(version=version):
                self.prepare(version)
                correct_version = self.version_file.read_text()
                self.version_file.write_text("System Software Version: unsupported\n")
                self.assertNotEqual(self.run_patch("apply").returncode, 0)
                self.assertEqual(self.target.read_bytes(), self.original)
                self.assertEqual(self.mount_events(), [])
                self.version_file.write_text(correct_version)
                modified = bytearray(self.original)
                modified[100] ^= 1
                self.target.write_bytes(modified)
                self.assertNotEqual(self.run_patch("apply").returncode, 0)
                self.assertEqual(self.target.read_bytes(), modified)
                self.assertEqual(self.mount_events(), [])

    def test_staging_and_read_write_failures_preserve_live_file(self):
        for version in VERSIONS:
            for failure in ("TEST_DD_FAILURE", "TEST_RW_FAILURE"):
                with self.subTest(version=version, failure=failure):
                    self.prepare(version)
                    self.assertNotEqual(self.run_patch("apply", **{failure: "1"}).returncode, 0)
                    self.assertEqual(self.target.read_bytes(), self.original)
                    self.assertEqual(self.mount_events(), ["rw", "ro"])

    def test_read_only_failure_does_not_report_success(self):
        for version in VERSIONS:
            with self.subTest(version=version):
                self.prepare(version)
                self.assertNotEqual(self.run_patch("apply", TEST_RO_FAILURE="1").returncode, 0)
                self.assertEqual(self.target.read_bytes(), self.patched)
                self.assertNotIn("Success;", self.log.read_text())
                self.assertIn("could not restore read-only root", self.log.read_text())

    def test_kual_actions_and_syntax(self):
        for version in VERSIONS:
            with self.subTest(version=version):
                folder = self.packages / "extensions" / ("cloudclosure-kpw3-" + version)
                config = ET.parse(folder / "config.xml").getroot()
                menu = folder / config.findtext("menus/menu")
                self.assertEqual(config.findtext("information/id"), folder.name)
                group = json.loads(menu.read_text())["items"][0]
                self.assertEqual(group["name"], f"Cloud popup PW3 {version}")
                actions = group["items"]
                self.assertEqual([item["action"] for item in actions], ["sh ./patch.sh apply", "sh ./patch.sh restore"])
                self.assertEqual(subprocess.run(["sh", "-n", str(folder / "patch.sh")]).returncode, 0)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--firmware-root", type=Path, required=True, help="directory containing extracted version/KPPMainApp.js.hbc and independently analyzed .patched files")
    parser.add_argument("--version", choices=VERSIONS, help="test only this firmware version")
    args, remaining = parser.parse_known_args()
    FIRMWARE_ROOT = args.firmware_root
    if args.version:
        VERSIONS = (args.version,)
    unittest.main(argv=[__file__, *remaining])
