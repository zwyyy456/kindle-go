//go:build kpw1 || webkit

package main

import (
	"bytes"
	"context"
	"crypto/sha256"
	"encoding/pem"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestKPW1MesquiteCrashSummary(t *testing.T) {
	path := filepath.Join(t.TempDir(), "messages")
	data := "dumpstack:mesquite: #0 bad_alloc\n" + strings.Repeat("ignored\n", 65536) +
		"dumpstack:unrelated: #2 libX11\n" +
		"dumpstack:mesquite: #0 libwebkitgtk secret\n" +
		"dumpstack:mesquite: #1 libfreetype private\n"
	if err := os.WriteFile(path, []byte(data), 0600); err != nil {
		t.Fatal(err)
	}
	var logs bytes.Buffer
	old := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(old)
	logMesquiteCrash(path)
	if !strings.HasSuffix(logs.String(), "frames=2 webkit=true memory=false graphics=false font=true js=false\n") ||
		strings.Contains(logs.String(), "secret") || strings.Contains(logs.String(), "private") {
		t.Fatal(logs.String())
	}
}

func TestKPW1Root(t *testing.T) {
	block, rest := pem.Decode([]byte(kindleExtraRoot))
	const fingerprint = "cb3ccbb76031e5e0138f8dd39a23f9de47ffc35e43c1144cea27d46a5ab1cb5f"
	if block == nil || block.Type != "CERTIFICATE" || len(rest) != 0 || fmt.Sprintf("%x", sha256.Sum256(block.Bytes)) != fingerprint {
		t.Fatal("expected only DigiCert Global Root G2")
	}
	p := newProxy(kindleOrigin, netip.MustParsePrefix("10.254.254.1/32"), bundle{})
	tr := p.client.Transport.(*http.Transport)
	if tr.TLSClientConfig != nil && tr.TLSClientConfig.RootCAs != nil {
		t.Fatal("unexpected change to ordinary proxy trust")
	}
	p.configureKindle()
	if cfg := tr.TLSClientConfig; cfg == nil || cfg.RootCAs == nil || cfg.InsecureSkipVerify || cfg.ServerName != "" {
		t.Fatal("expected proxy-specific CA pool with normal certificate and hostname verification")
	}
}

func TestKPW1ReaderResources(t *testing.T) {
	const chunk = "https://cdn.weread.qq.com/web/wrwebsimplenjlogic/server/"
	const decorative = `src:url(https://rescdn.qqmail.com/weread/assets/mini_program/SourceHanSerifCN-Bold.ttf) format("truetype")`
	const other = "https://cdn.weread.qq.com.evil.invalid/web/wrwebsimplenjlogic/"
	p := trial(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/javascript")
		fmt.Fprintf(w, `l.p="%s";var css='%s',other="%s";`, chunk, decorative, other)
	})
	p.kual = true
	for i := 0; i < 2; i++ {
		w := serve(p, request(staticPath))
		s := w.Body.String()
		if !strings.Contains(s, `l.p="`+cdnPrefix+"/web/wrwebsimplenjlogic/server/") ||
			!strings.Contains(s, "src:local(STSong)") || !strings.Contains(s, other) ||
			!strings.Contains(w.Header().Get("Cache-Control"), "max-age=86400") {
			t.Fatal(s)
		}
	}
	if len(p.cdn.entries) != 0 {
		t.Fatal("duplicate CDN cache in on-device proxy")
	}
	for _, encoded := range []string{`https:\u002F\u002Fcdn.weread.qq.com\u002F`, `https:\/\/cdn.weread.qq.com\/`} {
		page := p.rewrite(`<script>var img="`+encoded+`cover.png"</script>`, "text/html", "/wrwebsimplenjlogic/shelf")
		if !strings.Contains(page, cdnPrefix+"/cover.png") {
			t.Fatal(page)
		}
	}
	if startupRoute(request("/wrwebsimplenjlogic/reader?private")) != "reader" || startupRoute(request("/__wb__/core.js?v=1")) != "reader-core" {
		t.Fatal("missing reader diagnostics")
	}
}

func TestKPW1ShelfImages(t *testing.T) {
	const local = kindleImagePrefix + "wx.qlogo.cn/u/96"
	p := trial(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Scheme != "https" || r.Host != "wx.qlogo.cn" || r.Header.Get("Cookie")+r.Header.Get("Referer")+r.Header.Get("Authorization") != "" {
			t.Fatal("unexpected image host or credentials")
		}
		w.Header().Set("Set-Cookie", "wr_user=wrong")
		switch r.URL.Path {
		case "/u/96":
			fmt.Fprint(w, "GIF89a")
		case "/redirect":
			http.Redirect(w, r, "https://weread.qq.com/api/secret", 302)
		case "/html":
			w.Header().Set("Content-Type", "image/png")
			fmt.Fprint(w, "<html>not an image</html>")
		default:
			t.Fatal(r.URL.Path)
		}
	})
	const external = "https://wx.qlogo.cn/u/96"
	const shelf = "/wrwebsimplenjlogic/shelf"
	if p.rewrite(external, "text/html", shelf) != external || serve(p, request(local)).Code != 404 {
		t.Fatal("image proxy must be restricted to KUAL")
	}
	p.kual = true
	const markup = `<img src="https://other.invalid/a"><img src="/local"><a href="https://other.invalid/b">book</a><script>var book={cover:"https:\u002F\u002Fother.invalid/x",avatar:"https://wx.qlogo.cn/u/96"}</script>`
	page := p.rewrite(markup, "text/html", shelf)
	if strings.Count(page, blankImage) != 2 || !strings.Contains(page, local) || !strings.Contains(page, `src="/local"`) || !strings.Contains(page, `href="https://other.invalid/b"`) {
		t.Fatal(page)
	}
	for _, url := range []string{external, "http://wx.qlogo.cn/u/96", "//wx.qlogo.cn/u/96", `https:\u002F\u002Fwx.qlogo.cn\u002Fu/96`, `https:\/\/wx.qlogo.cn\/u/96`} {
		if got := p.rewrite(url, "text/html", shelf); got != local {
			t.Fatal(got)
		}
	}
	const fake = "https://wx.qlogo.cn.invalid/u/96"
	if p.rewrite(fake, "text/html", shelf) != fake {
		t.Fatal("changed unrelated host")
	}
	for _, path := range []string{"wx.qlogo.cn.invalid/a", "wx.qlogo.cn:8888/a", "wx.qlogo.cn@other/a", "127.0.0.1/x", "wx.qlogo.cn/../a"} {
		if serve(p, request(kindleImagePrefix+path)).Code < 400 {
			t.Fatal(path)
		}
	}
	r := request(local)
	r.Header.Set("Cookie", "wr_skey=private")
	r.Header.Set("Referer", p.origin+shelf)
	r.Header.Set("Authorization", "private")
	w := serve(p, r)
	if w.Code != 200 || w.Header().Get("Set-Cookie") != "" || w.Header().Get("Content-Type") != "image/gif" || w.Body.String() != "GIF89a" || w.Header().Get("Cache-Control") != "private, no-store" {
		t.Fatal(w)
	}
	for _, path := range []string{"redirect", "html"} {
		if w = serve(p, request(kindleImagePrefix+"wx.qlogo.cn/"+path)); w.Code != 502 || w.Header().Get("Location") != "" {
			t.Fatal(w)
		}
	}
	r.Method = "POST"
	if serve(p, r).Code != 405 {
		t.Fatal("image POST accepted")
	}
	if !strings.Contains(p.rewrite("<body></body>", "text/html", "/wrwebsimplenjlogic/reader"), "wb-direct-turn") {
		t.Fatal("saved animation not suppressed")
	}
}

func TestKPW1LayoutReport(t *testing.T) {
	var logs bytes.Buffer
	old := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(old)
	const valid = "layout=758,1024,899,1024,1024,945,1024,1024,0"
	d := kindleDisplay{key: "session"}
	for _, tc := range []struct {
		command, key string
		status       int
	}{
		{valid, "wrong", 403}, {valid, "session", 204},
		{"layout=758,1024,899,1024,1024,945,1024,1024,private", "session", 400},
		{valid + "00000", "session", 400}, {"layout=1", "session", 400},
	} {
		r := request(displayURL)
		r.Method = "POST"
		r.Header.Set("X-WB-Session", tc.key)
		r.Header.Set("X-WB-Display", tc.command)
		w := httptest.NewRecorder()
		d.serve(w, r)
		if w.Code != tc.status {
			t.Fatal(w.Code)
		}
	}
	if strings.Count(logs.String(), "Kindle layout:") != 1 || !strings.Contains(logs.String(), "toolbar=945..1024 actionBottom=1024 padding=0") || strings.Contains(logs.String(), "private") {
		t.Fatal(logs.String())
	}
}

func TestKPW1WebKitNetworkRecovery(t *testing.T) {
	const shelf = "/wrwebsimplenjlogic/shelf"
	dns := &net.DNSError{Err: "private reason", Name: "private name", Server: "127.0.0.1:53"}
	p := trial(t, nil)
	p.kual = true
	p.display = &kindleDisplay{profile: "private", key: "session"}
	var logs bytes.Buffer
	old := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(old)
	attempts := 0
	p.client.Transport = roundTrip(func(req *http.Request) (*http.Response, error) {
		attempts++
		if attempts == 2 {
			w := httptest.NewRecorder()
			w.Header().Set("Content-Type", "text/html")
			w.WriteString("<head></head><body>loaded</body>")
			return w.Result(), nil
		}
		return nil, dns
	})
	w := serve(p, request(shelf))
	if attempts != 2 || w.Code != 200 || !strings.Contains(w.Body.String(), "loaded") || p.failures.Load() != 0 {
		t.Fatal("shelf did not recover after DNS became available")
	}
	r := request(loginPath)
	r.Method = "POST"
	r.Header.Set("Origin", p.origin)
	if w = serve(p, r); w.Code != 502 || attempts != 3 || strings.Contains(w.Body.String(), "session") {
		t.Fatal("login submission retried or returned window controls")
	}
	p.display.profile = ""
	if w = serve(p, request(shelf)); w.Code != 502 || attempts != 4 || strings.Contains(w.Body.String(), "session") {
		t.Fatal("stock browser unexpectedly retried")
	}
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	if waitForKindleDNS(ctx, dns, 0) || waitForKindleDNS(context.Background(), dns, 3) || waitForKindleDNS(context.Background(), context.DeadlineExceeded, 0) {
		t.Fatal("retried canceled, exhausted or non-DNS error")
	}
	w = httptest.NewRecorder()
	p.windowNetworkError(w, dns)
	body := w.Body.String()
	if w.Code != 502 || !strings.Contains(body, "DNS") || !strings.Contains(body, "location.reload()") || !strings.Contains(body, "__WB_LOCAL_DISPLAY__.exit()") || !strings.Contains(body, p.display.scriptTag(false)) || strings.Contains(body+logs.String(), "private") || !strings.Contains(logs.String(), "resolver=loopback") {
		t.Fatal("missing recovery controls or private data disclosed")
	}
}

func TestWebKitTypeMetrics(t *testing.T) {
	var logs bytes.Buffer
	old := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(old)
	const valid = "type=987654321,100,2,1,0,1,0,0,1,3200,0,889,889,3200,-20,32,0,-999999,-999999,-999999,-999999,-999999,-999999,-999999"
	d := kindleDisplay{key: "session", profile: "private"}
	post := func(cmd, key string) int {
		r := request(displayURL)
		r.Method = "POST"
		r.Header.Set("X-WB-Session", key)
		r.Header.Set("X-WB-Display", cmd)
		w := httptest.NewRecorder()
		d.serve(w, r)
		return w.Code
	}
	if post(valid, "session") != 204 || post(valid, "wrong") != 403 {
		t.Fatal("unexpected metrics authentication")
	}
	const turn = "perf=123,4,3,2,0,166,12,307,0,0,1"
	if post(turn, "session") != 400 {
		t.Fatal("performance logs are only for KPW1")
	}
	d.model = "KPW1"
	if post(turn, "wrong") != 403 || post(turn, "session") != 204 ||
		!strings.Contains(logs.String(), "event=turn face=local panel=0 elapsed_ms=166 map_ms=12 nodes=307") ||
		!strings.Contains(logs.String(), "webkit_rss_kib=-1") {
		t.Fatal(logs.String())
	}
	for _, bad := range []string{turn + ",private", turn + "0", "perf=1", strings.Replace(turn, ",3,2,", ",5,2,", 1)} {
		if post(bad, "session") != 400 {
			t.Fatal("unexpected perf data accepted")
		}
	}
	for _, s := range []string{valid + ",private", valid + ",1", strings.Replace(valid, ",3200", ",9999999", 1), strings.Replace(valid, ",3200", ",03200", 1), strings.Replace(valid, ",100,2,", ",100,8,", 1), strings.Replace(valid, ",1,3200", ",9,3200", 1)} {
		if post(s, "session") != 400 {
			t.Fatal("bad metrics accepted")
		}
	}
	d.profile = ""
	if post(valid, "session") != 400 || post(turn, "session") != 400 {
		t.Fatal("stock browser unexpectedly accepted W4 data")
	}
	if strings.Count(logs.String(), "WebKit glyph:") != 1 || !strings.Contains(logs.String(), "measured=8.89 box=8.89 advance=32.00 dx=-0.20") || strings.Contains(logs.String(), "private") {
		t.Fatal(logs.String())
	}
}

func TestWebKitFontTrace(t *testing.T) {
	p := trial(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "font/ttf")
		w.Write([]byte("private"))
	})
	p.kual = true
	p.display = &kindleDisplay{key: "session"}
	var logs bytes.Buffer
	old := log.Writer()
	log.SetOutput(&logs)
	defer log.SetOutput(old)
	p.requests.Store(48)
	fetch := func() string { return serve(p, request(displayURL+".js")).Body.String() }
	if strings.Contains(fetch(), "function kindleTypeMetrics(") {
		t.Fatal("metrics leaked to stock browser")
	}
	p.display.profile = "private"
	if !strings.Contains(fetch(), "function kindleTypeMetrics(") {
		t.Fatal("missing W4 metrics")
	}
	for _, path := range []string{cdnPrefix + inkFontPath, "/__wb__/ink-fonts/private.woff?v=42"} {
		serve(p, request(path))
	}
	if strings.Count(logs.String(), "WebKit font:") != 4 || !strings.Contains(logs.String(), "face=fzys end_ms=") || !strings.Contains(logs.String(), "status=200 bytes=7") || !strings.Contains(logs.String(), "face=extension end_ms=") || strings.Contains(logs.String(), "private") {
		t.Fatal(logs.String())
	}
}

func TestWebKitDevicePages(t *testing.T) {
	p := trial(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "text/html")
		io.WriteString(w, "<html><head></head><body></body></html>")
	})
	p.kual = true
	for _, model := range []string{"KPW1", "KPW2", "KPW3", "KPW4", "KO2", "KO3", "KV"} {
		p.display = &kindleDisplay{profile: "private", key: "session", model: model, families: "Local & Song\n名字\"<test>"}
		page := serve(p, request("/wrwebsimplenjlogic/reader/1")).Body.String()
		if !strings.Contains(page, "Local &amp; Song\n名字&#34;&lt;test&gt;") || strings.Contains(page, "<test>") {
			t.Errorf("%s: missing or unsafe font catalog", model)
		}
		if strings.Contains(serve(p, request("/wrwebsimplenjlogic/shelf")).Body.String(), "data-families") {
			t.Errorf("%s: shelf received book fonts", model)
		}
		if !strings.Contains(page, `data-model="`+model+`"`) || !strings.Contains(page, "wb-direct-turn") {
			t.Errorf("%s: missing device controls", model)
		}
		script := serve(p, request(displayURL+".js")).Body.String()
		if !strings.Contains(script, "function kindleTypeMetrics(") || strings.Contains(script, "function kindleQuoteMeasure(") != (model == "KPW1") {
			t.Errorf("%s: wrong quote measurement script", model)
		}
	}
}

func TestWebKitMemoryCounters(t *testing.T) {
	path := filepath.Join(t.TempDir(), "status")
	if err := os.WriteFile(path, []byte("VmHWM:\t  42844 kB\nVmRSS:  26892 kB\nMemFree: 1024 bytes\n"), 0600); err != nil {
		t.Fatal(err)
	}
	if rss, peak := memoryKiB(path, "VmRSS", "VmHWM"); rss != 26892 || peak != 42844 {
		t.Fatalf("rss=%d peak=%d", rss, peak)
	}
	if free, cached := memoryKiB(path, "MemFree", "Cached"); free != -1 || cached != -1 {
		t.Fatal("invalid or unavailable metrics should be missing")
	}
}
