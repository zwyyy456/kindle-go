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
	listen := flag.String("listen", "127.0.0.1:8797", "local IP:port, private IPv4 or loopback")
	fonts := flag.String("fonts", "weread-beauty/jailbreak/weread-beauty/fonts/ink", "prepared ink directory, empty for none")
	cert := flag.String("cert", "", "HTTPS certificate chain")
	key := flag.String("key", "", "HTTPS private key")
	flag.Parse()
	addr, err := netip.ParseAddrPort(*listen)
	if err != nil || addr.Port() == 0 || flag.NArg() != 0 {
		return fmt.Errorf("expected -listen IP:port")
	}
	network, err := localNetwork(addr.Addr())
	if err != nil {
		return err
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
	defer p.client.CloseIdleConnections()
	server := &http.Server{Addr: addr.String(), Handler: p, ReadHeaderTimeout: 5 * time.Second, ReadTimeout: 15 * time.Second,
		WriteTimeout: 45 * time.Second, IdleTimeout: 60 * time.Second, MaxHeaderBytes: 32 << 10,
		TLSConfig: &tls.Config{MinVersion: tls.VersionTLS12}, ErrorLog: log.New(io.Discard, "", 0)}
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
	log.Printf("WeRead %s/  subnet=%s assets=%d", p.origin, network, len(assets.files))
	if scheme == "http" {
		log.Print("HTTP is unencrypted. Only use on a trusted LAN.")
	}
	tick := time.NewTicker(time.Minute)
	defer tick.Stop()
	var reported uint64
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
		case <-ctx.Done():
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
	}
}

func main() {
	if err := run(); err != nil {
		log.Fatal(err)
	}
}
