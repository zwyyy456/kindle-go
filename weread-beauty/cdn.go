package main

import (
	"bytes"
	"io"
	"net/http"
	"regexp"
	"strings"
	"sync"
	"time"
)

// Only fingerprinted, anonymous reader resources can enter the shared cache.
// Never key a personalized response by URL, IP, account name or cookie.
var versionedCDN = regexp.MustCompile(`^/web/wrwebsimplenjlogic/(server|client)/([A-Za-z0-9_-]+/)*([A-Za-z0-9_-]+\.)?[a-f0-9]{6,64}\.(js|css|png|jpg|woff2?)$`)

const maxCDNFile = 2 << 20
const inkFontPath = "/app/assets/test-font/fzys_reversed.ttf"

type cdnEntry struct {
	typ   string
	data  []byte
	until time.Time
}

type cdnCache struct {
	mu      sync.Mutex
	entries map[string]cdnEntry
}

func (c *cdnCache) get(key string) (cdnEntry, bool) {
	c.mu.Lock()
	defer c.mu.Unlock()
	v, ok := c.entries[key]
	if ok && time.Now().After(v.until) {
		delete(c.entries, key)
		ok = false
	}
	return v, ok
}

func (c *cdnCache) put(key, typ string, data []byte) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.entries == nil {
		c.entries = make(map[string]cdnEntry)
	}
	// FIFO, at most 16 files of 2 MiB each. Duplicate misses need no shared request context.
	if len(c.entries) >= 16 {
		var oldest string
		for k, v := range c.entries {
			if oldest == "" || v.until.Before(c.entries[oldest].until) {
				oldest = k
			}
		}
		delete(c.entries, oldest)
	}
	c.entries[key] = cdnEntry{typ: typ, data: data, until: time.Now().Add(time.Hour)}
}

// Do not override explicit upstream caching policies or vary by viewer headers.
func cacheable(resp *http.Response, mt, name string) bool {
	if resp.StatusCode != 200 ||
		len(resp.Header.Values("Set-Cookie")) != 0 || len(resp.Header.Values("Cache-Control")) != 0 ||
		resp.Header.Get("Expires") != "" || resp.Header.Get("Pragma") != "" {
		return false
	}
	for _, v := range resp.Header.Values("Vary") {
		for _, field := range strings.Split(v, ",") {
			switch strings.ToLower(strings.TrimSpace(field)) {
			case "accept-encoding", "origin", "access-control-request-headers", "access-control-request-method":
			default:
				return false
			}
		}
	}
	if name == inkFontPath {
		return mt == "application/x-font-ttf" || mt == "font/ttf"
	}
	if resp.ContentLength > maxCDNFile {
		return false
	}
	switch mt {
	case "application/javascript", "text/javascript", "text/css", "image/png", "image/jpeg", "font/woff", "font/woff2":
	default:
		return false
	}
	return true
}

type cacheCapture struct {
	buf      bytes.Buffer
	overflow bool
}

func (c *cacheCapture) Write(b []byte) (int, error) {
	if c.overflow || c.buf.Len()+len(b) > maxCDNFile {
		c.overflow = true
		return len(b), nil
	}
	return c.buf.Write(b)
}

func (p *proxy) sendCDN(w http.ResponseWriter, r *http.Request, typ, key string, src io.Reader) {
	w.Header().Set("Cache-Control", "private, max-age=86400")
	// The original multi-megabyte face stays only in the browser cache.
	if key == inkFontPath || (legacyWebKitBuild && p.kual) {
		p.stream(w, r, 200, typ, src)
		return
	}
	var capture cacheCapture
	p.stream(w, r, 200, typ, io.TeeReader(src, &capture))
	if !capture.overflow {
		p.cdn.put(key, typ, capture.buf.Bytes())
	}
}
