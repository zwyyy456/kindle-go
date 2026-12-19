"""Build-local KPW1 poller fix and bounded HTTP startup diagnostics."""
import json
import re
import sys
from pathlib import Path


def make_overlay(goroot, stage, target):
    # The KPW1 5.6.1.1 kernel returns ENOSYS for ARM epoll_pwait.
    # epoll_wait is equivalent only when no signal mask is supplied.
    src = goroot / "src"
    original = src / "runtime/internal/syscall/syscall_linux.go"
    calls = (src / "syscall/zsysnum_linux_arm.go").read_text()
    text = original.read_text()
    call = "Syscall6(SYS_EPOLL_PWAIT, uintptr(epfd), uintptr(ev), uintptr(maxev), uintptr(waitms), 0, 0)"
    if text.count(call) != 1 or not re.search(r"\bSYS_EPOLL_WAIT\s*=\s*252\b", calls):
        raise SystemExit("Unexpected Go Linux/ARM epoll implementation, refusing KPW1 build")

    patched = stage / original.name
    wait = call.replace("SYS_EPOLL_PWAIT", "252 /* SYS_EPOLL_WAIT */")
    if target == "webkit":
        # Use the normal runtime on newer kernels. Only KPW1 needs the
        # mask-free fallback. W5 does not instrument the HTTP parser.
        assign = "r1, _, e := " + call
        if text.count(assign) != 1 or not re.search(r"\bENOSYS\s*=\s*Errno\(0x26\)",
                (src / "syscall/zerrors_linux_arm.go").read_text()):
            raise SystemExit("Unexpected Linux/ARM syscall ABI")
        wait = call + "\n\tif e == 38 /* ENOSYS */ {\n\t\tr1, _, e = " + wait + "\n\t}"
    patched.write_text(text.replace(call, wait))
    overlay = {"Replace": {str(original): str(patched)}}

    if target == "webkit":
        (stage / "overlay.json").write_text(json.dumps(overlay))
        return

    # net/http handles malformed requests before ServeHTTP and does not pass
    # these errors to ErrorLog. Observe the result without changing parsing.
    server = src / "net/http/server.go"
    read = "w, err := c.readRequest(ctx)"
    code = server.read_text()
    if code.count(read) != 1:
        raise SystemExit("Unexpected Go HTTP server, refusing KPW1 build")
    traced = stage / server.name
    traced.write_text(code.replace(read, read + "\n\t\tkpw1ReportRead(c, w, err)"))
    overlay["Replace"][str(server)] = str(traced)
    request = server.with_name("request.go")
    headers = "mimeHeader, err := tp.ReadMIMEHeader()"
    code = request.read_text()
    if code.count(headers) != 1:
        raise SystemExit("Unexpected Go request parser, refusing KPW1 build")
    target = stage / request.name
    target.write_text(code.replace(headers, headers + '\n\tkpw1ReportTarget(req, mimeHeader["Host"])'))
    overlay["Replace"][str(request)] = str(target)
    overlay["Replace"][str(server.with_name("kpw1_http.go"))] = str(
        Path(__file__).resolve().parent / "_kpw1/http.go"
    )
    (stage / "overlay.json").write_text(json.dumps(overlay))


if __name__ == "__main__":
    make_overlay(Path(sys.argv[1]), Path(sys.argv[2]), sys.argv[3] if len(sys.argv) > 3 else "kpw1")
