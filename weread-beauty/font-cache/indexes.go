package main

import (
	"bytes"
	"crypto/sha256"
	"errors"
	"fmt"
	"html"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"strings"
	"time"
)

// Older readers only accept a flat cache. Keep their files readable in place.
func (d device) store() string { return d.cache + "-v2" }

func ensureDir(path string) error {
	if err := os.Mkdir(path, 0755); err != nil && !os.IsExist(err) {
		return err
	}
	return checkDir(path)
}

var faceDir = regexp.MustCompile("^WBInk[0-9a-f]{24}$")

func (d device) checkStore() (int, error) {
	if err := checkDir(d.store()); os.IsNotExist(err) {
		return 0, nil
	} else if err != nil {
		return 0, err
	}
	f, err := os.Open(d.store())
	if err != nil {
		return 0, err
	}
	defer f.Close()
	count := 0
	for {
		entries, err := f.ReadDir(32)
		if err == io.EOF {
			return count, nil
		}
		if err != nil {
			return 0, err
		}
		for _, entry := range entries {
			name := entry.Name()
			path := filepath.Join(d.store(), name)
			switch {
			case strings.HasPrefix(name, "."):
			case (name == "fonts.conf" || name == "sources.v1") && entry.Type().IsRegular():
			case name == "index" && entry.IsDir():
				if _, err := fontFiles(path, 512); err != nil {
					return 0, err
				}
			case faceDir.MatchString(name) && entry.IsDir() && count < 128:
				files, err := fontFiles(path, 1)
				// An empty directory can remain after an interrupted conversion.
				if err != nil || len(files) == 1 && files[0] != filepath.Join(path, name+".ttf") {
					return 0, errors.New("invalid converted face directory")
				}
				count++
			default:
				return 0, errors.New("invalid or oversized font cache")
			}
		}
	}
}

func listFonts(conf string) (fontNames, error) {
	var names fontNames
	cmd := exec.Command("/usr/bin/fc-list", "-f", `%{file}\t%{family[0]}\n`)
	cmd.Env = append(os.Environ(), "FONTCONFIG_FILE="+conf)
	r, err := cmd.StdoutPipe()
	if err != nil {
		return names, err
	}
	if err = cmd.Start(); err != nil {
		return names, err
	}
	err = names.read(r)
	r.Close()
	return names, errors.Join(err, cmd.Wait())
}

func (d device) prepareIndexes(files []candidate) (string, error) {
	if err := checkDir(d.fonts); os.IsNotExist(err) {
		return "", nil
	} else if err != nil {
		return "", err
	}
	if err := ensureDir(d.store()); err != nil {
		return "", err
	}
	index := filepath.Join(d.store(), "index")
	if err := ensureDir(index); err != nil {
		return "", err
	}

	// Enumerate the immutable face directories explicitly. Fontconfig 2.8 can
	// otherwise keep using a cached parent that lacks newly added children.
	var xml bytes.Buffer
	fmt.Fprintf(&xml, "<fontconfig>\n<cachedir>%s</cachedir>\n<dir>%s</dir>\n", html.EscapeString(index), html.EscapeString(d.fonts))
	seen := map[string]bool{}
	digest := sha256.New()
	for _, c := range files {
		if c.bundled {
			continue
		}
		st, err := os.Lstat(c.path)
		if err != nil {
			return "", err
		}
		fmt.Fprintf(digest, "%q %d %d %s\n", c.path, st.Size(), st.ModTime().UnixNano(), c.alias)
		if c.cacheDir != "" && !seen[c.cacheDir] {
			fmt.Fprintf(&xml, "<dir>%s</dir>\n", html.EscapeString(c.cacheDir))
			seen[c.cacheDir] = true
		}
	}
	xml.WriteString("</fontconfig>\n")
	conf := filepath.Join(d.store(), "fonts.conf")
	if err := publish(conf, xml.Bytes()); err != nil {
		return "", err
	}

	// The source directory is mutable. FAT time granularity and older
	// Fontconfig caches make a directory timestamp alone insufficient.
	stamp := filepath.Join(d.store(), "sources.v1")
	key := []byte(fmt.Sprintf("%x\n", digest.Sum(nil)))
	if sameContents(stamp, key) {
		return conf, nil
	}
	existing, err := fontFiles(index, 512)
	if err != nil {
		return "", err
	}
	if len(existing) > 0 {
		cmd := exec.Command("/usr/bin/fc-cache", "-f", d.fonts)
		cmd.Env = append(os.Environ(), "FONTCONFIG_FILE="+conf)
		start := time.Now()
		if err := cmd.Run(); err != nil {
			return "", fmt.Errorf("refresh source index: %w", err)
		}
		fmt.Fprintf(os.Stderr, "font-cache: source_refresh_ms=%d\n", time.Since(start).Milliseconds())
	}
	return conf, publish(stamp, key)
}

func (d device) warm(files []candidate) error {
	start := time.Now()
	conf, err := d.prepareIndexes(files)
	if err != nil || conf == "" {
		return err
	}
	names, err := listFonts(conf)
	if err != nil {
		return err
	}
	expected := map[string]bool{d.fonts: true}
	checked := 0
	for _, c := range files {
		if c.cacheDir == "" {
			continue
		}
		if names.paths[c.path] == "" || names.paths[filepath.Join(c.cacheDir, c.alias+".ttf")] != c.alias {
			return errors.New("unresolved source or converted family")
		}
		expected[c.cacheDir] = true
		checked++
	}
	entries, err := fontFiles(filepath.Join(d.store(), "index"), 512)
	if err != nil {
		return err
	}
	count := 0
	for _, p := range entries {
		if strings.Contains(p, ".cache-") {
			count++
		}
	}
	if checked > 0 && count < len(expected) {
		return errors.New("missing persistent Fontconfig indexes")
	}
	fmt.Fprintf(os.Stderr, "font-cache: verified=%d indexes=%d index_ms=%d\n", checked, count, time.Since(start).Milliseconds())
	return nil
}

func sameContents(target string, b []byte) bool {
	st, err := os.Lstat(target)
	if err != nil || !st.Mode().IsRegular() || st.Size() != int64(len(b)) {
		return false
	}
	old, err := os.Open(target)
	if err != nil {
		return false
	}
	defer old.Close()
	prev, err := io.ReadAll(io.LimitReader(old, int64(len(b)+1)))
	return err == nil && bytes.Equal(b, prev)
}

func publish(target string, b []byte) error {
	if sameContents(target, b) {
		return nil
	}
	tmp, err := os.CreateTemp(filepath.Dir(target), ".wb-meta-*")
	if err != nil {
		return err
	}
	defer func() { tmp.Close(); os.Remove(tmp.Name()) }()
	if _, err = tmp.Write(b); err != nil {
		return err
	}
	if tmpStat, e := tmp.Stat(); e != nil {
		return e
	} else if tmpStat.Mode().Perm()&4 == 0 {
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
	return os.Rename(tmp.Name(), target)
}
