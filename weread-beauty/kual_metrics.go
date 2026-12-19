package main

import (
	_ "embed"
	"fmt"
	"log"
	"net/http"
	"os"
	"strconv"
	"strings"
	"time"
)

// Read only the two processes we launched. Missing counters on old kernels
// are distinguishable from a real zero. VmHWM is a process lifetime peak.
func memoryKiB(path, first, second string) (int, int) {
	a, b := -1, -1
	data, err := os.ReadFile(path)
	if err != nil {
		return a, b
	}
	for _, line := range strings.Split(string(data), "\n") {
		key, value, ok := strings.Cut(line, ":")
		if !ok || key != first && key != second {
			continue
		}
		parts := strings.Fields(value)
		if len(parts) != 2 || parts[1] != "kB" {
			continue
		}
		n, err := strconv.Atoi(parts[0])
		if err != nil || n < 0 {
			continue
		}
		if key == first {
			a = n
		} else {
			b = n
		}
	}
	return a, b
}

func (d *kindleDisplay) logReaderPerf(value string) bool {
	if len(value) > 84 {
		return false
	}
	limits := [...]int{999999999, 100, 4, 4, 1, 60000, 60000, 65535, 4096, 4096, 1}
	var m [len(limits)]int
	fields := strings.Split(value, ",")
	if len(fields) != len(m) {
		return false
	}
	for i, s := range fields {
		n, err := strconv.Atoi(s)
		if err != nil || n < 0 || n > limits[i] || strconv.Itoa(n) != s {
			return false
		}
		m[i] = n
	}
	events := [...]string{"select", "width_match", "unconfirmed", "turn", "no_swap"}
	faces := [...]string{"original", "system", "local", "woff", "cached_ttf"}
	rss, peak := -1, -1
	if d.cmd != nil && d.cmd.Process != nil {
		rss, peak = memoryKiB(fmt.Sprintf("/proc/%d/status", d.cmd.Process.Pid), "VmRSS", "VmHWM")
	}
	proxyRSS, proxyPeak := memoryKiB("/proc/self/status", "VmRSS", "VmHWM")
	free, cached := memoryKiB("/proc/meminfo", "MemFree", "Cached")
	log.Printf("WebKit perf: doc=%d seq=%d event=%s face=%s panel=%d elapsed_ms=%d map_ms=%d nodes=%d narrow=%d wide=%d match=%d webkit_rss_kib=%d webkit_hwm_kib=%d proxy_rss_kib=%d proxy_hwm_kib=%d free_kib=%d cached_kib=%d",
		m[0], m[1], events[m[2]], faces[m[3]], m[4], m[5], m[6], m[7], m[8], m[9], m[10], rss, peak, proxyRSS, proxyPeak, free, cached)
	return true
}

//go:embed core/kindle-metrics.js
var typeMetricsJS string

//go:embed core/kindle-quote.js
var quoteMeasureJS string

// Font diagnostics are served only to the independent WebKit host. Do not
// accept raw font names, document text, offsets or WebKit error strings.
func logTypeMetrics(value string) bool {
	if len(value) > 200 {
		return false
	}
	var m [24]int
	fields := strings.Split(value, ",")
	if len(fields) != len(m) {
		return false
	}
	limits := [...]int{999999999, 86400000, 4, 1, 2, 2, 1, 2}
	const missing = -999999
	for i, field := range fields {
		n, err := strconv.Atoi(field)
		if err != nil || strconv.Itoa(n) != field {
			return false
		}
		switch {
		case i < len(limits):
			if n < 0 || n > limits[i] {
				return false
			}
		case i%8 == 0:
			if n < 0 || n > 6 {
				return false
			}
		default:
			if n != missing && (n > 409600 || n < -409600 || n < 0 && i%8 != 2 && i%8 != 6) {
				return false
			}
		}
		m[i] = n
	}
	phases := [...]string{"load", "collect", "paint", "change", "settled"}
	faces := [...]string{"unknown", "fzys", "song", "hei", "extension", "default", "other"}
	fonts := [...]string{"unsupported", "loading", "idle"}
	px := func(n int) string {
		if n == missing {
			return "na"
		}
		return strconv.FormatFloat(float64(n)/100, 'f', 2, 64)
	}
	sample := func(s []int) string {
		if s[0] == 0 && s[3] == missing {
			return "none"
		}
		return fmt.Sprintf("[%s size=%s indent=%s measured=%s box=%s advance=%s dx=%s scroll=%s]",
			faces[s[0]], px(s[1]), px(s[2]), px(s[3]), px(s[4]), px(s[5]), px(s[6]), px(s[7]))
	}
	log.Printf("WebKit glyph: doc=%d ms=%d phase=%s hook=%d enabled=%d indent=%d panel=%d fonts=%s open=%s close=%s",
		m[0], m[1], phases[m[2]], m[3], m[4], m[5], m[6], fonts[m[7]], sample(m[8:16]), sample(m[16:24]))
	return true
}

// Track the HTTP handoff even after the normal 48-request startup trace.
// A completed transfer does not establish that WebKit has applied the face.
type fontTransfer struct {
	startupResponse
	bytes int64
}

func (f *fontTransfer) Write(data []byte) (int, error) {
	n, err := f.ResponseWriter.Write(data)
	f.bytes += int64(n)
	return n, err
}

func traceFont(w http.ResponseWriter, r *http.Request, id uint64) (http.ResponseWriter, func()) {
	var face string
	switch {
	case r.URL.Path == cdnPrefix+inkFontPath:
		face = "fzys"
	case strings.HasPrefix(r.URL.Path, "/__wb__/ink-fonts/"):
		face = "extension"
	default:
		return w, nil
	}
	start := time.Now()
	log.Printf("WebKit font: request=%d face=%s start_ms=%d", id, face, start.UnixMilli()%1000000000)
	f := &fontTransfer{startupResponse: startupResponse{ResponseWriter: w, status: http.StatusOK}}
	return f, func() {
		log.Printf("WebKit font: request=%d face=%s end_ms=%d elapsed_ms=%d status=%d bytes=%d", id, face,
			time.Now().UnixMilli()%1000000000, time.Since(start).Milliseconds(), f.status, f.bytes)
	}
}
