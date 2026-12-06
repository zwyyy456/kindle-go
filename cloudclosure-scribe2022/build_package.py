#!/usr/bin/env python3
"""Package the Scribe 2022 patch as independent Scriptlets or a KUAL extension."""

import argparse
from pathlib import Path
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parent


def build(output, package_format="scriptlet"):
    core = (ROOT / "patch.sh").read_text()
    assert core.startswith("#!/bin/sh\n")
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=output.parent, suffix=".zip.part", delete=False) as file:
        temporary = Path(file.name)
    try:
        with zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED) as archive:
            if package_format == "kual":
                archive.write(ROOT / "kual" / "README.md", "README.md")
                prefix = "extensions/cloudclosure-scribe2022-5.16.2.0.1/"
                archive.write(ROOT / "patch.sh", prefix + "patch.sh")
                for name in ("config.xml", "menu.json"):
                    archive.write(ROOT / "kual" / name, prefix + name)
            else:
                archive.write(ROOT / "README.md", "README.md")
                for label, action in (("Disable", "apply"), ("Restore", "restore")):
                    script = core.replace("#!/bin/sh\n", "#!/bin/sh\nset -- " + action + "\n", 1)
                    entry = zipfile.ZipInfo("documents/CloudPopup-Scribe2022-5.16.2.0.1-" + label + ".sh")
                    entry.create_system = 3
                    entry.external_attr = 0o100755 << 16
                    entry.compress_type = zipfile.ZIP_DEFLATED
                    archive.writestr(entry, script)
        temporary.replace(output)
    finally:
        temporary.unlink(missing_ok=True)
    print(output)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--format", choices=("scriptlet", "kual"), default="scriptlet")
    args = parser.parse_args()
    build(args.output, args.format)
