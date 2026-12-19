package main

import (
	"context"
	"crypto/rand"
	_ "embed"
	"encoding/hex"
	"errors"
	"html"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"strings"
	"sync"
	"time"
)

//go:embed core/kindle-reader.js
var readerControls string

//go:embed core/kindle-display.js
var localBridge string

var displayJS = []byte("(function () {\n" + readerControls + localBridge + "\n})();")

const displayURL = "/__wb__/display"

// One foreground display session per KUAL launch. The page only receives a
// short-lived capability and cannot choose an XID, LIPC property or command.
type kindleDisplay struct {
	key         string
	mu          sync.Mutex
	send, reply *os.File
	cmd         *exec.Cmd
	done        chan struct{}
	home        chan struct{}
	families    string // Newline-separated family names. Never font paths.
	profile     string // Private, temporary HOME of the independent WebKit child.
	model       string // Selected by the firmware check in the KUAL launcher.
}

func startDisplay(dir, lua string) (*kindleDisplay, error) {
	var key [16]byte
	if _, err := rand.Read(key[:]); err != nil {
		return nil, err
	}
	input, send, err := os.Pipe()
	if err != nil {
		return nil, err
	}
	defer input.Close()
	reply, output, err := os.Pipe()
	if err != nil {
		send.Close()
		return nil, err
	}
	defer output.Close()
	cmd := exec.Command(lua, "./screen.lua", "proxy")
	cmd.Dir = dir
	cmd.Env = append(os.Environ(), "DISPLAY=:0", "LD_LIBRARY_PATH=/mnt/us/koreader/libs", "WB_RUN_DIR="+dir)
	var profile string
	if legacyWebKitBuild && os.Getenv("WB_PROXY_DISPLAY") == "webkit" {
		profile, err = os.MkdirTemp("/tmp", "weread-webkit-")
		if err == nil {
			// Validated firmware's nobody account. The launcher drops privileges before loading GTK.
			err = os.Chown(profile, 99, 99)
		}
		if err != nil {
			if profile != "" {
				os.Remove(profile)
			}
			send.Close()
			reply.Close()
			return nil, err
		}
		cmd.Args = []string{lua, "./screen.lua", kindleOrigin + "/", kindleAgent}
		cmd.Env = []string{"DISPLAY=:0", "PATH=/usr/bin:/bin", "HOME=" + profile, "TMPDIR=" + profile, "LANG=en_US.UTF-8"}
		if config := os.Getenv("WB_FONT_CONFIG"); config != "" {
			cmd.Env = append(cmd.Env, "FONTCONFIG_FILE="+config)
		}
	} else if legacyWebKitBuild {
		cmd.Args = append(cmd.Args, "mesquite")
	}
	cmd.ExtraFiles = []*os.File{input, output}
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		if profile != "" {
			os.Remove(profile)
		}
		send.Close()
		reply.Close()
		return nil, err
	}
	d := &kindleDisplay{key: hex.EncodeToString(key[:]), send: send, reply: reply, cmd: cmd, done: make(chan struct{}), home: make(chan struct{})}
	d.profile = profile
	if profile != "" {
		d.model = os.Getenv("WB_WEBKIT_MODEL")
		if names := os.Getenv("WB_FONT_FAMILIES"); len(names) <= 64*160 {
			d.families = names
		}
	}
	go func() {
		if err := cmd.Wait(); err != nil {
			log.Printf("Display helper stopped: %v", err)
		}
		close(d.done)
	}()
	return d, nil
}

func (d *kindleDisplay) close() {
	d.mu.Lock()
	defer d.mu.Unlock()
	d.send.Close() // EOF restores bars even on a USB disconnect.
	select {
	case <-d.done:
	case <-time.After(3 * time.Second):
		log.Print("Display cleanup timed out")
		d.cmd.Process.Kill()
		<-d.done
	}
	d.reply.Close()
	if d.profile != "" {
		if err := os.RemoveAll(d.profile); err != nil {
			log.Print("WebKit profile cleanup failed")
		}
	}
}

// Only begin navigation after the proxy has bound and checked its own listener.
func (d *kindleDisplay) openWebKit() error {
	deadline := time.Now().Add(18 * time.Second)
	var b [1]byte
	if d.reply.SetReadDeadline(deadline) == nil && d.send.SetWriteDeadline(deadline) == nil {
		if _, err := d.send.Write([]byte{'L'}); err == nil {
			if _, err := io.ReadFull(d.reply, b[:]); err == nil && b[0] == 1 {
				log.Print("WebKit: fullscreen confirmed")
				return nil
			}
		}
	}
	return errors.New("WebKit window did not confirm fullscreen")
}

func (d *kindleDisplay) command(op byte) byte {
	d.mu.Lock()
	defer d.mu.Unlock()
	select {
	case <-d.home:
		return 0
	default:
	}
	// The WebKit main thread is blocked in this synchronous XHR. Never
	// round-trip through its GTK event loop to acknowledge page controls.
	if d.profile != "" {
		switch op {
		case '?':
			return 4
		case 'h':
			close(d.home)
			return 1
		}
		return 0
	}
	var b [1]byte
	deadline := time.Now().Add(2 * time.Second)
	if d.reply.SetReadDeadline(deadline) == nil && d.send.SetWriteDeadline(deadline) == nil {
		if _, err := d.send.Write([]byte{op}); err == nil {
			if _, err := io.ReadFull(d.reply, b[:]); err == nil {
				if op == 'h' && b[0] == 1 {
					close(d.home)
				}
				return b[0]
			}
		}
	}
	// A delayed acknowledgement must never be mistaken for the next command.
	d.send.Close()
	log.Print("Display helper unavailable")
	return 0
}

func (d *kindleDisplay) scriptTag(reader bool) string {
	model := ""
	if d.profile != "" {
		model = ` data-model="` + html.EscapeString(d.model) + `"`
		if reader && d.families != "" {
			model += ` data-families="` + html.EscapeString(d.families) + `"`
		}
	}
	return `<script id="wb-device"` + model + ` data-session="` + d.key + `" src="` + displayURL + `.js"></script>`
}

// The GTK window has no browser toolbar. Keep both actions available even
// when the initial page cannot load. Never put the failing URL into HTML.
func (p *proxy) windowNetworkError(w http.ResponseWriter, err error) {
	p.failures.Add(1)
	message := "暂时无法连接微信读书，请检查 Wi-Fi 后重试。"
	if networkError(err) == "DNS" {
		message = "无法解析微信读书域名（DNS）。请检查 Kindle 的 Wi-Fi 连接后重试。"
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.WriteHeader(http.StatusBadGateway)
	io.WriteString(w, `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><title>微信读书</title></head><body>
<h2>微信读书</h2><p>`+message+`</p>
<button onclick="location.reload()">重新加载</button>
<button onclick="window.__WB_LOCAL_DISPLAY__.exit()">退出到 Kindle</button>`+p.display.scriptTag(false)+`</body></html>`)
}

func displayCommand(op string) byte {
	switch op {
	case "?", "r", "h", ">", "<", "f":
		return op[0]
	}
	// Preserve the one-byte pipe protocol. See framebuffer.lua decode().
	if len(op) < 4 || op[0] != '<' && op[0] != '>' {
		return 0
	}
	steps, delay, _ := strings.Cut(op[1:], ":")
	for i, n := range [...]string{"4", "6", "8", "12"} {
		for j, ms := range [...]string{"5", "10", "20"} {
			if steps == n && delay == ms {
				code := byte(128 + i*3 + j)
				if op[0] == '<' {
					code += 12
				}
				return code
			}
		}
	}
	return 0
}

// Run the KUAL owner's cleanup only after HTTP and the window helper stop.
// The proxy cannot assume it owns the stock browser process.
func cleanupHomeExit(dir string) {
	ctx, cancel := context.WithTimeout(context.Background(), 15*time.Second)
	defer cancel()
	cmd := exec.CommandContext(ctx, "/bin/sh", filepath.Join(dir, "stop.sh"), "home", strconv.Itoa(os.Getpid()))
	cmd.Env = append(os.Environ(), "WB_RUN_DIR="+dir, "WB_QUIET=1")
	cmd.Stderr = os.Stderr
	if err := cmd.Run(); err != nil {
		log.Printf("Home exit cleanup failed: %v", err)
	}
}

func (d *kindleDisplay) serve(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" || r.URL.RequestURI() != displayURL || r.ContentLength != 0 ||
		r.Header.Get("X-WB-Session") != d.key {
		http.Error(w, "Forbidden", 403)
		return
	}
	command := r.Header.Get("X-WB-Display")
	if legacyWebKitBuild && d.profile != "" && d.model == "KPW1" && strings.HasPrefix(command, "perf=") {
		if !d.logReaderPerf(command[len("perf="):]) {
			http.Error(w, "Invalid reader metrics", 400)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if legacyWebKitBuild && d.profile != "" && strings.HasPrefix(command, "type=") {
		if !logTypeMetrics(command[len("type="):]) {
			http.Error(w, "Invalid metrics", 400)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if legacyWebKitBuild && strings.HasPrefix(command, "layout=") {
		if !logReaderLayout(command[len("layout="):]) {
			http.Error(w, "Invalid layout", 400)
			return
		}
		w.WriteHeader(http.StatusNoContent)
		return
	}
	op := displayCommand(command)
	if op == 0 {
		http.Error(w, "Invalid display request", 400)
		return
	}
	w.Header().Set("Content-Type", "text/plain")
	w.Write([]byte{'0' + d.command(op)})
}

func logReaderLayout(value string) bool {
	var metrics [9]int
	if len(value) > len(metrics)*5 {
		return false
	}
	fields := strings.Split(value, ",")
	if len(fields) != len(metrics) {
		return false
	}
	for i, field := range fields {
		n, err := strconv.Atoi(field)
		if err != nil || n < 0 || n > 4096 || strconv.Itoa(n) != field {
			return false
		}
		metrics[i] = n
	}
	log.Printf("Kindle layout: view=%dx%d outer=%d client=%d pageBottom=%d toolbar=%d..%d actionBottom=%d padding=%d",
		metrics[0], metrics[1], metrics[2], metrics[3], metrics[4], metrics[5], metrics[6], metrics[7], metrics[8])
	return true
}
