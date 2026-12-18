package main

import (
	"net/http"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestLocalDisplaySession(t *testing.T) {
	p := trial(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		w.Write([]byte("<body></body>"))
	})
	const reader = "/wrwebsimplenjlogic/reader/1"
	if strings.Contains(serve(p, request(reader)).Body.String(), displayURL) || serve(p, request(displayURL+".js")).Code != 404 {
		t.Fatal("LAN proxy must not expose a device controller")
	}
	dir := t.TempDir()
	stub := filepath.Join(dir, "display-stub")
	if err := os.WriteFile(stub, []byte(`#!/bin/sh
set -eu
[ "$1 $2" = "./screen.lua proxy" ]
while op=$(dd bs=1 count=1 <&3 2>/dev/null) && [ -n "$op" ]; do
    printf '%s' "$op" >>ops
    case "$op" in
        '?') printf '\002' >&4 ;;
        *) printf '\001' >&4 ;;
    esac
done
echo restored >restored
`), 0700); err != nil {
		t.Fatal(err)
	}
	d, err := startDisplay(dir, stub)
	if err != nil {
		t.Fatal(err)
	}
	p.kual, p.display = true, d
	func() {
		defer d.close()
		for _, name := range []string{loginPath, "/wrwebsimplenjlogic/shelf", reader, "/web/reader/2", "/api/unrelated"} {
			html := serve(p, request(name)).Body.String()
			if strings.Contains(html, d.key) != (name != "/api/unrelated") || (name == reader && strings.Index(html, displayURL) > strings.Index(html, p.assets.script)) {
				t.Fatal("wrong injection scope or order", name)
			}
		}
		post := func(op, key, origin string) int {
			r := request(displayURL)
			r.Method = "POST"
			r.Header.Set("Origin", origin)
			r.Header.Set("X-WB-Session", key)
			r.Header.Set("X-WB-Display", op)
			w := serve(p, r)
			if w.Code != 200 {
				return w.Code
			}
			if w.Body.String() == "2" {
				return 2
			}
			if w.Body.String() == "1" {
				return 1
			}
			return 0
		}
		if post("?", "expired", p.origin) != 403 || post(">", d.key, "https://invalid.test") != 403 || post("shell", d.key, p.origin) != 400 ||
			post(">13:10", d.key, p.origin) != 400 || post("<12:0", d.key, p.origin) != 400 {
			t.Fatal("unauthorized display request")
		}
		if post("?", d.key, p.origin) != 2 || post(">", d.key, p.origin) != 1 || post(">12:10", d.key, p.origin) != 1 ||
			post("<4:20", d.key, p.origin) != 1 || post("r", d.key, p.origin) != 1 {
			t.Fatal("failed to exchange display commands")
		}
	}()
	if data, err := os.ReadFile(filepath.Join(dir, "ops")); err != nil || string(data) != "?>\x8a\x8er" {
		t.Fatal("unexpected helper input")
	}
	if _, err := os.Stat(filepath.Join(dir, "restored")); err != nil {
		t.Fatal("helper did not receive EOF")
	}
}
