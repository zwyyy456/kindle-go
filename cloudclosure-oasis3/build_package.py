#!/usr/bin/env python3
"""Package the Oasis 3 patch as independent Scriptlets or a KUAL extension."""

import argparse
from pathlib import Path
import tempfile
import zipfile


ROOT = Path(__file__).resolve().parent


def build(output, package_format="vera", version="5.18.2"):
    core = (ROOT / "patch.sh").read_text()
    assert core.startswith("#!/bin/sh\n")
    readme = ROOT / ("kual" if package_format == "kual" else "") / "README.md"
    if version == "5.15.1":
        readme = ROOT / version / "README.md"
        start = core.index("BUILD=")
        end = core.index("STAGE=")
        core = core[:start] + (ROOT / version / "parameters.sh").read_text() + "\n" + core[end:]
        core = core.replace("5.18.2", version)
    output.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.NamedTemporaryFile(dir=output.parent, suffix=".zip.part", delete=False) as file:
        temporary = Path(file.name)
    try:
        with zipfile.ZipFile(temporary, "w", zipfile.ZIP_DEFLATED) as archive:
            if package_format == "kual":
                archive.write(readme, "README.md")
                prefix = f"extensions/cloudclosure-oasis3-{version}/"
                archive.writestr(prefix + "patch.sh", core)
                for name in ("config.xml", "menu.json"):
                    data = (ROOT / "kual" / name).read_text()
                    archive.writestr(prefix + name, data.replace("5.18.2", version))
            else:
                archive.write(readme, "README.md")
                for label, action in (("Disable", "apply"), ("Restore", "restore")):
                    script = core.replace("#!/bin/sh\n", "#!/bin/sh\nset -- " + action + "\n", 1)
                    entry = zipfile.ZipInfo(f"documents/CloudPopup-Oasis3-{version}-" + label + ".sh")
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
    parser.add_argument("--format", choices=("vera", "kual"), default="vera")
    parser.add_argument("--version", choices=("5.18.2", "5.15.1"), default="5.18.2")
    args = parser.parse_args()
    build(args.output, args.format, args.version)
