// Command weread-beauty serves the ink reader on one trusted local interface.
package main

import (
	"context"
	"crypto/tls"
	"errors"
	"flag"
	"fmt"
	"io"
	"log"
	"net"
	"net/http"
	"net/netip"
	"os"
	"os/signal"
	"path/filepath"
	"sync/atomic"
	"syscall"
	"time"
)

func localNetwork(addr netip.Addr) (netip.Prefix, error) {
	if addr.IsLoopback() {
		return netip.PrefixFrom(addr, addr.BitLen()), nil
	}
	if !addr.IsPrivate() || !addr.Is4() {
		return netip.Prefix{}, fmt.Errorf("use a private IPv4 address or loopback")
	}
	interfaces, err := net.InterfaceAddrs()
	if err != nil {
		return netip.Prefix{}, err
	}
	for _, a := range interfaces {
		p, err := netip.ParsePrefix(a.String())
		if err == nil && p.Addr() == addr {
			return p.Masked(), nil
		}
	}
	return netip.Prefix{}, fmt.Errorf("listen address is not assigned to a local interface")
}

func run() error {
	listen := flag.String("listen", "", "local IP:port, private IPv4 or loopback (default 127.0.0.1:8797)")
	publish := flag.String("publish", "", "Docker host private IPv4:port mapped to container port 8797")
	fonts := flag.String("fonts", "weread-beauty/fonts/ink", "prepared ink directory, empty for none")
	cert := flag.String("cert", "", "HTTPS certificate chain")
	key := flag.String("key", "", "HTTPS private key")
	flag.Parse()
	if flag.NArg() != 0 || (*listen != "" && *publish != "") {
		return fmt.Errorf("use either -listen IP:port or -publish IP:port")
	}
	endpoint := *listen
	if *publish != "" {
		endpoint = *publish
	} else if endpoint == "" {
		endpoint = "127.0.0.1:8797"
	}
	addr, err := netip.ParseAddrPort(endpoint)
	if err != nil || addr.Port() == 0 {
		return fmt.Errorf("expected IP:port")
	}
	bind := addr.String()
	var network netip.Prefix
	if *publish != "" {
		if !addr.Addr().Is4() || (!addr.Addr().IsPrivate() && !addr.Addr().IsLoopback()) {
			return fmt.Errorf("-publish requires a private IPv4 address or loopback")
		}
		// A bridge may preserve the LAN source or replace it with its own
		// gateway. ServeHTTP still rejects non-private sources and foreign hosts.
		bind = "0.0.0.0:8797"
		network = netip.PrefixFrom(netip.IPv4Unspecified(), 0)
	} else {
		network, err = localNetwork(addr.Addr())
		if err != nil {
			return err
		}
	}
	scheme := "http"
	if *cert != "" || *key != "" {
		if *cert == "" || *key == "" {
			return fmt.Errorf("supply both -cert and -key")
		}
		scheme = "https"
	}
	assets, err := buildBundle(*fonts)
	if err != nil {
		return err
	}
	p := newProxy(scheme+"://"+addr.String(), network, assets)
	readyFile := os.Getenv("WB_KUAL_READY_FILE")
	if readyFile != "" && *listen != "" && scheme == "http" {
		p.configureKindle()
	}
	defer p.client.CloseIdleConnections()
	server := &http.Server{Addr: bind, Handler: p, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second,
		WriteTimeout: p.client.Timeout + 15*time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 32 << 10,
		TLSConfig: &tls.Config{MinVersion: tls.VersionTLS12}, ErrorLog: log.New(io.Discard, "", 0)}
	var home <-chan struct{}
	var windowClosed <-chan struct{}
	display := os.Getenv("WB_PROXY_DISPLAY")
	webKit := legacyWebKitBuild && display == "webkit"
	var exitHome bool
	if p.kual {
		// Count accepted sockets even if HTTP parsing fails before ServeHTTP.
		var accepted atomic.Uint64
		server.ConnState = func(_ net.Conn, state http.ConnState) {
			if state == http.StateNew {
				if n := accepted.Add(1); n <= 5 {
					log.Printf("Local TCP accepted=%d", n)
				}
			}
		}
	}
	if p.kual && p.origin == kindleOrigin && legacyWebKitBuild {
		if !webKit {
			logMesquiteCrash("/var/log/messages")
		}
		// Keep the indexed FAT inodes alive for the session. A reloaded
		// inode can get a new number and fail the serving-time SameFile check.
		// Leave descriptors for network traffic even on large font installations.
		pinned := 0
		for _, a := range assets.files {
			if pinned >= 16 {
				break
			}
			if a.fontInfo != nil {
				f, err := a.openFont()
				if err != nil {
					log.Print("Kindle extension font unavailable at startup")
					continue
				}
				defer f.Close()
				pinned++
			}
		}
	}
	if webKit && (!p.kual || p.origin != kindleOrigin) {
		return errors.New("WebKit requires the Kindle local proxy")
	}
	if p.kual && p.origin == kindleOrigin && (display == "1" || webKit) {
		d, err := startDisplay(filepath.Dir(readyFile), "/mnt/us/koreader/luajit")
		if err != nil {
			if webKit {
				return err
			}
			log.Printf("Display unavailable: %v", err)
		} else {
			p.display = d
			home = d.home
			defer func() {
				if exitHome {
					cleanupHomeExit(filepath.Dir(readyFile))
				}
			}()
			defer d.close()
		}
	}
	ln, err := net.Listen("tcp", server.Addr)
	if err != nil {
		return err
	}
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	done := make(chan error, 1)
	go func() {
		if scheme == "https" {
			done <- server.ServeTLS(ln, *cert, *key)
		} else {
			done <- server.Serve(ln)
		}
	}()
	log.Printf("WeRead %s/  listen=%s assets=%d", p.origin, bind, len(assets.files))
	if scheme == "http" {
		log.Print("HTTP is unencrypted. Only use on a trusted LAN.")
	}
	if p.kual {
		dir := filepath.Dir(readyFile)
		dialer := &net.Dialer{Timeout: 2 * time.Second}
		client := http.Client{
			Transport:     &http.Transport{DialContext: dialer.DialContext, DisableKeepAlives: true},
			Timeout:       3 * time.Second,
			CheckRedirect: p.client.CheckRedirect,
		}
		if p.origin == kindleOrigin {
			const control = "127.0.0.1:8797"
			if err := probeControl(ctx, control); err != nil {
				log.Printf("TCP control %s: %v", control, err)
			} else {
				log.Printf("TCP control %s: connected", control)
			}
			loopbackRule(dir, "before")
		}
		applied, err := p.checkLoopback(ctx, dir, &client)
		if err != nil {
			server.Close()
			if writeErr := os.WriteFile(filepath.Join(dir, "failed"), []byte(err.Error()), 0600); writeErr != nil {
				log.Printf("Cannot report probe failure: %v", writeErr)
			}
			return err
		}
		if applied {
			defer loopbackRule(dir, "remove")
		}
		if webKit {
			if err := p.display.openWebKit(); err != nil {
				server.Close()
				return err
			}
			windowClosed = p.display.done
		} else if p.origin == kindleOrigin {
			// A failed handoff can leave only the self-test in the HTTP log.
			probes := p.requests.Load()
			const messages = "/var/log/messages"
			before, _ := os.Stat(messages)
			defer func() {
				if p.requests.Load() == probes {
					log.Print("No HTTP request after local probe")
					if applied {
						loopbackRule(dir, "finish")
					}
					logBrowserHandoff(messages, before)
				}
			}()
		}
		if err := os.WriteFile(readyFile, []byte(fmt.Sprintln(os.Getpid())), 0600); err != nil {
			server.Close()
			return fmt.Errorf("write KUAL ready file: %w", err)
		}
	}
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	var reported uint64
serving:
	for {
		select {
		case err := <-done:
			return err
		case <-tick.C:
			count := p.requests.Load()
			if count != reported {
				log.Printf("requests=%d upstream=%d cdn_hits=%d response_bytes_before_gzip=%d limited=%d proxy_errors=%d", count, p.upstream.Load(), p.hits.Load(), p.bytesOut.Load(), p.rejected.Load(), p.failures.Load())
				reported = count
			}
		case <-windowClosed:
			log.Print("WebKit window closed")
			exitHome = true
			break serving
		case <-home:
			exitHome = true
			break serving
		case <-ctx.Done():
			break serving
		}
	}
	timeout, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := server.Shutdown(timeout); err != nil {
		server.Close()
		return err
	}
	if err := <-done; !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
