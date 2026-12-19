// Only compiled into the KPW1 diagnostic build of Go 1.22.12 net/http.
package http

import (
	"errors"
	"io"
	"log"
	"net"
	"net/url"
	"strings"
	"sync/atomic"
)

var kpw1Reads atomic.Uint32

// Report only comparisons with the two fixed launcher targets, even if
// header validation subsequently fails. Never print a URL or header value.
func kpw1ReportTarget(req *Request, hosts []string) {
	if kpw1Reads.Load() >= 8 {
		return
	}
	const endpoint = "10.254.254.1:8797"
	path := "other"
	switch req.RequestURI {
	case "/":
		path = "root"
	case "/fonts":
		path = "fonts"
	case "http://" + endpoint + "/":
		path = "absolute-root"
	case "http://" + endpoint + "/fonts":
		path = "absolute-fonts"
	}
	log.Printf("KPW1 URL: get=%t target=%s hosts=%d host_match=%t",
		req.Method == "GET", path, len(hosts), len(hosts) == 1 && hosts[0] == endpoint)
}

// Never log err itself. It can contain the request target or an entire header.
func kpw1ReportRead(c *conn, w *response, err error) {
	if kpw1Reads.Load() >= 8 || kpw1Reads.Add(1) > 8 {
		return
	}
	if err == nil {
		switch {
		case w.req.Header.Get("Expect") != "" && !w.req.expectsContinue():
			log.Print("KPW1 HTTP: expectation-failed")
		case w.req.Method == "OPTIONS" && w.req.RequestURI == "*":
			log.Print("KPW1 HTTP: server-options")
		default:
			log.Print("KPW1 HTTP: parsed")
		}
		return
	}
	// readRequest resets the limit to infinity after parsing the request line
	// and MIME headers. In that case validation failed with data already read.
	data := c.r.remain != c.server.initialReadLimitSize()
	log.Printf("KPW1 HTTP: reason=%s data=%t buffered=%d", kpw1Reason(err), data, c.bufr.Buffered())
}

func kpw1Reason(err error) string {
	var timeout net.Error
	var target *url.Error
	switch {
	case err == io.EOF:
		return "eof"
	case err == io.ErrUnexpectedEOF:
		return "truncated"
	case err == errTooLarge:
		return "headers-too-large"
	case isUnsupportedTEError(err):
		return "transfer-encoding"
	case errors.As(err, &target):
		return "request-uri"
	case errors.As(err, &timeout) && timeout.Timeout():
		return "timeout"
	case isCommonNetReadError(err):
		return "socket-read"
	}
	if status, ok := err.(statusError); ok {
		switch status.text {
		case "missing required Host header", "malformed Host header", "invalid header name",
			"invalid header value", "unsupported protocol version":
			return strings.ReplaceAll(status.text, " ", "-")
		}
	}
	msg := err.Error()
	for _, prefix := range []string{"too many Host headers", "invalid method", "malformed HTTP request",
		"malformed HTTP version", "malformed MIME header initial line", "bad Content-Length",
		"invalid empty Content-Length", "http: message cannot contain multiple Content-Length"} {
		if strings.HasPrefix(msg, prefix) {
			return strings.ReplaceAll(prefix, " ", "-")
		}
	}
	if line, ok := strings.CutPrefix(msg, "malformed MIME header line: "); ok {
		key, value, found := strings.Cut(line, ":")
		switch {
		case !found:
			return "header-missing-colon"
		case strings.ContainsAny(key, " \t"):
			return "header-name-space"
		case strings.ContainsRune(value, 0):
			return "header-value-nul"
		case strings.IndexFunc(value, func(r rune) bool { return r < 32 && r != '\t' || r == 127 }) >= 0:
			return "header-value-control"
		default:
			return "malformed-header-name"
		}
	}
	return "other"
}
