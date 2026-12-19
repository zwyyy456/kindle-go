package main

import (
	"crypto/rand"
	_ "embed"
	"encoding/hex"
	"io"
	"log"
	"net/http"
	"os"
	"os/exec"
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
	cmd.ExtraFiles = []*os.File{input, output}
	cmd.Stderr = os.Stderr
	if err := cmd.Start(); err != nil {
		send.Close()
		reply.Close()
		return nil, err
	}
	d := &kindleDisplay{key: hex.EncodeToString(key[:]), send: send, reply: reply, cmd: cmd, done: make(chan struct{})}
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
}

func (d *kindleDisplay) command(op byte) byte {
	d.mu.Lock()
	defer d.mu.Unlock()
	var b [1]byte
	deadline := time.Now().Add(2 * time.Second)
	if d.reply.SetReadDeadline(deadline) == nil && d.send.SetWriteDeadline(deadline) == nil {
		if _, err := d.send.Write([]byte{op}); err == nil {
			if _, err := io.ReadFull(d.reply, b[:]); err == nil {
				return b[0]
			}
		}
	}
	// A delayed acknowledgement must never be mistaken for the next command.
	d.send.Close()
	log.Print("Display helper unavailable")
	return 0
}

func displayCommand(op string) byte {
	switch op {
	case "?", "r", ">", "<", "f":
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

func (d *kindleDisplay) serve(w http.ResponseWriter, r *http.Request) {
	if r.Method != "POST" || r.URL.RequestURI() != displayURL || r.ContentLength != 0 ||
		r.Header.Get("X-WB-Session") != d.key {
		http.Error(w, "Forbidden", 403)
		return
	}
	op := displayCommand(r.Header.Get("X-WB-Display"))
	if op == 0 {
		http.Error(w, "Invalid display request", 400)
		return
	}
	w.Header().Set("Content-Type", "text/plain")
	w.Write([]byte{'0' + d.command(op)})
}
