#!/usr/bin/env python3
"""Package one patch implementation as a KUAL extension and standalone Scriptlets."""

import argparse
from pathlib import Path
import zipfile


ROOT = Path(__file__).resolve().parent
NAME = "cloudclosure-kpw6-5.20.1"


def build(output):
    output.mkdir(parents=True, exist_ok=True)
    extension = ROOT / "extensions" / NAME
    with zipfile.ZipFile(output / (NAME + "-kual.zip"), "w", zipfile.ZIP_DEFLATED) as archive:
        archive.write(extension / "README.md", "README.md")
        for name in ("config.xml", "menu.json", "patch.sh"):
            archive.write(extension / name, "extensions/" + NAME + "/" + name)

    # Embed the core so each Scriptlet works without another installed file.
    core = (extension / "patch.sh").read_text()
    assert core.startswith("#!/bin/sh\n")
    with zipfile.ZipFile(output / (NAME + "-vera.zip"), "w", zipfile.ZIP_DEFLATED) as archive:
        archive.write(ROOT / "vera-5.20.1" / "README.md", "README.md")
        for label, action in (("Disable", "apply"), ("Restore", "restore")):
            script = core.replace("#!/bin/sh\n", "#!/bin/sh\nset -- " + action + "\n", 1)
            entry = zipfile.ZipInfo("documents/CloudPopup-PW6-5.20.1-" + label + ".sh")
            entry.create_system = 3
            entry.external_attr = 0o100755 << 16
            entry.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(entry, script)
    for suffix in ("kual", "vera"):
        print(output / (NAME + "-" + suffix + ".zip"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, required=True)
    build(parser.parse_args().output_dir)
