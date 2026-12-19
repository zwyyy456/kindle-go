package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"crypto/tls"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/cookiejar"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"strings"
	"sync"
	"testing"
	"time"
)

const staticPath = cdnPrefix + "/web/wrwebsimplenjlogic/server/a3d2a86.js"

type roundTrip func(*http.Request) (*http.Response, error)

func (f roundTrip) RoundTrip(r *http.Request) (*http.Response, error) { return f(r) }

func trial(t *testing.T, handler http.HandlerFunc) *proxy {
	t.Helper()
	p := newProxy("https://127.0.0.1:8797", netip.MustParsePrefix("127.0.0.1/32"), bundle{script: "/__wb__/core.js?v=12"})
	p.client.Transport = roundTrip(func(r *http.Request) (*http.Response, error) {
		w := httptest.NewRecorder()
		handler(w, r)
		return w.Result(), nil
	})
	return p
}

func request(uri string) *http.Request {
	r := httptest.NewRequest("GET", uri, nil)
	r.RemoteAddr = "127.0.0.1:22001"
	r.Host = "127.0.0.1:8797"
	r.TLS = &tls.ConnectionState{}
	return r
}
func serve(p *proxy, r *http.Request) *httptest.ResponseRecorder {
	w := httptest.NewRecorder()
	p.ServeHTTP(w, r)
	return w
}

func TestConcurrentReaders(t *testing.T) {
	p := trial(t, func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Host != mainHost || r.Header.Get("Authorization") != "" || r.Header.Get("X-Forwarded-For") != "" || len(r.Cookies()) > 1 {
			t.Error("unexpected credential or destination")
		}
		cookie, err := r.Cookie("wr_reader")
		if err != nil {
			w.WriteHeader(401)
			return
		}
		w.Header().Add("Set-Cookie", "wr_reader="+cookie.Value+"; Domain=.weread.qq.com; Path=/; Secure; HttpOnly; SameSite=None")
		w.Header().Add("Set-Cookie", "unrelated=ignored")
		w.Header().Set("Cache-Control", "public, max-age=600")
		fmt.Fprint(w, cookie.Value)
	})
	var wg sync.WaitGroup
	for _, user := range []string{"alice", "bob"} {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 30; i++ {
				r := request("/api/reader")
				r.Header.Set("Cookie", "wr_reader="+user+"; another_service=unrelated")
				r.Header.Set("Authorization", "Bearer private")
				r.Header.Set("X-Forwarded-For", "other")
				w := serve(p, r)
				cookies := w.Result().Cookies()
				if w.Code != 200 || w.Body.String() != user || w.Header().Get("Cache-Control") != "private, no-store" || len(cookies) != 1 || cookies[0].Value != user || cookies[0].Domain != "" || !cookies[0].Secure || !cookies[0].HttpOnly || cookies[0].SameSite != http.SameSiteLaxMode {
					t.Error("session not isolated")
					return
				}
			}
		}()
	}
	wg.Wait()
	if w := serve(p, request("/api/reader")); w.Code != 401 || w.Body.Len() != 0 || p.upstream.Load() != 61 {
		t.Fatal("anonymous request inherited a login")
	}
}

func TestCDNIsolationAndReuse(t *testing.T) {
	for _, item := range []struct {
		label, uri, header, value string
		cached                    bool
	}{
		{"hashed", staticPath, "Vary", "Origin, Accept-Encoding", true},
		{"query", staticPath + "?u=12", "", "", false},
		{"cookie", staticPath, "Set-Cookie", "wr_id=abc", false},
		{"private", staticPath, "Cache-Control", "private", false},
		{"vary", staticPath, "Vary", "Cookie", false},
		{"unversioned", cdnPrefix + "/web/global.js", "", "", false},
	} {
		t.Run(item.label, func(t *testing.T) {
			p := trial(t, func(w http.ResponseWriter, r *http.Request) {
				if r.URL.Host != cdnHost || r.Header.Get("Cookie") != "" || r.Referer() != "" || r.Header.Get("Origin") != "" {
					t.Error("CDN received a private header")
				}
				w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
				if item.header != "" {
					w.Header().Set(item.header, item.value)
				}
				io.WriteString(w, "var n=123")
			})
			for _, user := range []string{"a", "b"} {
				r := request(item.uri)
				r.Header.Set("Cookie", "wr_id="+user)
				r.Header.Set("Referer", p.origin+"/web/reader")
				w := serve(p, r)
				if w.Code != 200 || w.Body.String() != "var n=123" || len(w.Result().Cookies()) != 0 || strings.Contains(w.Header().Get("Cache-Control"), "max-age") != item.cached {
					t.Fatal(w.Code, w.Header())
				}
			}
			if (p.upstream.Load() == 1) != item.cached {
				t.Fatal("incorrect cache reuse")
			}
		})
	}
}

func TestRoutes(t *testing.T) {
	p := trial(t, func(w http.ResponseWriter, r *http.Request) {
		switch r.URL.Path {
		case "/api/login":
			w.Header().Set("Location", "https://weread.qq.com/wrwebsimplenjlogic/shelf")
			w.WriteHeader(302)
		case "/api/out":
			w.Header().Set("Location", "https://example.org/login")
			w.WriteHeader(302)
		case "/api/large":
			w.Header().Set("Content-Length", "19000000")
		default:
			w.Header().Set("Content-Type", "text/html; charset=UTF-8")
			io.WriteString(w, `<body><img src="https://cdn.weread.qq.com/web/logo.png"></BODY>`)
		}
	})
	for _, uri := range []string{"/wrwebsimplenjlogic/reader?bc=1", "/wrwebsimplenjlogic/shelf", "/wrwebsimplenjlogic/login"} {
		w := serve(p, request(uri))
		if !strings.Contains(w.Body.String(), cdnPrefix+"/web/logo.png") || strings.Contains(w.Body.String(), p.assets.script) != strings.Contains(uri, "reader") {
			t.Fatal(w.Body.String())
		}
	}
	for _, item := range []struct {
		uri    string
		status int
	}{{"/api/login", 302}, {"/api/out", 502}, {"/api/large", 502}, {"/__wb__/settings", 404}, {"/__wb__/eips-refresh", 404}, {"/web/../api/x", 400}, {"//site/a", 400}, {"/web/%5Ctest", 400}, {"/__wb__/ink-fonts/unknown.woff", 404}} {
		w := serve(p, request(item.uri))
		if w.Code != item.status || w.Code == 302 && w.Header().Get("Location") != "/wrwebsimplenjlogic/shelf" {
			t.Error(item, w.Code)
		}
	}
	for _, mutate := range []func(*http.Request){
		func(r *http.Request) { r.RemoteAddr = "192.168.0.1:1010" },
		func(r *http.Request) { r.Host = "example.org" },
		func(r *http.Request) { r.Host = "127.0.0.1" }, // Non-default port is required.
		func(r *http.Request) { r.Header.Set("Origin", "https://example.org") },
		func(r *http.Request) { r.Header.Set("Referer", p.origin+".other/") },
	} {
		r := request("/api/login")
		mutate(r)
		if serve(p, r).Code != 403 {
			t.Error("source check missed")
		}
	}
	if p.upstream.Load() != 6 {
		t.Fatal("unexpected forwarding")
	}
}

func TestAssets(t *testing.T) {
	dir := t.TempDir()
	write := func(name, data string) {
		t.Helper()
		if err := os.WriteFile(filepath.Join(dir, name), []byte(data), 0600); err != nil {
			t.Fatal(err)
		}
	}
	write("文楷.woff", "wOFFsample")
	b, err := buildBundle(dir)
	if err != nil {
		t.Fatal(err)
	}
	p := trial(t, func(w http.ResponseWriter, r *http.Request) { t.Fatal("unexpected upstream") })
	p.assets = b
	r := request(b.script)
	r.Header.Set("Accept-Encoding", "gzip")
	w := serve(p, r)
	z, err := gzip.NewReader(w.Body)
	if err != nil {
		t.Fatal(err)
	}
	defer z.Close()
	data, err := io.ReadAll(z)
	if err != nil || !bytes.Contains(data, []byte("文楷")) || !bytes.Contains(data, fullJS) {
		t.Fatal("invalid JS")
	}
	r.Header.Set("If-None-Match", w.Header().Get("ETag"))
	if w := serve(p, r); w.Code != 304 || w.Body.Len() != 0 {
		t.Fatal("etag ignored")
	}
	r.Header.Set("Accept-Encoding", "gzip;q=0")
	if w := serve(p, r); w.Code != 200 || !bytes.Equal(w.Body.Bytes(), data) {
		t.Fatal("wrong variant")
	}
	for k := range b.files {
		if k == b.script {
			continue
		}
		if b.files[k].data != nil {
			t.Fatal("WOFF was eagerly loaded")
		}
		req := request(k)
		if legacyWebKitBuild && (strings.Contains(k, "%") || startupRoute(req) != "ink-font") {
			t.Fatal("unexpected Mesquite font path")
		}
		req.Header.Set("Range", "bytes=4-9")
		if w := serve(p, req); w.Code != 206 || w.Body.String() != "sample" {
			t.Fatal("font range failed")
		}
		if w := serve(p, request(k)); w.Body.String() != "wOFFsample" {
			t.Fatal("wrong font")
		}
	}
	write("文楷.woff", "wOFFchanged")
	for k := range b.files {
		if k != b.script && serve(p, request(k)).Code != 404 {
			t.Fatal("served changed file at old URL")
		}
	}
	next, err := buildBundle(dir)
	if err != nil || next.script == b.script {
		t.Fatal("stale font version")
	}
	write("invalid.woff", "garbage")
	fonts, err := buildBundle(dir)
	if err != nil {
		t.Fatal("font content should only be read on request", err)
	}
	p.assets = fonts
	for k, a := range fonts.files {
		if filepath.Base(a.fontPath) == "invalid.woff" && serve(p, request(k)).Code != 404 {
			t.Fatal("invalid WOFF served")
		}
	}
	write("fzys-v1.table", "invalid")
	if _, err := buildBundle(dir); err == nil {
		t.Error("accepted bad reference table")
	}

}

func TestEmbeddedInkFontOnColdAndCachedReader(t *testing.T) {
	const font = "https://" + cdnHost + inkFontPath
	const chunk = "https://" + cdnHost + "/web/other.js"
	p := trial(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/javascript; charset=utf-8")
		io.WriteString(w, `var css='@font-face{src:url(`+font+`)}',chunk='`+chunk+`';`)
	})
	for i := 0; i < 2; i++ {
		w := serve(p, request(staticPath))
		if w.Code != 200 || w.Body.String() != `var css='@font-face{src:url(`+cdnPrefix+inkFontPath+`)}',chunk='`+chunk+`';` {
			t.Fatal("reader font must stay same-origin without rewriting unrelated JavaScript URLs")
		}
	}
	if p.upstream.Load() != 1 {
		t.Fatal("reader script was not cached")
	}
}

func TestProxyDefaultPorts(t *testing.T) {
	const host = "127.0.0.1"
	const page = "/wrwebsimplenjlogic/reader?chapter=1"
	for _, tc := range []struct {
		scheme, port, otherScheme string
	}{
		{"http", ":80", "https"},
		{"https", ":443", "http"},
	} {
		t.Run(tc.scheme, func(t *testing.T) {
			p := trial(t, func(w http.ResponseWriter, r *http.Request) {
				if r.Header.Get("Origin") != "https://"+mainHost || r.Referer() != "https://"+mainHost+page {
					t.Error("incorrect upstream origin or referer")
				}
			})
			base := tc.scheme + "://" + host
			p.origin = base + tc.port
			for _, test := range []struct {
				host, origin, referer string
				want                  int
			}{
				{host, base, base, 200},
				{host + tc.port, base, p.origin, 200},
				{host, p.origin, base, 200},
				{host + ":8797", base, base, 403},
				{host, base + ":8797", base, 403},
				{host, tc.otherScheme + "://" + host, base, 403},
				{host, base, base + ":8797", 403},
				{host, base, base + ".example.org", 403},
			} {
				r := request("/api/reader")
				r.Method, r.Host = "POST", test.host
				if tc.scheme == "http" {
					r.TLS = nil
				}
				r.Header.Set("Origin", test.origin)
				r.Header.Set("Referer", test.referer+page)
				if got := serve(p, r).Code; got != test.want {
					t.Errorf("%+v: got %d", test, got)
				}
			}
		})
	}
}

func TestPublishedFontPage(t *testing.T) {
	assets, err := buildBundle("")
	if err != nil {
		t.Fatal(err)
	}
	p := newProxy("http://192.168.1.2:8797", netip.MustParsePrefix("0.0.0.0/0"), assets)
	for _, tc := range []struct {
		ip, host string
		code     int
	}{
		{"172.17.0.1", "192.168.1.2:8797", 200},
		{"192.168.1.3", "192.168.1.2:8797", 200},
		{"203.0.113.1", "192.168.1.2:8797", 403},
		{"172.17.0.1", "other.example:8797", 403},
	} {
		r := httptest.NewRequest("GET", "/fonts", nil)
		r.RemoteAddr, r.Host = tc.ip+":1234", tc.host
		w := serve(p, r)
		if w.Code != tc.code || tc.code == 200 && !strings.Contains(w.Body.String(), "STKai,STKaiti,Kaiti SC,serif") {
			t.Errorf("unexpected font page for %s %s: %d", tc.ip, tc.host, w.Code)
		}
	}
}

func TestPrivateInkFontCache(t *testing.T) {
	p := trial(t, func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/x-font-ttf")
		io.WriteString(w, "font")
	})
	for i := 0; i < 2; i++ {
		w := serve(p, request(cdnPrefix+inkFontPath))
		if w.Header().Get("Cache-Control") != "private, max-age=86400" || w.Body.String() != "font" {
			t.Fatal("wrong font policy")
		}
	}
	if p.upstream.Load() != 2 {
		t.Fatal("font retained by proxy")
	}
}

func TestRequestLimits(t *testing.T) {
	p := trial(t, func(w http.ResponseWriter, r *http.Request) { t.Fatal("unexpected upstream request") })
	r := request("/api/test")
	r.Method = "POST"
	if serve(p, r).Code != 403 {
		t.Fatal("missing origin")
	}
	r.Header.Set("Origin", p.origin)
	r.ContentLength = -1
	r.Body = io.NopCloser(strings.NewReader(strings.Repeat("x", maxRequest+1)))
	if serve(p, r).Code != 413 {
		t.Fatal("oversize POST")
	}
	for i := 0; i < 119; i++ {
		if serve(p, request("/")).Code != 302 {
			t.Fatal("unexpected limit")
		}
	}
	if serve(p, request("/")).Code != 429 {
		t.Fatal("rate limit missing")
	}
	p.windowEnd = time.Time{}
	if serve(p, request("/")).Code != 302 {
		t.Fatal("rate limit never resets")
	}
}

func TestTLSLoginAndConnectionReuse(t *testing.T) {
	var peers sync.Map
	upstream := httptest.NewTLSServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		peers.Store(r.RemoteAddr, true)
		if r.Method == "POST" {
			if r.Header.Get("Origin") != "https://weread.qq.com" {
				t.Error("bad upstream origin")
			}
			data, err := io.ReadAll(r.Body)
			if err != nil {
				t.Error(err)
				return
			}
			http.SetCookie(w, &http.Cookie{Name: "wr_session", Value: string(data), Path: "/", Domain: "weread.qq.com", Secure: true, HttpOnly: true})
			w.Header().Set("Location", "/api/shelf")
			w.WriteHeader(302)
			return
		}
		c, err := r.Cookie("wr_session")
		if err != nil {
			w.WriteHeader(401)
			return
		}
		io.WriteString(w, c.Value)
	}))
	defer upstream.Close()
	p := newProxy("", netip.MustParsePrefix("127.0.0.1/32"), bundle{})
	defer p.client.CloseIdleConnections()
	// Redirect only the test transport to the fixture. TLS remains verified.
	tr := p.client.Transport.(*http.Transport)
	tr.TLSClientConfig = upstream.Client().Transport.(*http.Transport).TLSClientConfig.Clone()
	tr.TLSClientConfig.ServerName = "127.0.0.1"
	tr.DialContext = func(ctx context.Context, network, addr string) (net.Conn, error) {
		if addr != mainHost+":443" {
			return nil, fmt.Errorf("unexpected host")
		}
		return (&net.Dialer{}).DialContext(ctx, network, upstream.Listener.Addr().String())
	}
	srv := httptest.NewUnstartedServer(p)
	p.origin = "https://" + srv.Listener.Addr().String()
	srv.StartTLS()
	defer srv.Close()
	users := map[string]*http.Client{}
	for _, name := range []string{"first", "second"} {
		jar, err := cookiejar.New(nil)
		if err != nil {
			t.Fatal(err)
		}
		c := &http.Client{Jar: jar, Transport: srv.Client().Transport, Timeout: 5 * time.Second}
		users[name] = c
		req, err := http.NewRequest("POST", srv.URL+"/api/login", strings.NewReader(name))
		if err != nil {
			t.Fatal(err)
		}
		req.Header.Set("Origin", srv.URL)
		resp, err := c.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		checkReader(t, resp, name)
	}
	count := 0
	peers.Range(func(_, _ any) bool { count++; return true })
	if count != 1 {
		t.Fatalf("expected one pooled TLS connection, got %d", count)
	}
	var wg sync.WaitGroup
	for name, c := range users {
		wg.Add(1)
		go func() {
			defer wg.Done()
			for i := 0; i < 10; i++ {
				resp, err := c.Get(srv.URL + "/api/shelf")
				if err != nil {
					t.Error(err)
					return
				}
				checkReader(t, resp, name)
			}
		}()
	}
	wg.Wait()
	resp, err := srv.Client().Get(srv.URL + "/api/shelf")
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != 401 {
		t.Fatal("anonymous client received private data")
	}
}

func checkReader(t *testing.T, resp *http.Response, want string) {
	t.Helper()
	defer resp.Body.Close()
	data, err := io.ReadAll(resp.Body)
	if err != nil || resp.StatusCode != 200 || string(data) != want {
		t.Errorf("wrong shelf (status %d)", resp.StatusCode)
	}
}

func TestLoopbackAliasSourceAllowed(t *testing.T) {
	p := newProxy("http://10.254.254.1:8797", netip.MustParsePrefix("10.254.254.1/32"), bundle{fontPage: []byte("ok")})
	for _, remote := range []string{"10.254.254.1:41001", "127.0.0.1:41002"} {
		r := httptest.NewRequest("GET", "/fonts", nil)
		r.RemoteAddr = remote
		r.Host = "10.254.254.1:8797"
		w := serve(p, r)
		if w.Code != 200 {
			t.Fatalf("expected 200 from %s, got %d", remote, w.Code)
		}
	}
	r := httptest.NewRequest("GET", "/fonts", nil)
	r.RemoteAddr = "192.168.1.50:41003"
	r.Host = "10.254.254.1:8797"
	if w := serve(p, r); w.Code != 403 {
		t.Fatalf("expected 403 from foreign LAN IP, got %d", w.Code)
	}
}
