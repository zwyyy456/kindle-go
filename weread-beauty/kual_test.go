package main

import (
	"bytes"
	"context"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

func TestBrowserHandoffLog(t *testing.T) {
	var logs bytes.Buffer
	old := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(old)
	path := filepath.Join(t.TempDir(), "messages")
	const denial = "I Mesquite:NetworkManager::requestStarted:cancel (unauthorized) local message: private\n"
	const previous = "navigating to last visited URL\nset proxy-uri to [private]\n" + denial
	if err := os.WriteFile(path, []byte(previous), 0600); err != nil {
		t.Fatal(err)
	}
	before, err := os.Stat(path)
	if err != nil {
		t.Fatal(err)
	}
	data := previous + "navigating to provided URL private\nMime download rejected [application/octet-stream]: private\n"
	data += strings.Repeat(" ", 64<<10) + previous
	if err := os.WriteFile(path, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	logBrowserHandoff(path, before)
	if !strings.Contains(logs.String(), "provided=true restored=false proxy_set=false mime_rejected=true octet_stream=true local_denied=false") || strings.Contains(logs.String(), "private") {
		t.Fatal(logs.String())
	}
	logs.Reset()
	if err := os.WriteFile(path, []byte(previous+denial), 0600); err != nil {
		t.Fatal(err)
	}
	logBrowserHandoff(path, before)
	if !strings.Contains(logs.String(), "local_denied=true") || strings.Contains(logs.String(), "private") {
		t.Fatal(logs.String())
	}
	logs.Reset()
	if err := os.Rename(path, path+".old"); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	logBrowserHandoff(path, before)
	if logs.Len() > 0 {
		t.Fatal("read unrelated entries after rotation")
	}
}

func TestKUALControlSocket(t *testing.T) {
	ctx := context.Background()
	if err := probeControl(ctx, "127.0.0.1:0"); err != nil {
		t.Fatal(err)
	}
	occupied, err := net.Listen("tcp4", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	defer occupied.Close()
	if err := probeControl(ctx, occupied.Addr().String()); err == nil {
		t.Fatal("mistook existing listener for control socket")
	}
}

func TestKUALLoopbackRuleLifetime(t *testing.T) {
	dir := t.TempDir()
	script, err := os.ReadFile("local-proxy/package/loopback.sh")
	if err != nil {
		t.Fatal(err)
	}
	for name, data := range map[string]string{
		"loopback.sh": string(script),
		"ip": `#!/bin/sh
echo "local 10.254.254.1 dev ${TEST_DEV:-lo} src 10.254.254.1"
`,
		"iptables": `#!/bin/sh
case "$1" in
    -n) policy="$TEST_INPUT"
        if [ "$5" = OUTPUT ]; then policy="$TEST_OUTPUT"; fi
        echo "Chain $5 (policy $policy 10 packets, 800 bytes)"
        echo "0 0 DROP all -- wlan0 wlan0 0.0.0.0/0 0.0.0.0/0"
        echo "4 240 ACCEPT tcp -- lo * 10.254.254.1 10.254.254.1 tcp dpt:8797"
        echo "2 120 ACCEPT tcp -- lo * 10.254.254.1 10.254.254.1 tcp spt:8797 flags:0x10/0x10" ;;
    *) if [ "$TEST_PARTIAL" = yes ] && [ "$1 $2" = "-I OUTPUT" ]; then exit 1; fi
       echo "$*" >> calls ;;
esac
`,
	} {
		if err := os.WriteFile(filepath.Join(dir, name), []byte(data), 0700); err != nil {
			t.Fatal(err)
		}
	}
	t.Setenv("PATH", dir+":"+os.Getenv("PATH"))
	t.Setenv("WB_RUN_DIR", dir)
	p := &proxy{origin: "http://10.254.254.1:8797"}
	dialTimeout := &net.OpError{Op: "dial", Net: "tcp", Err: context.DeadlineExceeded}
	const addr = " lo -s 10.254.254.1/32 -d 10.254.254.1/32 -p tcp "
	const request = "--dport 8797 -j ACCEPT\n"
	const reply = "--sport 8797 --tcp-flags ACK ACK -j ACCEPT\n"
	const in = " INPUT -i" + addr
	const out = " OUTPUT -o" + addr
	for _, tc := range []struct {
		name, input, output string
		firstErr            error
		retry               int
		partial             bool
	}{
		{"HTTP rejection", "DROP", "DROP", nil, 0, false},
		{"response timeout", "DROP", "DROP", context.DeadlineExceeded, 0, false},
		{"wrong interface", "DROP", "DROP", dialTimeout, 0, false},
		{"no drop policy", "ACCEPT", "ACCEPT", dialTimeout, 0, false},
		{"retry rejected", "DROP", "ACCEPT", dialTimeout, 403, false},
		{"output only", "ACCEPT", "DROP", dialTimeout, 200, false},
		{"both chains", "DROP", "DROP", dialTimeout, 200, false},
		{"partial insertion", "DROP", "DROP", dialTimeout, 0, true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			dev := "lo"
			if tc.name == "wrong interface" {
				dev = "wlan0"
			}
			t.Setenv("TEST_DEV", dev)
			t.Setenv("TEST_INPUT", tc.input)
			t.Setenv("TEST_OUTPUT", tc.output)
			t.Setenv("TEST_PARTIAL", "no")
			if tc.partial {
				t.Setenv("TEST_PARTIAL", "yes")
			}
			path := filepath.Join(dir, "calls")
			if err := os.WriteFile(path, nil, 0600); err != nil {
				t.Fatal(err)
			}
			attempts := 0
			client := &http.Client{Transport: roundTrip(func(r *http.Request) (*http.Response, error) {
				attempts++
				code := 403
				if attempts == 1 {
					if tc.firstErr != nil {
						return nil, tc.firstErr
					}
				} else {
					if tc.retry == 0 {
						t.Fatal("unexpected retry")
					}
					code = tc.retry
				}
				w := httptest.NewRecorder()
				w.WriteHeader(code)
				return w.Result(), nil
			})}
			keep, err := p.checkLoopback(context.Background(), dir, client)
			if keep != (tc.retry == 200) || (err == nil) != keep {
				t.Fatalf("keep=%v err=%v", keep, err)
			}
			var rules []string
			if tc.retry != 0 || tc.partial {
				if tc.input == "DROP" {
					rules = append(rules, in+request, in+reply)
				}
				if tc.output == "DROP" && !tc.partial {
					rules = append(rules, out+request, out+reply)
				}
			}
			var want strings.Builder
			for _, r := range rules {
				want.WriteString("-I" + r)
			}
			check := func() {
				t.Helper()
				data, err := os.ReadFile(path)
				if err != nil || string(data) != want.String() {
					t.Fatalf("rules=%q, want %q, err=%v", data, want.String(), err)
				}
			}
			if keep {
				check()
				if err := loopbackRule(dir, "remove"); err != nil {
					t.Fatal(err)
				}
			}
			for i := len(rules) - 1; i >= 0; i-- {
				want.WriteString("-D" + rules[i])
			}
			check()
			if markers, _ := filepath.Glob(filepath.Join(dir, "loopback.rule*")); len(markers) != 0 {
				t.Fatal("stale rule markers")
			}
		})
	}
}

func TestKindleLoginFontPreload(t *testing.T) {
	const font = "https://" + cdnHost + inkFontPath
	const preload = `<link rel="preload" href="` + font + `" as="font">`
	const css = `<style>@font-face{font-family:fzys;src:url(` + font + `)}</style>`
	const script = `<link rel="preload" href="app.js" as="script">`
	p := trial(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		io.WriteString(w, preload+script+css)
	})
	for _, tc := range []struct {
		kindle   bool
		page     string
		wantFont bool
	}{
		{false, loginPath, true},
		{true, loginPath, false},
		{true, "/wrwebsimplenjlogic/reader", true},
	} {
		p.kual = tc.kindle
		page := serve(p, request(tc.page+"?from=shelf")).Body.String()
		if strings.Contains(page, `as="font"`) != tc.wantFont || !strings.Contains(page, script) || !strings.Contains(page, strings.ReplaceAll(css, font, cdnPrefix+inkFontPath)) {
			t.Fatalf("unexpected preload or stylesheet change: kindle=%t page=%s", tc.kindle, tc.page)
		}
	}
}

func TestKindleAssetQueueAndLogin(t *testing.T) {
	var logs bytes.Buffer
	old := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(old)
	p := newProxy("https://127.0.0.1:8797", netip.MustParsePrefix("127.0.0.1/32"), bundle{})
	p.configureKindle()
	block := make(chan struct{})
	entered := make(chan struct{}, 5)
	finished := make(chan int, 5)
	var once sync.Once
	release := func() { once.Do(func() { close(block) }) }
	defer release()
	p.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
		if r.URL.Host == cdnHost {
			entered <- struct{}{}
			<-block
		}
		w := httptest.NewRecorder()
		w.WriteString("ok")
		return w.Result(), nil
	})
	for i := 0; i < 4; i++ {
		go func() { finished <- serve(p, request(cdnPrefix+"/logo.png?secret-value")).Code }()
	}
	for i := 0; i < 4; i++ {
		select {
		case <-entered:
		case <-time.After(3 * time.Second):
			t.Fatal("CDN request stalled")
		}
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	go func() { finished <- serve(p, request(cdnPrefix+"/queued.js").WithContext(ctx)).Code }()
	select {
	case code := <-finished:
		if code != 502 {
			t.Fatalf("canceled queue status %d", code)
		}
	case <-entered:
		t.Fatal("canceled CDN request reached transport")
	case <-time.After(time.Second):
		t.Fatal("canceled request did not leave queue")
	}
	if w := serve(p, request("/wrwebsimplenjlogic/qrcode?token=secret-value")); w.Code != 200 {
		t.Fatal("QR API blocked by downloads")
	}
	release()
	for i := 0; i < 4; i++ {
		if <-finished != 200 {
			t.Fatal("download failed")
		}
	}
	if strings.Contains(logs.String(), "secret-value") || !strings.Contains(logs.String(), "route=qr") || !strings.Contains(logs.String(), "route=image") || !strings.Contains(logs.String(), "bytes=2 ") {
		t.Fatal("resource diagnostics missing or exposed request data")
	}
}
