#!/usr/bin/env python3
"""Package a KPW3 KUAL extension and two self-contained library scripts."""

import argparse
from pathlib import Path
from tempfile import TemporaryDirectory
from zipfile import ZIP_DEFLATED, ZipFile, ZipInfo

ROOT = Path(__file__).resolve().parent
BUILDS = {
    "5.16.2.1": "031-juno_160201_muscat_wario-406464",
    "5.16.2.1.1": "002-juno_16020101_muscat_wario-409747",
}
BASE = "5.16.2.1"


def build(version, output):
    name = f"cloudclosure-kpw3-{version}"
    # Both firmware images contain the same KPPMainApp bytes. Keep the
    # original extension runnable and specialize only its build and labels.
    extension = ROOT / "extensions" / f"cloudclosure-kpw3-{BASE}"
    core = (extension / "patch.sh").read_text()
    if core.count(BUILDS[BASE]) != 1:
        raise ValueError("Unexpected KPW3 build guard")
    core = core.replace(BUILDS[BASE], BUILDS[version]).replace(BASE, version)
    header = "#!/bin/sh\n"
    if not core.startswith(header):
        raise ValueError("Expected shell script")
    output.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=output) as tmp:
        kual = Path(tmp) / f"{name}-kual.zip"
        vera = Path(tmp) / f"{name}-vera.zip"
        with ZipFile(kual, "w", ZIP_DEFLATED) as archive:
            archive.write(ROOT / "README.md", "README.md")
            for file in ("config.xml", "menu.json"):
                data = (extension / file).read_text().replace(BASE, version)
                archive.writestr(f"extensions/{name}/{file}", data)
            archive.writestr(f"extensions/{name}/patch.sh", core)
        with ZipFile(vera, "w", ZIP_DEFLATED) as archive:
            archive.write(ROOT / "README.md", "README.md")
            for label, action in (("Disable", "apply"), ("Restore", "restore")):
                entry = ZipInfo(f"documents/CloudPopup-PW3-{version}-{label}.sh")
                entry.create_system = 3
                entry.external_attr = 0o100755 << 16
                archive.writestr(entry, header + f"set -- {action}\n" + core[len(header):], ZIP_DEFLATED)
        for package in (kual, vera):
            print(package.replace(output / package.name))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--version", choices=BUILDS, required=True)
    parser.add_argument("--output-dir", type=Path, required=True)
    args = parser.parse_args()
    build(args.version, args.output_dir)
