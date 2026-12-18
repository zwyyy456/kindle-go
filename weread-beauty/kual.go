package main

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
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
}

const kindleOrigin = "http://10.254.254.1:8797"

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
	switch r.URL.Path {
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
