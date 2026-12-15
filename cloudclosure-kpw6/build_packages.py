#!/usr/bin/env python3
"""Package one patch implementation as a KUAL extension and standalone Scriptlets."""

import argparse
from pathlib import Path
import zipfile


ROOT = Path(__file__).resolve().parent
VERSIONS = ("5.20.1", "5.18.1")


def build(output, version="5.20.1"):
    package = f"cloudclosure-kpw6-{version}"
    output.mkdir(parents=True, exist_ok=True)
    extension = ROOT / "extensions" / package
    with zipfile.ZipFile(output / (package + "-kual.zip"), "w", zipfile.ZIP_DEFLATED) as archive:
        archive.write(extension / "README.md", "README.md")
        for name in ("config.xml", "menu.json", "patch.sh"):
            archive.write(extension / name, "extensions/" + package + "/" + name)

    # Embed the core so each Scriptlet works without another installed file.
    core = (extension / "patch.sh").read_text()
    assert core.startswith("#!/bin/sh\n")
    with zipfile.ZipFile(output / (package + "-vera.zip"), "w", zipfile.ZIP_DEFLATED) as archive:
        archive.write(ROOT / f"vera-{version}" / "README.md", "README.md")
        for label, action in (("Disable", "apply"), ("Restore", "restore")):
            script = core.replace("#!/bin/sh\n", "#!/bin/sh\nset -- " + action + "\n", 1)
            entry = zipfile.ZipInfo(f"documents/CloudPopup-PW6-{version}-" + label + ".sh")
            entry.create_system = 3
            entry.external_attr = 0o100755 << 16
            entry.compress_type = zipfile.ZIP_DEFLATED
            archive.writestr(entry, script)
    for suffix in ("kual", "vera"):
        print(output / (package + "-" + suffix + ".zip"))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output-dir", type=Path, required=True)
    parser.add_argument("--version", choices=VERSIONS, default="5.20.1")
    args = parser.parse_args()
    build(args.output_dir, args.version)
