package main

import (
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
	"unicode"
)

// W6 recognizes a flat directory of up to 128 MiB of WOFFs. Use a
// content key so users can keep two revisions without overwriting either.
func webkitCache(f *os.File, info os.FileInfo, slots []rune, dir string) error {
	d, err := os.Lstat(dir)
	if err != nil || !d.IsDir() {
		return errors.New("missing WebKit fonts directory")
	}
	h := sha256.New()
	if _, err := io.CopyN(h, f, info.Size()); err != nil {
		return err
	}
	stem := strings.TrimSuffix(info.Name(), filepath.Ext(info.Name()))
	label := []rune(strings.Map(func(r rune) rune {
		if unicode.IsLetter(r) || unicode.IsNumber(r) || r == '-' || r == ' ' {
			return r
		}
		return '_'
	}, stem))
	if len(label) > 30 {
		label = label[:30]
	}
	name := fmt.Sprintf("WB1-%s-%x.woff", string(label), h.Sum(nil)[:6])
	dst := filepath.Join(dir, name)
	if existing, err := os.Lstat(dst); err == nil {
		if !existing.Mode().IsRegular() || existing.Size() < 44 || existing.Size() > maxSize {
			return errors.New("invalid existing cache entry")
		}
		in, err := os.Open(dst)
		if err != nil {
			return err
		}
		defer in.Close()
		var head [12]byte
		if _, err = io.ReadFull(in, head[:]); err != nil || string(head[:4]) != "wOFF" || int64(be.Uint32(head[8:])) != existing.Size() {
			return errors.New("unexpected cache entry, check the existing file")
		}
		fmt.Println("font-cache: cache hit")
		return nil
	} else if !os.IsNotExist(err) {
		return err
	}
	budget := int64(128 << 20)
	folder, err := os.Open(dir)
	if err != nil {
		return err
	}
	defer folder.Close()
	for {
		entries, err := folder.ReadDir(32)
		if err == io.EOF {
			break
		}
		if err != nil {
			return err
		}
		for _, entry := range entries {
			if !strings.HasSuffix(entry.Name(), ".woff") {
				continue
			}
			st, err := entry.Info()
			if err != nil {
				return err
			}
			budget -= st.Size()
			if budget <= 0 {
				return errors.New("WebKit font budget exhausted")
			}
		}
	}
	return convert(f, info, slots, dst, budget)
}
