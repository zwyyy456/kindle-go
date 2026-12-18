package main

import (
	"crypto/tls"
	"io"
	"log"
	"net/http"
	"net/http/httptrace"
	"sync"
	"time"
)

// The first requests are correlated by number, never by URL or login data.
// Transport hooks can run concurrently and even outlive the response.
type upstreamTiming struct {
	id                                       uint64
	start                                    time.Time
	mu                                       sync.Mutex
	tcpStart, tcpEnd, tlsStart, tlsEnd, sent time.Time
	reused                                   bool

	io.ReadCloser
	headers, lastRead time.Time
	bytes             int64
	status            int
	failure           string
}

func (t *upstreamTiming) trace(req *http.Request) *http.Request {
	stamp := func(dst *time.Time) {
		t.mu.Lock()
		*dst = time.Now()
		t.mu.Unlock()
	}
	hooks := &httptrace.ClientTrace{
		ConnectStart:      func(_, _ string) { stamp(&t.tcpStart) },
		ConnectDone:       func(_, _ string, _ error) { stamp(&t.tcpEnd) },
		TLSHandshakeStart: func() { stamp(&t.tlsStart) },
		TLSHandshakeDone:  func(tls.ConnectionState, error) { stamp(&t.tlsEnd) },
		GotConn: func(c httptrace.GotConnInfo) {
			t.mu.Lock()
			t.reused = c.Reused
			t.mu.Unlock()
		},
		WroteRequest: func(info httptrace.WroteRequestInfo) {
			if info.Err == nil {
				stamp(&t.sent)
			}
		},
	}
	return req.WithContext(httptrace.WithClientTrace(req.Context(), hooks))
}

func (t *upstreamTiming) response(resp *http.Response, err error) {
	t.headers = time.Now()
	if err != nil {
		t.failure = networkError(err)
		return
	}
	t.status = resp.StatusCode
	t.ReadCloser = resp.Body
	resp.Body = t
}

func (t *upstreamTiming) Read(b []byte) (int, error) {
	n, err := t.ReadCloser.Read(b)
	t.bytes += int64(n)
	t.lastRead = time.Now()
	if err != nil && err != io.EOF {
		t.failure = networkError(err)
	}
	return n, err
}

func (t *upstreamTiming) report(started time.Time) {
	t.mu.Lock()
	defer t.mu.Unlock()
	elapsed := func(start, end time.Time) int64 {
		if start.IsZero() || end.Before(start) {
			return 0
		}
		return end.Sub(start).Milliseconds()
	}
	result := "ok"
	if t.failure != "" {
		phase := "connect"
		switch {
		case t.status != 0:
			phase = "body"
		case !t.sent.IsZero():
			phase = "headers"
		case !t.tlsStart.IsZero():
			phase = "tls"
		}
		result = phase + "/" + t.failure
	}
	log.Printf("Upstream %d: status=%d result=%s reused=%t queue_ms=%d tcp_ms=%d tls_ms=%d headers_ms=%d body_ms=%d bytes=%d total_ms=%d",
		t.id, t.status, result, t.reused, elapsed(started, t.start), elapsed(t.tcpStart, t.tcpEnd),
		elapsed(t.tlsStart, t.tlsEnd), elapsed(t.sent, t.headers), elapsed(t.headers, t.lastRead),
		t.bytes, time.Since(started).Milliseconds())
}
