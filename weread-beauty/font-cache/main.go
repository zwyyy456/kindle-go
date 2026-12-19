// Command font-cache makes one offline display font. It never opens a book
// or modifies a source font. Only use fonts licensed for this conversion.
package main

import (
	"crypto/sha256"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"time"
)

func readSlots(path string) ([]rune, error) {
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	b, err := io.ReadAll(io.LimitReader(f, 62977))
	if err != nil {
		return nil, err
	}
	if len(b) != 62976 || fmt.Sprintf("%x", sha256.Sum256(b)) != "cc81d9e4a52e96f6da6cbd8e8cc25e90452bf8281e0f0ab45b3b48b1ef19cf3e" {
		return nil, errors.New("expected WeRead fzys-v1.table")
	}
	return []rune(string(b)), nil
}

func openSource(path string) (*os.File, os.FileInfo, error) {
	st, err := os.Lstat(path)
	if err != nil {
		return nil, nil, err
	}
	if !st.Mode().IsRegular() || st.Size() > maxSize || !strings.EqualFold(filepath.Ext(path), ".ttf") {
		return nil, nil, errFont
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, nil, err
	}
	current, err := f.Stat()
	if err != nil || !os.SameFile(st, current) {
		f.Close()
		return nil, nil, errFont
	}
	return f, current, nil
}

func convert(f *os.File, info os.FileInfo, slots []rune, dst string, budget int64) error {
	ext := filepath.Ext(dst)
	if ext != ".ttf" && ext != ".woff" {
		return errors.New("output must end in .woff or .ttf")
	}
	if _, err := os.Lstat(dst); !errors.Is(err, os.ErrNotExist) {
		return errors.New("output already exists or is inaccessible")
	}
	tables, err := directory(f, info.Size())
	if err != nil {
		return err
	}
	list, head, err := prepare(tables, slots)
	if err != nil {
		return err
	}
	tmp, err := os.CreateTemp(filepath.Dir(dst), ".wb-cache-*")
	if err != nil {
		return err
	}
	defer func() { tmp.Close(); os.Remove(tmp.Name()) }()
	if err = emit(tmp, list, head, ext == ".woff"); err != nil {
		return err
	}
	current, err := f.Stat()
	if err != nil || current.Size() != info.Size() || !current.ModTime().Equal(info.ModTime()) {
		return errors.New("source changed")
	}
	size, err := tmp.Stat()
	if err != nil {
		return err
	}
	if size.Size() > budget {
		return errors.New("font cache exceeds WebKit font budget")
	}
	// WebKit drops to nobody before resolving the private family.
	if size.Mode().Perm()&4 == 0 && ext == ".ttf" {
		if err = tmp.Chmod(0644); err != nil {
			return err
		}
	}
	if err = tmp.Sync(); err != nil {
		return err
	}
	if err = tmp.Close(); err != nil {
		return err
	}
	if _, err = os.Lstat(dst); !errors.Is(err, os.ErrNotExist) {
		return errors.New("output changed during conversion")
	}
	return os.Rename(tmp.Name(), dst)
}

func run() error {
	if len(os.Args) == 3 && os.Args[1] == "-device" {
		root, err := os.Getwd()
		if err != nil {
			return err
		}
		return device{root, "/mnt/us/fonts", "/mnt/us/extensions/weread-beauty-cache"}.run(os.Args[2])
	}
	tablePath := flag.String("table", "fzys-v1.table", "W6 character map")
	webKit := flag.Bool("webkit", false, "cache a WOFF in the W6 fonts directory")
	flag.Parse()
	if flag.NArg() != 2 {
		return errors.New("usage: font-cache [-table fzys-v1.table] source.ttf cache.woff|cache.ttf, or -webkit source.ttf W6-fonts-dir")
	}
	slots, err := readSlots(*tablePath)
	if err != nil {
		return err
	}
	f, info, err := openSource(flag.Arg(0))
	if err != nil {
		return err
	}
	defer f.Close()
	if *webKit {
		return webkitCache(f, info, slots, flag.Arg(1))
	}
	return convert(f, info, slots, flag.Arg(1), maxSize)
}

func main() {
	start := time.Now()
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, "font-cache:", err)
		os.Exit(1)
	}
	fmt.Fprintf(os.Stderr, "font-cache: ready elapsed_ms=%d\n", time.Since(start).Milliseconds())
}
