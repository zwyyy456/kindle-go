package main

import (
	"bufio"
	"crypto/sha256"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"sort"
	"strings"
	"unicode"
	"unicode/utf8"
)

const wenKaiFamily = "WBInk6bf8affca56ecbceef208bab"

type device struct{ root, fonts, cache string }
type candidate struct {
	path, alias string
	ready       bool
	cacheDir    string // Validated old flat directory or an individual converted face.
	bundled     bool
	distance    int // Distance from upright regular for cached faces of one family.
}

// The SFNT directory carries a checksum and size for every table. Reading
// those few hundred bytes avoids hashing all CJK outlines on each launch.
// Increment the namespace when the slot map or output contract changes.
func cacheFamily(tables map[string]table) string {
	tags := make([]string, 0, len(tables))
	for tag := range tables {
		tags = append(tags, tag)
	}
	sort.Strings(tags)
	h := sha256.New()
	io.WriteString(h, "wb-local-ttf-v1")
	for _, tag := range tags {
		t := tables[tag]
		fmt.Fprintf(h, "%s%08x%08x", tag, t.sum, t.length)
	}
	return fmt.Sprintf("WBInk%x", h.Sum(nil)[:12])
}

func (d device) inspect(path string) (candidate, error) {
	f, st, err := openSource(path)
	if err != nil {
		return candidate{}, err
	}
	defer f.Close()
	tables, err := directory(f, st.Size())
	if err != nil {
		return candidate{}, err
	}
	os2, err := tables["OS/2"].read(4096)
	if err != nil || len(os2) < 78 || be.Uint16(os2[8:]) != 0 {
		return candidate{}, errFont
	}
	alias := cacheFamily(tables)
	weight := int(be.Uint16(os2[4:]))
	distance := max(400-weight, weight-400)
	if be.Uint16(os2[62:])&1 != 0 {
		distance += 1000
	}
	c := candidate{path: path, alias: alias, distance: distance}
	dir := filepath.Join(d.store(), alias)
	if validCache(dir, alias) {
		c.cacheDir = dir
	} else if validCache(d.cache, alias) {
		// Reuse W7/W8 and F5.10/F5.11 files in place until those installations retire.
		c.cacheDir = d.cache
	}
	c.ready = c.cacheDir != ""
	return c, nil
}

func validCache(dir, alias string) bool {
	f, st, err := openSource(filepath.Join(dir, alias+".ttf"))
	if err != nil {
		return false
	}
	defer f.Close()
	tabs, err := directory(f, st.Size())
	if err != nil {
		return false
	}
	// Require the generated internal family, not just a matching file name.
	name, err := tabs["name"].read(128 << 10)
	if err != nil || len(name) < 6 {
		return false
	}
	end := 6 + 12*int(be.Uint16(name[2:]))
	base := int(be.Uint16(name[4:]))
	if end > len(name) || base < end {
		return false
	}
	for i := 6; i < end; i += 12 {
		r := name[i : i+12]
		if be.Uint16(r) == 3 && be.Uint16(r[6:]) == 1 {
			start := base + int(be.Uint16(r[10:]))
			if int(be.Uint16(r[8:])) != 2*len(alias) || start+len(alias)*2 > len(name) {
				return false
			}
			for j := range alias {
				if be.Uint16(name[start+j*2:]) != uint16(alias[j]) {
					return false
				}
			}
			return true
		}
	}
	return false
}

func checkDir(path string) error {
	st, err := os.Lstat(path)
	if err != nil {
		return err
	}
	if !st.IsDir() {
		return errors.New("invalid font directory")
	}
	return nil
}

// Fontconfig recurses into directories. Reject links and nested directories
// before invoking it. Keep the original 128-file bound on the user directory.
func fontFiles(path string, limit int) ([]string, error) {
	if err := checkDir(path); os.IsNotExist(err) {
		return nil, nil
	} else if err != nil {
		return nil, err
	}
	f, err := os.Open(path)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	var files []string
	for {
		items, err := f.ReadDir(32)
		if err == io.EOF {
			break
		}
		if err != nil {
			return nil, err
		}
		for _, e := range items {
			if strings.HasPrefix(e.Name(), ".") {
				continue
			}
			if !e.Type().IsRegular() || len(files) >= limit {
				return nil, errors.New("expected a bounded flat directory of regular files")
			}
			files = append(files, filepath.Join(path, e.Name()))
		}
	}
	sort.Strings(files)
	return files, nil
}

func (d device) sources() ([]candidate, error) {
	paths, err := fontFiles(d.fonts, 128)
	if err != nil {
		return nil, err
	}
	dir := filepath.Join(d.root, "wenkai")
	bundled, err := fontFiles(dir, 1)
	if err != nil {
		return nil, err
	}
	if _, err = fontFiles(d.cache, 128); err != nil {
		return nil, err
	}
	if _, err = d.checkStore(); err != nil {
		return nil, err
	}
	var result []candidate
	hasWenKai := len(bundled) == 1 && validCache(dir, wenKaiFamily)
	if hasWenKai {
		result = append(result, candidate{path: bundled[0], alias: wenKaiFamily, ready: true, bundled: true})
	}
	for _, path := range paths {
		ext := strings.ToLower(filepath.Ext(path))
		if ext != ".ttf" && ext != ".otf" {
			continue
		}
		c, err := d.inspect(path)
		if err != nil {
			c = candidate{path: path}
		}
		// Keep the user's source available if Fontconfig did not resolve the
		// packaged face. KUAL still skips an identical WenKai conversion.
		if hasWenKai && c.alias == wenKaiFamily {
			c.ready = true
			c.cacheDir = ""
		}
		result = append(result, c)
	}
	return result, nil
}

// Resolve the firmware's localized family names from fc-list. A cache may
// only replace a source if Fontconfig found its exact private family too.
type fontNames struct {
	paths map[string]string
	kai   string
}

func (n *fontNames) read(in io.Reader) error {
	names := make(map[string]string)
	n.paths = names
	scanner := bufio.NewScanner(io.LimitReader(in, 2<<20))
	for scanner.Scan() {
		path, name, ok := strings.Cut(scanner.Text(), "\t")
		if !ok || len(name) == 0 || len(name) > 128 || !utf8.ValidString(name) || strings.IndexFunc(name, unicode.IsControl) >= 0 || strings.ContainsAny(name, "\"\\<>;{}") {
			continue
		}
		if strings.HasPrefix(path, "/usr/share/fonts/") && (name == "STKai" || name == "STKaiti" || name == "Kaiti SC") {
			n.kai = name
		}
		if names[path] == "" {
			names[path] = name
		}
	}
	if err := scanner.Err(); err != nil {
		return err
	}
	return nil
}

func (n fontNames) write(files []candidate, out io.Writer) error {
	names, kai := n.paths, n.kai
	type entry struct {
		name, alias string
		distance    int
	}
	var list []entry
	if kai != "" {
		list = append(list, entry{name: kai, alias: "system-kai"})
	}
	seen := map[string]int{}
	for _, c := range files {
		name := names[c.path]
		if name == "" {
			continue
		}
		alias := ""
		if c.bundled {
			if name != wenKaiFamily {
				continue
			}
			name, alias = "LXGW WenKai", wenKaiFamily
		} else if c.cacheDir != "" && names[filepath.Join(c.cacheDir, c.alias+".ttf")] == c.alias {
			alias = c.alias
		}
		key := strings.ToLower(name)
		if name == "霞鹜文楷" {
			key = "lxgw wenkai"
		}
		if i, ok := seen[key]; ok {
			if alias != "" && (list[i].alias == "" || c.distance < list[i].distance) {
				list[i].alias = alias
				list[i].distance = c.distance
			}
			continue
		}
		seen[key] = len(list)
		list = append(list, entry{name, alias, c.distance})
	}
	sort.SliceStable(list, func(i, j int) bool {
		if (list[i].name == "LXGW WenKai") != (list[j].name == "LXGW WenKai") {
			return list[i].name == "LXGW WenKai"
		}
		return list[i].name < list[j].name
	})
	for _, e := range list[:min(len(list), 64)] {
		row := e.name
		if e.alias != "" {
			row += "\t" + e.alias
		}
		if _, err := fmt.Fprintln(out, row); err != nil {
			return err
		}
	}
	return nil
}

func (d device) create(c candidate, slots []rune) error {
	if err := ensureDir(d.store()); err != nil {
		return err
	}
	count, err := d.checkStore()
	if err != nil {
		return err
	}
	f, st, err := openSource(c.path)
	if err != nil {
		return err
	}
	defer f.Close()
	tables, err := directory(f, st.Size())
	if err != nil || cacheFamily(tables) != c.alias {
		return errors.New("source changed, rescan")
	}
	dir := filepath.Join(d.store(), c.alias)
	_, err = os.Lstat(dir)
	fresh := os.IsNotExist(err)
	if fresh && count >= 128 {
		return errors.New("cache full")
	}
	if err := ensureDir(dir); err != nil {
		return err
	}
	err = convert(f, st, slots, filepath.Join(dir, c.alias+".ttf"), maxSize)
	if err != nil && fresh {
		// Non-Han fonts are common in /mnt/us/fonts. They need no cache slot.
		os.Remove(dir)
	}
	return err
}
