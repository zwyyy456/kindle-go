"""Run the KPW1 menu actions in a disposable filesystem with a fake app manager."""
import hashlib
from pathlib import Path
import subprocess
import sys
import tempfile


def sha(data):
    return hashlib.sha256(data).hexdigest()


with tempfile.TemporaryDirectory() as tmp:
    root = Path(tmp).resolve()
    script = (Path(__file__).resolve().parents[1] / "package/kpw1-permission.sh").read_text()
    original = b"""<widget>
    <kindle:permissions>
       <kindle:permission name="download-allowed"/>
    </kindle:permissions>
</widget>
"""
    if len(sys.argv) == 2:
        original = Path(sys.argv[1]).read_bytes()
    enabled = original.replace(b'    </kindle:permissions>',
                               b'        <kindle:permission name="local-port-access"/>\n    </kindle:permissions>')
    if len(sys.argv) == 1:
        for key, data in (("stock", original), ("granted", enabled)):
            line = next(s for s in script.splitlines() if s.startswith(key + "="))
            script = script.replace(line, key + "=" + sha(data))
    script = script.replace("export PATH=/usr/bin:/bin:/usr/sbin:/sbin", 'export PATH="$PWD:$PATH"')
    for prefix, replacement in {
        "/mnt/us/extensions/weread-local-proxy": root,
        "/opt/var/local/mesquite/browser": root / "stock",
        "/var/local/mesquite/browser": root / "live",
        "/etc/version.txt": root / "version.txt",
        "/usr/sbin/eips": "/usr/bin/true",
    }.items():
        script = script.replace(prefix, str(replacement))
    (root / "permission.sh").write_text(script)
    for name, body in {
        "id": "echo 0", "sync": "exit 0", "pgrep": "test -f running",
        "grep": "exit 2",
        "lipc-set-prop": 'test "$*" = "-s com.lab126.appmgrd stop app://com.lab126.browser" || exit 2\n'
                         'test ! -f blocked || exit 1\nrm running',
        "start.sh": 'test ! -f running || exit 1\necho "start $1" >> calls',
    }.items():
        (root / name).write_text("#!/bin/sh\n" + body + "\n")
        (root / name).chmod(0o700)
    (root / "stock").mkdir()
    (root / "live").mkdir()
    config = root / "live/config.xml"
    template = root / "stock/config.xml"
    config.write_bytes(original)
    config.chmod(0o644)
    template.write_bytes(original)
    version = root / "version.txt"
    version.write_text("other firmware\n")

    def run(action, expected, ok=True):
        result = subprocess.run(["/bin/sh", "permission.sh", *action.split()], cwd=root)
        assert (result.returncode == 0) == ok, (root / "permission.log").read_text()
        assert config.read_bytes() == expected and template.read_bytes() == original
        assert not list(config.parent.glob("config.xml.weread.*"))

    run("grant", original, False)
    version.write_text("System Software Version: 035-juno_6011_celeste_yoshime3-2689890\n")
    run("grant", original, False)
    version.write_text("System Software Version: 035-juno_6011_celeste_yoshime3-268989\n")
    (root / "running").touch()
    (root / "blocked").touch()
    run("grant", original, False)
    (root / "blocked").unlink()
    run("grant", enabled)
    assert config.stat().st_mode & 0o777 == 0o644
    inode = config.stat().st_ino
    run("grant", enabled)
    assert config.stat().st_ino == inode
    # appmgrd copies all Mesquite templates again when it starts.
    config.write_bytes(original)
    run("grant /bad", original, False)
    run("grant /fonts", enabled)
    run("restore", original)
    run("restore", original)
    config.write_bytes(b"custom")
    run("grant", b"custom", False)
    run("restore", b"custom", False)
    config.unlink()
    config.symlink_to(template)
    run("grant", original, False)
    assert (root / "calls").read_text() == "start /\nstart /\nstart /fonts\n"
    print("PASS: KPW1 grant, browser unload, launch, repeat, restore, refusal of changed files")
