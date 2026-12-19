package main

import (
	"bufio"
	"bytes"
	"context"
	"crypto/tls"
	"crypto/x509"
	"errors"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"os"
	"os/exec"
	"path"
	"path/filepath"
	"strings"
	"syscall"
	"time"
)

func (p *proxy) configureKindle() {
	p.kual = true
	p.cdnSlots = make(chan struct{}, 4)
	p.client.Timeout = 90 * time.Second
	tr := p.client.Transport.(*http.Transport)
	tr.ResponseHeaderTimeout = 45 * time.Second
	tr.TLSHandshakeTimeout = 20 * time.Second
	if kindleExtraRoot != "" {
		roots, err := x509.SystemCertPool()
		if err != nil {
			roots = x509.NewCertPool()
		}
		if roots.AppendCertsFromPEM([]byte(kindleExtraRoot)) {
			if tr.TLSClientConfig == nil {
				tr.TLSClientConfig = &tls.Config{MinVersion: tls.VersionTLS12}
			}
			tr.TLSClientConfig.RootCAs = roots
			log.Print("Kindle proxy TLS: DigiCert Global Root G2 loaded")
		}
	}
}

const kindleOrigin = "http://10.254.254.1:8797"

// A Mesquite crash may leave an unfinished .part file, without the ELF
// header. The firmware logs the stack before generating that file. Only
// classify known subsystem names on Mesquite dump lines, never log frames.
func logMesquiteCrash(path string) {
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	stat, err := f.Stat()
	if err != nil || !stat.Mode().IsRegular() {
		return
	}
	const limit = 512 << 10
	lines := bufio.NewScanner(io.NewSectionReader(f, max(0, stat.Size()-limit), limit))
	var frames int
	var webkit, memory, graphics, font, script bool
	for lines.Scan() {
		line := lines.Bytes()
		if !bytes.Contains(line, []byte("dumpstack:mesquite:")) || !bytes.Contains(line, []byte("#")) {
			continue
		}
		frames++
		has := func(name string) bool { return bytes.Contains(line, []byte(name)) }
		webkit = webkit || has("libwebkit") || has("WebCore::")
		memory = memory || has("outOfMemory") || has("bad_alloc") || has("malloc_consolidate")
		graphics = graphics || has("libcairo") || has("libX11") || has("libgdk")
		font = font || has("libfreetype") || has("libpango") || has("libfontconfig")
		script = script || has("libjavascriptcore") || has("JSC::")
	}
	if frames > 0 {
		log.Printf("Recent Mesquite frames=%d webkit=%t memory=%t graphics=%t font=%t js=%t",
			frames, webkit, memory, graphics, font, script)
	}
}

// Mesquite can reject a download before our HTTP handler runs. Check only
// fixed firmware markers appended since launch. Never copy a system log line.
func logBrowserHandoff(path string, before os.FileInfo) {
	if before == nil || !before.Mode().IsRegular() {
		return
	}
	f, err := os.Open(path)
	if err != nil {
		return
	}
	defer f.Close()
	after, err := f.Stat()
	if err != nil || !os.SameFile(before, after) || after.Size() <= before.Size() {
		return
	}
	data, err := io.ReadAll(io.NewSectionReader(f, before.Size(), min(64<<10, after.Size()-before.Size())))
	if err != nil {
		return
	}
	has := func(marker string) bool { return bytes.Contains(data, []byte(marker)) }
	log.Printf("Mesquite markers: provided=%t restored=%t proxy_set=%t mime_rejected=%t octet_stream=%t local_denied=%t",
		has("navigating to provided URL"), has("navigating to last visited URL"),
		has("set proxy-uri to ["), has("Mime download rejected ["),
		has("Mime download rejected [application/octet-stream]"),
		has("cancel (unauthorized) local message:"))
}

// Bind a separate, short-lived control socket. Never probe an unrelated listener
// if another application already occupies the same port on 127.0.0.1.
func probeControl(ctx context.Context, addr string) error {
	ln, err := net.Listen("tcp4", addr)
	if err != nil {
		return fmt.Errorf("listen error=%s", networkError(err))
	}
	defer ln.Close()
	dialer := net.Dialer{Timeout: 2 * time.Second}
	conn, err := dialer.DialContext(ctx, "tcp4", ln.Addr().String())
	if err != nil {
		return fmt.Errorf("dial error=%s", networkError(err))
	}
	return conn.Close()
}

func (p *proxy) probeFonts(ctx context.Context, client *http.Client) (int, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodHead, p.origin+"/fonts", nil)
	if err != nil {
		return 0, err
	}
	resp, err := client.Do(req)
	if err != nil {
		log.Printf("Local probe: error=%s", networkError(err))
		return 0, err
	}
	resp.Body.Close()
	log.Printf("Local probe: status=%d", resp.StatusCode)
	return resp.StatusCode, nil
}

func loopbackRule(dir, action string) error {
	ctx, cancel := context.WithTimeout(context.Background(), 4*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/bin/sh", filepath.Join(dir, "loopback.sh"), action)
	cmd.Stderr = os.Stderr
	if err := cmd.Run(); err != nil {
		log.Printf("Loopback %s failed: %v", action, err)
		return err
	}
	return nil
}

// Only a TCP dial timeout on the Kindle alias warrants a temporary rule.
// The browser needs HTTP 200 even when no firewall adjustment is necessary.
func (p *proxy) checkLoopback(ctx context.Context, dir string, client *http.Client) (bool, error) {
	status, err := p.probeFonts(ctx, client)
	var op *net.OpError
	if p.origin == kindleOrigin && ctx.Err() == nil && errors.As(err, &op) && op.Op == "dial" && op.Timeout() {
		if loopbackRule(dir, "allow") != nil {
			return false, fmt.Errorf("Local TCP timeout, check loopback log")
		}
		status, err = p.probeFonts(ctx, client)
		loopbackRule(dir, "after")
		if status == http.StatusOK && err == nil {
			log.Print("Loopback: retry succeeded")
			return true, nil
		}
		log.Print("Loopback: retry unsuccessful, reverting")
		if loopbackRule(dir, "remove") != nil {
			return false, fmt.Errorf("Loopback cleanup failed")
		}
	}
	if err != nil {
		if errors.As(err, &op) && op.Op == "dial" && op.Timeout() {
			return false, fmt.Errorf("Local TCP timeout after retry")
		}
		return false, fmt.Errorf("Local HTTP probe failed: %s", networkError(err))
	}
	if status != http.StatusOK {
		return false, fmt.Errorf("Local HTTP probe returned %d", status)
	}
	return false, nil
}

// DHCP can populate /var/run/resolv.conf after the first shelf request.
// Retry only page reads and allow time for Go to recheck resolver settings.
func waitForKindleDNS(ctx context.Context, err error, attempt int) bool {
	var dns *net.DNSError
	if ctx.Err() != nil || !errors.As(err, &dns) {
		return false
	}
	resolver := "configured"
	if dns.Server == "" {
		resolver = "unknown"
	} else if host, _, err := net.SplitHostPort(dns.Server); err == nil && net.ParseIP(host).IsLoopback() {
		resolver = "loopback"
	}
	log.Printf("WebKit DNS: attempt=%d resolver=%s timeout=%t temporary=%t not_found=%t",
		attempt+1, resolver, dns.IsTimeout, dns.IsTemporary, dns.IsNotFound)
	delays := [...]time.Duration{2 * time.Second, 5 * time.Second, 7 * time.Second}
	if attempt >= len(delays) {
		return false
	}
	timer := time.NewTimer(delays[attempt])
	defer timer.Stop()
	select {
	case <-timer.C:
		return ctx.Err() == nil
	case <-ctx.Done():
		return false
	}
}

// HTTP errors can include private URLs. Report only the failure category.
func networkError(err error) string {
	var dns *net.DNSError
	var cert *tls.CertificateVerificationError
	var errno syscall.Errno
	var netErr net.Error
	switch {
	case errors.Is(err, context.Canceled):
		return "canceled"
	case errors.As(err, &dns):
		return "DNS"
	case errors.As(err, &cert):
		return "TLS certificate"
	case errors.As(err, &netErr) && netErr.Timeout():
		return "timeout"
	case errors.As(err, &errno):
		return errno.Error()
	default:
		return fmt.Sprintf("%T", err)
	}
}

type startupResponse struct {
	http.ResponseWriter
	id     uint64
	status int
}

func (w *startupResponse) WriteHeader(status int) {
	w.status = status
	w.ResponseWriter.WriteHeader(status)
}

func startupRoute(r *http.Request) string {
	if legacyWebKitBuild && strings.HasPrefix(r.URL.Path, "/__wb__/ink-fonts/") {
		return "ink-font"
	}
	if legacyWebKitBuild && strings.HasPrefix(r.URL.Path, kindleImagePrefix) {
		return "remote-image"
	}
	if readerPath.MatchString(r.URL.Path) {
		return "reader"
	}
	switch r.URL.Path {
	case "/__wb__/core.js":
		return "reader-core"
	case "/":
		return "home"
	case "/fonts":
		if r.Method == http.MethodHead {
			return "fonts-head"
		}
		return "fonts"
	case "/wrwebsimplenjlogic/shelf":
		return "shelf"
	case displayURL, displayURL + ".js":
		return "display"
	case loginPath:
		return "login"
	}
	name := strings.ToLower(r.URL.Path)
	switch path.Base(name) {
	case "qrcode":
		return "qr"
	case "weblogin", "getlogininfo":
		return "login-api"
	}
	switch path.Ext(name) {
	case ".js", ".mjs":
		return "script"
	case ".css":
		return "style"
	case ".png", ".jpeg", ".jpg", ".svg", ".gif", ".webp", ".ico", ".avif":
		return "image"
	case ".ttf", ".woff", ".woff2", ".otf":
		return "font"
	}
	if strings.HasPrefix(name, cdnPrefix+"/") {
		return "cdn-other"
	}
	if mainPath(name) {
		return "api"
	}
	return "other"
}
