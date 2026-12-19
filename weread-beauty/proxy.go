package main

import (
	"bytes"
	"compress/gzip"
	"context"
	"fmt"
	"io"
	"log"
	"mime"
	"net/http"
	"net/netip"
	"net/url"
	"path"
	"regexp"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

const (
	mainHost    = "weread.qq.com"
	cdnHost     = "cdn.weread.qq.com"
	kindleAgent = "Mozilla/5.0 (X11; U; Linux armv7l like Android; en-us) AppleWebKit/531.2+ (KHTML, like Gecko) Version/5.0 Safari/533.2+ Kindle/3.0+"
	maxRequest  = 1 << 20
	maxResponse = 12 << 20
	maxPage     = 4 << 20
)

type proxy struct {
	kual      bool
	display   *kindleDisplay
	cdnSlots  chan struct{}
	origin    string
	network   netip.Prefix
	assets    bundle
	client    *http.Client
	mu        sync.Mutex
	active    map[netip.Addr]int
	total     int
	windowEnd time.Time
	recent    map[netip.Addr]int
	cdn       cdnCache

	requests, upstream, hits, rejected, failures, bytesOut atomic.Uint64
}

func newProxy(origin string, network netip.Prefix, assets bundle) *proxy {
	tr := http.DefaultTransport.(*http.Transport).Clone()
	tr.Proxy = nil
	tr.MaxIdleConnsPerHost = 16
	tr.MaxConnsPerHost = 32
	tr.ResponseHeaderTimeout = 15 * time.Second
	tr.MaxResponseHeaderBytes = 64 << 10
	// Pool connections only. The browser owns its own login, even behind a shared IP.
	client := &http.Client{Transport: tr, Timeout: 30 * time.Second, CheckRedirect: func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }}
	return &proxy{origin: origin, network: network, assets: assets, client: client, active: make(map[netip.Addr]int)}
}

// IP addresses are used only for load shedding, never to identify a reader.
func (p *proxy) enter(ip netip.Addr) bool {
	p.mu.Lock()
	defer p.mu.Unlock()
	now := time.Now()
	if !now.Before(p.windowEnd) {
		p.windowEnd = now.Add(10 * time.Second)
		p.recent = make(map[netip.Addr]int)
	}
	if p.total >= 48 || p.active[ip] >= 12 || p.recent[ip] >= 120 || (p.recent[ip] == 0 && len(p.recent) >= 1024) {
		return false
	}
	p.recent[ip]++
	p.total++
	p.active[ip]++
	return true
}

func (p *proxy) leave(ip netip.Addr) {
	p.mu.Lock()
	defer p.mu.Unlock()
	p.total--
	p.active[ip]--
	if p.active[ip] == 0 {
		delete(p.active, ip)
	}
}

// The configured endpoint always includes a port. Browsers may omit the
// scheme's default port independently in Host, Origin and Referer.
func (p *proxy) sameOrigin(origin string) bool {
	return origin == p.origin ||
		strings.HasPrefix(origin, "http://") && origin+":80" == p.origin ||
		strings.HasPrefix(origin, "https://") && origin+":443" == p.origin
}

func (p *proxy) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	n := p.requests.Add(1)
	webKit := legacyWebKitBuild && p.kual && p.display != nil && p.display.profile != ""
	if webKit && r.Method == "GET" {
		var finish func()
		if w, finish = traceFont(w, r, n); finish != nil {
			defer finish()
		}
	}
	if p.kual && n <= 48 {
		out := &startupResponse{ResponseWriter: w, id: n, status: http.StatusOK}
		w = out
		route := startupRoute(r)
		log.Printf("Request %d: route=%s", n, route)
		defer func() { log.Printf("Response %d: status=%d", n, out.status) }()
	}
	h := w.Header()
	h.Set("Cache-Control", "private, no-store")
	h.Set("Referrer-Policy", "same-origin")
	h.Set("X-Content-Type-Options", "nosniff")
	h.Set("X-Frame-Options", "DENY")
	addr, err := netip.ParseAddrPort(r.RemoteAddr)
	scheme := "http"
	if r.TLS != nil {
		scheme = "https"
	}
	sources := r.Header.Values("Origin")
	if err != nil || (!addr.Addr().IsPrivate() && !addr.Addr().IsLoopback()) ||
		(!addr.Addr().IsLoopback() && !p.network.Contains(addr.Addr())) || !p.sameOrigin(scheme+"://"+r.Host) ||
		len(sources) > 1 || len(sources) == 1 && !p.sameOrigin(sources[0]) || r.Header.Get("Sec-Fetch-Site") == "cross-site" {
		http.Error(w, "Forbidden", 403)
		return
	}
	var refPath string
	if ref := r.Referer(); ref != "" {
		rest, validScheme := strings.CutPrefix(ref, scheme+"://")
		host, path, hasPath := strings.Cut(rest, "/")
		if !validScheme || !hasPath || !p.sameOrigin(scheme+"://"+host) {
			http.Error(w, "Forbidden", 403)
			return
		}
		refPath = "/" + path
	}
	if r.Method != "GET" && r.Method != "HEAD" && r.Method != "POST" {
		http.Error(w, "Method not allowed", 405)
		return
	}
	if r.Method == "POST" && len(sources) == 0 && refPath == "" {
		http.Error(w, "Missing origin", 403)
		return
	}
	if r.URL.IsAbs() || r.URL.Host != "" || !cleanPath(r.URL.Path) || len(r.RequestURI) > 8192 {
		http.Error(w, "Invalid path", 400)
		return
	}
	if r.ContentLength > maxRequest {
		http.Error(w, "Request too large", 413)
		return
	}
	if r.Method != "POST" && r.ContentLength != 0 {
		http.Error(w, "Unexpected body", 400)
		return
	}
	if !p.enter(addr.Addr()) {
		p.rejected.Add(1)
		h.Set("Retry-After", "10")
		http.Error(w, "Too many requests", 429)
		return
	}
	defer p.leave(addr.Addr())
	name := r.URL.Path
	if p.kual && p.display != nil {
		switch name {
		case displayURL:
			p.display.serve(w, r)
			return
		case displayURL + ".js":
			if r.Method != "GET" {
				http.Error(w, "Method not allowed", 405)
				return
			}
			w.Header().Set("Content-Type", "application/javascript")
			if webKit {
				io.WriteString(w, "(function () {\n")
				// Only KPW1 has confirmed narrow default quote measurements.
				if p.display.model == "KPW1" {
					io.WriteString(w, quoteMeasureJS)
				}
				io.WriteString(w, typeMetricsJS)
			}
			w.Write(displayJS)
			if webKit {
				io.WriteString(w, "\n})();")
			}
			return
		}
	}
	if r.Method != "POST" {
		if name == "/" {
			h.Set("Location", "/wrwebsimplenjlogic/shelf")
			w.WriteHeader(302)
			return
		}
		if name == "/fonts" {
			w.Header().Set("Content-Type", "text/html; charset=utf-8")
			http.ServeContent(w, r, "", time.Time{}, bytes.NewReader(p.assets.fontPage))
			return
		}
		if a, ok := p.assets.files[r.URL.RequestURI()]; ok {
			a.serve(w, r)
			return
		}
		if legacyWebKitBuild && p.kual && strings.HasPrefix(name, "/__wb__/ink-fonts/") {
			log.Print("Kindle extension font URL not in current manifest")
		}
	}
	image := legacyWebKitBuild && p.kual && strings.HasPrefix(name, kindleImagePrefix)
	cdn := image || strings.HasPrefix(name, cdnPrefix+"/")
	if cdn && r.Method == "POST" {
		http.Error(w, "Read only", 405)
		return
	}
	if !cdn && !mainPath(name) {
		http.NotFound(w, r)
		return
	}
	p.forward(w, r, cdn, refPath)
}

func cleanPath(s string) bool {
	return strings.HasPrefix(s, "/") && !strings.ContainsAny(s, "\\%\r\n\x00") && (path.Clean(s) == s || path.Clean(s)+"/" == s && s != "//")
}

func mainPath(s string) bool {
	return strings.HasPrefix(s, "/wrwebsimplenjlogic/") || strings.HasPrefix(s, "/web/") ||
		strings.HasPrefix(s, "/api/") || strings.HasPrefix(s, "/wrwebsimple/")
}

func localLocation(base *url.URL, value string) (string, error) {
	u, err := base.Parse(value)
	if err != nil || u.User != nil || (u.Scheme != "https" && u.Scheme != "http") || !cleanPath(u.Path) {
		return "", fmt.Errorf("invalid redirect")
	}
	switch u.Host {
	case cdnHost:
		u.Path = cdnPrefix + u.Path
		u.RawPath = ""
	case mainHost, "ink.weread.qq.com":
		if u.Path != "/" && !mainPath(u.Path) {
			return "", fmt.Errorf("invalid redirect path")
		}
	default:
		return "", fmt.Errorf("unexpected redirect host")
	}
	return u.RequestURI(), nil
}

func (p *proxy) forward(w http.ResponseWriter, r *http.Request, cdn bool, refPath string) {
	target := *r.URL
	target.Scheme = "https"
	target.Host = mainHost
	if legacyWebKitBuild && p.kual && strings.HasPrefix(target.Path, kindleImagePrefix) {
		host, file, _ := strings.Cut(strings.TrimPrefix(target.Path, kindleImagePrefix), "/")
		if !kindleImageHost(host) || file == "" {
			http.NotFound(w, r)
			return
		}
		target.Host, target.Path, target.RawPath = host, "/"+file, ""
	} else if cdn {
		target.Host = cdnHost
		target.Path = strings.TrimPrefix(target.Path, cdnPrefix)
		target.RawPath = ""
	}
	public := target.Host == cdnHost && r.Method == "GET" && target.RawQuery == "" && (versionedCDN.MatchString(target.Path) || target.Path == inkFontPath)
	if public {
		if item, ok := p.cdn.get(target.Path); ok {
			p.hits.Add(1)
			w.Header().Set("Content-Type", item.typ)
			w.Header().Set("Cache-Control", "private, max-age=86400")
			mt, _, _ := mime.ParseMediaType(item.typ)
			p.stream(w, r, 200, mt, bytes.NewReader(item.data))
			return
		}
	}
	var body io.Reader
	if r.Method == "POST" {
		data, err := io.ReadAll(http.MaxBytesReader(w, r.Body, maxRequest))
		if err != nil {
			http.Error(w, "Invalid or oversized request", 413)
			return
		}
		body = bytes.NewReader(data)
	}
	req, err := http.NewRequestWithContext(r.Context(), r.Method, target.String(), body)
	if err != nil {
		http.Error(w, "Invalid request", 400)
		return
	}
	req.Header.Set("User-Agent", kindleAgent)
	for _, k := range []string{"Accept", "Accept-Language", "Content-Type", "X-Requested-With"} {
		if v := r.Header.Get(k); !public && v != "" {
			req.Header.Set(k, v)
		}
	}
	if !cdn {
		// Cookies have no port isolation. Never send another local application's cookies upstream.
		for _, c := range r.Cookies() {
			if strings.HasPrefix(c.Name, "wr_") {
				req.AddCookie(c)
			}
		}
		if r.Header.Get("Origin") != "" {
			req.Header.Set("Origin", "https://"+mainHost)
		}
		if refPath != "" {
			req.Header.Set("Referer", "https://"+mainHost+refPath)
		}
	}
	started := time.Now()
	// Limit concurrent CDN streams even over multiplexed HTTP/2. Login API
	// requests never wait for an asset slot. Queue time counts toward the limit.
	if cdn && p.cdnSlots != nil {
		ctx, cancel := context.WithTimeout(req.Context(), p.client.Timeout)
		defer cancel()
		select {
		case p.cdnSlots <- struct{}{}:
			defer func() { <-p.cdnSlots }()
		case <-ctx.Done():
			if p.failures.Load() < 8 {
				log.Printf("CDN queue: route=%s error=%s", startupRoute(r), networkError(ctx.Err()))
			}
			p.badGateway(w)
			return
		}
		req = req.WithContext(ctx)
	}
	var timing *upstreamTiming
	if out, ok := w.(*startupResponse); ok {
		timing = &upstreamTiming{id: out.id, start: time.Now()}
		req = timing.trace(req)
		defer timing.report(started)
	}
	windowPage := legacyWebKitBuild && p.kual && p.display != nil && p.display.profile != "" && r.Method == "GET" &&
		(r.URL.Path == "/wrwebsimplenjlogic/shelf" || r.URL.Path == loginPath || readerPath.MatchString(r.URL.Path))
	if windowPage {
		ctx, cancel := context.WithTimeout(req.Context(), p.client.Timeout)
		defer cancel()
		req = req.WithContext(ctx)
	}
	var resp *http.Response
	for attempt := 0; ; attempt++ {
		p.upstream.Add(1)
		resp, err = p.client.Do(req)
		if !windowPage || err == nil || !waitForKindleDNS(req.Context(), err, attempt) {
			break
		}
	}
	if timing != nil {
		timing.response(resp, err)
	}
	if err != nil {
		if timing == nil && p.kual && p.failures.Load() < 8 {
			log.Printf("Upstream: route=%s error=%s", startupRoute(r), networkError(err))
		}
		if windowPage {
			p.windowNetworkError(w, err)
		} else {
			p.badGateway(w)
		}
		return
	}
	defer resp.Body.Close()
	p.respond(w, r, resp, &target, cdn, public)
}

func (p *proxy) respond(w http.ResponseWriter, r *http.Request, resp *http.Response, target *url.URL, cdn, public bool) {
	if legacyWebKitBuild && cdn && target.Host != cdnHost {
		p.serveKindleImage(w, r, resp)
		return
	}
	if enc := resp.Header.Get("Content-Encoding"); resp.ContentLength > maxResponse || enc != "" && enc != "identity" {
		p.badGateway(w)
		return
	}
	if v := resp.Header.Get("Location"); v != "" {
		loc, err := localLocation(target, v)
		if err != nil {
			p.badGateway(w)
			return
		}
		w.Header().Set("Location", loc)
	}
	typ := resp.Header.Get("Content-Type")
	mt, _, _ := mime.ParseMediaType(typ)
	if cdn && mt == "text/html" {
		p.badGateway(w)
		return
	}
	hasBody := r.Method != "HEAD" && resp.StatusCode != 204 && resp.StatusCode != 304
	var src io.Reader = resp.Body
	readerJS := cdn && strings.HasPrefix(target.Path, "/web/wrwebsimplenjlogic/") &&
		(mt == "application/javascript" || mt == "text/javascript")
	if hasBody && (mt == "text/html" || mt == "text/css" || readerJS) {
		data, err := io.ReadAll(io.LimitReader(resp.Body, maxPage+1))
		if err != nil || len(data) > maxPage {
			p.badGateway(w)
			return
		}
		src = strings.NewReader(p.rewrite(string(data), mt, r.URL.Path))
	}
	h := w.Header()
	if typ != "" {
		h.Set("Content-Type", typ)
	}
	if !cdn {
		for _, c := range resp.Cookies() {
			if !strings.HasPrefix(c.Name, "wr_") {
				continue
			}
			c.Domain = ""
			c.Secure = r.TLS != nil
			if c.SameSite != http.SameSiteStrictMode {
				c.SameSite = http.SameSiteLaxMode
			}
			http.SetCookie(w, c)
		}
	} else if public && cacheable(resp, mt, target.Path) {
		p.sendCDN(w, r, mt, target.Path, src)
		return
	}
	if !hasBody {
		w.WriteHeader(resp.StatusCode)
		return
	}
	p.stream(w, r, resp.StatusCode, mt, src)
}

func (p *proxy) stream(w http.ResponseWriter, r *http.Request, status int, mt string, src io.Reader) {
	h := w.Header()
	text := strings.HasPrefix(mt, "text/") || mt == "application/json" || mt == "application/javascript"
	var out io.Writer = w
	var gz *gzip.Writer
	if text {
		h.Set("Vary", "Accept-Encoding")
		if acceptsGzip(r) {
			h.Set("Content-Encoding", "gzip")
			gz, _ = gzip.NewWriterLevel(w, gzip.BestSpeed)
			out = gz
		}
	}
	w.WriteHeader(status)
	n, err := io.Copy(out, io.LimitReader(src, maxResponse))
	p.bytesOut.Add(uint64(n))
	if n == maxResponse && err == nil {
		var extra [1]byte
		if _, e := io.ReadFull(src, extra[:]); e != io.EOF {
			err = fmt.Errorf("response over limit")
		}
	}
	if err == nil && gz != nil {
		err = gz.Close()
	}
	if err != nil {
		// A partial stream must never become a successful cache entry.
		p.failures.Add(1)
		panic(http.ErrAbortHandler)
	}
}

func (p *proxy) badGateway(w http.ResponseWriter) {
	p.failures.Add(1)
	http.Error(w, "WeRead upstream unavailable", 502)
}

const loginPath = "/wrwebsimplenjlogic/login"

// The login page preloads the entire reader font before its small images.
// Leave @font-face intact so later reading still loads the font on demand.
var loginFontPreload = regexp.MustCompile(`(?i)<link\s+rel=["']preload["']\s+href=["']` + regexp.QuoteMeta(cdnPrefix+inkFontPath) + `["']\s+as=["']font["']\s*/?>`)

var readerPath = regexp.MustCompile(`^/(wrwebsimplenjlogic|web|wrwebsimple)/reader(/|$)`)
var headStart = regexp.MustCompile(`(?i)<head\s*>`)
var bodyEnd = regexp.MustCompile(`(?i)</body\s*>`)
var resources = strings.NewReplacer("https://cdn.weread.qq.com/", cdnPrefix+"/", "//cdn.weread.qq.com/", cdnPrefix+"/")
var origins = strings.NewReplacer("https://weread.qq.com/", "/", "https://ink.weread.qq.com/", "/")

// Mesquite cannot verify the CDN's newer TLS chain. Nuxt serializes URLs
// with escaped slashes in page data and loads further chunks from JS.
var mesquiteResources = strings.NewReplacer(
	"https://cdn.weread.qq.com/web/wrwebsimplenjlogic/", cdnPrefix+"/web/wrwebsimplenjlogic/",
	"src:url(https://rescdn.qqmail.com/weread/assets/mini_program/SourceHanSerifCN-Bold.ttf) format(\"truetype\")", "src:local(STSong)",
)

func (p *proxy) rewrite(s, mt, name string) string {
	if legacyWebKitBuild && p.kual {
		s = mesquiteResources.Replace(s)
		s = kindleImages.Replace(s)
	}
	// Reader bundles also embed @font-face in JavaScript strings.
	if mt == "application/javascript" || mt == "text/javascript" {
		return strings.ReplaceAll(s, "https://"+cdnHost+inkFontPath, cdnPrefix+inkFontPath)
	}
	s = resources.Replace(s)
	if mt != "text/html" {
		return s
	}
	s = origins.Replace(s)
	if legacyWebKitBuild && p.kual && name == "/wrwebsimplenjlogic/shelf" {
		s = localShelfImages(s)
	}
	if p.kual && name == loginPath {
		s = loginFontPreload.ReplaceAllString(s, "")
	}
	reader := readerPath.MatchString(name)
	tag := ""
	if p.kual && p.display != nil && (reader || name == loginPath || name == "/wrwebsimplenjlogic/shelf") {
		tag = p.display.scriptTag(reader)
		// Ask for fullscreen before the shelf measures its viewport. Keep
		// the same authenticated display protocol as every other page.
		if name == "/wrwebsimplenjlogic/shelf" {
			if idx := headStart.FindStringIndex(s); idx != nil {
				return s[:idx[1]] + tag + s[idx[1]:]
			}
		}
	}
	if reader {
		attr := ""
		if legacyWebKitBuild && p.kual {
			attr = ` id="wb-direct-turn"`
		}
		tag += `<script` + attr + ` src="` + p.assets.script + `"></script>`
	}
	if tag == "" {
		return s
	}
	if idx := bodyEnd.FindStringIndex(s); idx != nil {
		return s[:idx[0]] + tag + s[idx[0]:]
	}
	return s + tag
}
