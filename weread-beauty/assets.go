package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	_ "embed"
	"encoding/binary"
	"encoding/json"
	"fmt"
	"html/template"
	"io"
	"net/http"
	"net/url"
	"os"
	"path/filepath"
	"regexp"
	"strconv"
	"strings"
	"time"
)

//go:embed core/weread-beauty-core.js
var fullJS []byte

//go:embed fonts.html
var fontPageHTML string

// Only this reference table is compatible with the current WeRead ink renderer.
const tableSHA = "cc81d9e4a52e96f6da6cbd8e8cc25e90452bf8281e0f0ab45b3b48b1ef19cf3e"

var fontName = regexp.MustCompile(`^[\pL\pN_ -]{1,48}\.woff$`)

type asset struct {
	mime             string
	data, compressed []byte
	etag             string
	fontPath         string
	fontInfo         os.FileInfo
}

type bundle struct {
	script   string
	files    map[string]asset
	fontPage []byte
}

func (b *bundle) add(path string, a asset, version []byte) string {
	sum := sha256.Sum256(version)
	// The ES5 reader expects a numeric version parameter on font URLs.
	uri := path + fmt.Sprintf("?v=%020d", binary.BigEndian.Uint64(sum[:8]))
	a.etag = fmt.Sprintf("%x", sum)
	b.files[uri] = a
	return uri
}

func readAsset(name string, limit int64) ([]byte, error) {
	info, err := os.Lstat(name)
	if err != nil {
		return nil, err
	}
	if !info.Mode().IsRegular() || info.Size() <= 0 || info.Size() > limit {
		return nil, fmt.Errorf("invalid font asset %s", filepath.Base(name))
	}
	f, err := os.Open(name)
	if err != nil {
		return nil, err
	}
	defer f.Close()
	current, err := f.Stat()
	if err != nil || !os.SameFile(info, current) {
		return nil, fmt.Errorf("font asset changed during startup")
	}
	data, err := io.ReadAll(io.LimitReader(f, info.Size()+1))
	if err != nil || int64(len(data)) != info.Size() {
		return nil, fmt.Errorf("cannot read font asset %s", filepath.Base(name))
	}
	return data, nil
}

type face struct {
	Name string `json:"name"`
	URL  string `json:"url"`
}

type inkFonts struct {
	table string
	faces []face
}

// Index filenames and metadata only. The glyph table is required by device fonts.
func (b *bundle) loadFonts(dir string, fonts *inkFonts) error {
	info, err := os.Lstat(dir)
	if err != nil {
		return err
	}
	if !info.IsDir() {
		return fmt.Errorf("expected a font directory")
	}
	entries, err := os.ReadDir(dir)
	if err != nil {
		return err
	}
	total := 0
	for _, e := range entries {
		name := e.Name()
		if name == "fzys-v1.table" {
			data, err := readAsset(filepath.Join(dir, name), 62976)
			if err != nil {
				return err
			}
			if fmt.Sprintf("%x", sha256.Sum256(data)) != tableSHA {
				return fmt.Errorf("invalid ink reference table")
			}
			fonts.table = string(data)
			continue
		}
		if !fontName.MatchString(name) {
			continue
		}
		info, err := e.Info()
		if err != nil {
			return err
		}
		if !info.Mode().IsRegular() || info.Size() < 4 || info.Size() > 64<<20 {
			return fmt.Errorf("invalid font asset %s", name)
		}
		total += int(info.Size())
		if total > 128<<20 {
			return fmt.Errorf("font budget exceeded")
		}
		version := fmt.Appendf(nil, "%s:%d:%d", name, info.Size(), info.ModTime().UnixNano())
		file := asset{mime: "font/woff", fontPath: filepath.Join(dir, name), fontInfo: info}
		base := url.PathEscape(name)
		if legacyWebKitBuild {
			// Avoid round-tripping percent-encoded filenames through Mesquite.
			base = fmt.Sprintf("%x.woff", sha256.Sum256([]byte(name)))
		}
		uri := b.add("/__wb__/ink-fonts/"+base, file, version)
		fonts.faces = append(fonts.faces, face{strings.TrimSuffix(name, ".woff"), uri})
	}
	return nil
}

func (fonts inkFonts) preview() ([]byte, error) {
	const sample = "永和春风明月山水人家"
	data := struct {
		Sample, Encoded string
		Faces           []face
	}{Sample: sample}
	if fonts.table != "" {
		// Only the downloaded ink faces need the site's character positions.
		slots := make(map[rune]rune, len([]rune(sample)))
		for i, ch := range []rune(fonts.table) {
			if strings.ContainsRune(sample, ch) {
				slots[ch] = 0x4e00 + rune(i)
			}
		}
		data.Encoded = strings.Map(func(ch rune) rune { return slots[ch] }, sample)
		data.Faces = append([]face{{"微信读书原版", cdnPrefix + inkFontPath}}, fonts.faces...)
	}
	t, err := template.New("fonts").Parse(fontPageHTML)
	if err != nil {
		return nil, err
	}
	var page bytes.Buffer
	if err := t.Execute(&page, data); err != nil {
		return nil, err
	}
	return page.Bytes(), nil
}

func buildBundle(dir string) (bundle, error) {
	b := bundle{files: make(map[string]asset)}
	var js, compressed bytes.Buffer
	fonts := inkFonts{faces: []face{}}
	if dir != "" {
		if err := b.loadFonts(dir, &fonts); err != nil {
			return bundle{}, err
		}
		if fonts.table != "" {
			fmt.Fprintf(&js, "window.__WB_INK_SYSTEM__=\"%s\";\n", fonts.table)
		}
		js.WriteString("window.__WB_INK_FONTS__=")
		if err := json.NewEncoder(&js).Encode(fonts.faces); err != nil {
			return bundle{}, err
		}
		js.WriteString(";\n")
	}
	page, err := fonts.preview()
	if err != nil {
		return bundle{}, err
	}
	b.fontPage = page
	js.Write(fullJS)
	z := gzip.NewWriter(&compressed)
	z.Write(js.Bytes())
	z.Close()
	a := asset{mime: "application/javascript; charset=utf-8", data: js.Bytes(), compressed: compressed.Bytes()}
	b.script = b.add("/__wb__/core.js", a, a.data)
	return b, nil
}

// Reject removed or replaced files until the manifest is rebuilt. Only a path
// from the startup scan can be opened, never a filename from the request.
func (a asset) openFont() (*os.File, error) {
	info, err := os.Lstat(a.fontPath)
	if err != nil || !info.Mode().IsRegular() || !os.SameFile(info, a.fontInfo) {
		return nil, fmt.Errorf("font no longer available")
	}
	f, err := os.Open(a.fontPath)
	if err != nil {
		return nil, err
	}
	current, err := f.Stat()
	if err != nil || !os.SameFile(current, a.fontInfo) || current.Size() != a.fontInfo.Size() || !current.ModTime().Equal(a.fontInfo.ModTime()) {
		f.Close()
		return nil, fmt.Errorf("font changed")
	}
	var magic [4]byte
	if _, err := f.ReadAt(magic[:], 0); err != nil || string(magic[:]) != "wOFF" {
		f.Close()
		return nil, fmt.Errorf("invalid WOFF")
	}
	return f, nil
}

func acceptsGzip(r *http.Request) bool {
	for _, entry := range strings.Split(r.Header.Get("Accept-Encoding"), ",") {
		coding, opts, _ := strings.Cut(entry, ";")
		if !strings.EqualFold(strings.TrimSpace(coding), "gzip") {
			continue
		}
		if opts == "" {
			return true
		}
		q, err := strconv.ParseFloat(strings.TrimPrefix(strings.TrimSpace(opts), "q="), 64)
		return err == nil && q > 0 && q <= 1
	}
	return false
}

func (a asset) serve(w http.ResponseWriter, r *http.Request) {
	var src io.ReadSeeker
	if a.fontInfo != nil {
		f, err := a.openFont()
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()
		src = io.NewSectionReader(f, 0, a.fontInfo.Size())
	}
	h := w.Header()
	h.Set("Content-Type", a.mime)
	h.Set("Cache-Control", "private, max-age=31536000, immutable")
	data, tag := a.data, a.etag
	if a.compressed != nil {
		h.Set("Vary", "Accept-Encoding")
		if acceptsGzip(r) {
			data, tag = a.compressed, tag+"-gz"
			h.Set("Content-Encoding", "gzip")
		}
	}
	h.Set("ETag", strconv.Quote(tag))
	if src == nil {
		src = bytes.NewReader(data)
	}
	http.ServeContent(w, r, "", time.Time{}, src)
}
