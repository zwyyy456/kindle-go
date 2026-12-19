package main

import (
	"bytes"
	"compress/zlib"
	"io"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func testSlots() []rune {
	slots := make([]rune, 0x5200)
	for i := range slots {
		slots[i] = rune(0x4e00 + i)
	}
	slots[0], slots[1], slots[2] = 0x4e01, 0x4e00, 0x4e03
	return slots
}

func TestRemap(t *testing.T) {
	var src bmpMap
	src['A'] = 4
	src[0x4e00] = 1
	src[0x4e01] = 2
	src[0x4e02] = 3
	high := []byte{0, 2, 0, 0, 0, 2, 0, 0, 0, 0, 0, 4}
	for _, full := range []bool{false, true} {
		b := []byte{0, 0, 0, 1, 0, 3, 0, 1, 0, 0, 0, 12}
		if full {
			b[7] = 10
			b = append(b, encode12(&src, high)...)
		} else {
			small, err := encode4(&src)
			if err != nil {
				t.Fatal(err)
			}
			b = append(b, small...)
		}
		data, err := remap(b, testSlots(), 5)
		if err != nil {
			t.Fatal(err)
		}
		orig := src
		orig[0x4e00], orig[0x4e01], orig[0x4e02] = 2, 1, 0
		var bmp, all bmpMap
		end := be.Uint32(data[16:])
		if err := decode4(data[be.Uint32(data[8:]):end], &bmp); err != nil || bmp != orig {
			t.Fatalf("BMP mapping or missing glyph: %v", err)
		}
		suffix, err := decode12(data[end:], &all, 5)
		if err != nil || all != orig || full && !bytes.Equal(suffix, high) {
			t.Fatal("full repertoire changed")
		}
		for i := 0; i < len(b); i++ {
			if _, err := remap(b[:i], testSlots(), 5); err == nil {
				t.Fatal("accepted truncated cmap")
			}
		}
	}
}

func TestFormat4RoundTrip(t *testing.T) {
	var src, dst bmpMap
	for i := 32; i < 512; i++ {
		src[i] = uint16(i + 15)
	}
	for i := 0x4e00; i < 0xa000; i++ {
		if i%11 != 0 {
			src[i] = uint16(i * 103 % 45001)
		}
	}
	data, err := encode4(&src)
	if err != nil {
		t.Fatal(err)
	}
	if err = decode4(data, &dst); err != nil || src != dst {
		t.Fatal("noncontiguous glyphs lost", err)
	}
}

func TestPreferredCachedWeight(t *testing.T) {
	d := device{cache: "cache"}
	candidates := []candidate{
		{path: "Bold.ttf", alias: "Heavy", cacheDir: d.cache, ready: true, distance: 300},
		{path: "Regular.ttf", alias: "Book", cacheDir: d.cache, ready: true},
	}
	list := "Bold.ttf\tFont\nRegular.ttf\tFont\ncache/Heavy.ttf\tHeavy\ncache/Book.ttf\tBook\n"
	var out bytes.Buffer
	if err := d.catalog(candidates, strings.NewReader(list), &out); err != nil || out.String() != "Font\tBook\n" {
		t.Fatal(err, out.String())
	}
}

func TestWriteTables(t *testing.T) {
	for _, woff := range []bool{false, true} {
		head := make([]byte, 54)
		outline := bytes.Repeat([]byte{4, 2, 3}, 30001)
		tables := []table{{"glyf", bytes.NewReader(outline), len(outline), checksum(outline)}, {"head", bytes.NewReader(head), 54, 0}}
		f, err := os.CreateTemp(t.TempDir(), "cache")
		if err != nil {
			t.Fatal(err)
		}
		if err = emit(f, tables, head, woff); err != nil {
			t.Fatal(err)
		}
		if err = f.Close(); err != nil {
			t.Fatal(err)
		}
		data, err := os.ReadFile(f.Name())
		if err != nil {
			t.Fatal(err)
		}
		if woff {
			if string(data[:4]) != "wOFF" || int(be.Uint32(data[8:])) != len(data) {
				t.Fatal("bad WOFF header")
			}
			offset := be.Uint32(data[48:])
			length := be.Uint32(data[52:])
			z, err := zlib.NewReader(bytes.NewReader(data[offset : offset+length]))
			if err != nil {
				t.Fatal(err)
			}
			got, err := io.ReadAll(z)
			z.Close()
			if err != nil || !bytes.Equal(got, outline) {
				t.Fatal("WOFF changed outline")
			}
		} else if checksum(data) != magic || !bytes.Equal(data[44:44+len(outline)], outline) {
			t.Fatal("invalid SFNT checksum or glyphs")
		}
	}
}

func TestInputBoundaries(t *testing.T) {
	dir := t.TempDir()
	name := filepath.Join(dir, "local.ttf")
	if err := os.WriteFile(name, make([]byte, 256), 0600); err != nil {
		t.Fatal(err)
	}
	link := filepath.Join(dir, "link.ttf")
	if err := os.Symlink(name, link); err != nil {
		t.Fatal(err)
	}
	if _, _, err := openSource(link); err == nil {
		t.Fatal("accepted symlink")
	}
	f, info, err := openSource(name)
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	dst := filepath.Join(dir, "cached.woff")
	if err := convert(f, info, testSlots(), dst, maxSize); err == nil {
		t.Fatal("accepted malformed input")
	}
	if _, err := os.Stat(dst); !os.IsNotExist(err) {
		t.Fatal("published invalid font")
	}
	if err := convert(f, info, testSlots(), name, maxSize); err == nil {
		t.Fatal("source not protected")
	}
	if _, err := readSlots(name); err == nil {
		t.Fatal("accepted bad slot table")
	}
}

// Exercise the full conversion on a tiny SFNT without distributing a font.
// The glyph data is opaque to the converter.
func TestWebkitCache(t *testing.T) {
	dir := t.TempDir()
	path := filepath.Join(dir, "字形.ttf")
	source, err := os.Create(path)
	if err != nil {
		t.Fatal(err)
	}
	var glyphs bmpMap
	glyphs[0x4e00] = 1
	glyphs[0x4e01] = 2
	cmap := append([]byte{0, 0, 0, 1, 0, 3, 0, 10, 0, 0, 0, 12}, encode12(&glyphs, nil)...)
	head := make([]byte, 54)
	be.PutUint32(head[12:], 0x5f0f3cf5)
	maxp := make([]byte, 32)
	be.PutUint32(maxp, 0x10000)
	be.PutUint16(maxp[4:], 3)
	hhea := make([]byte, 36)
	be.PutUint16(hhea[34:], 3)
	var list []table
	add := func(tag string, b []byte) { list = append(list, table{tag, bytes.NewReader(b), len(b), checksum(b)}) }
	add("OS/2", make([]byte, 96))
	add("cmap", cmap)
	add("glyf", make([]byte, 1024))
	add("head", head)
	add("hhea", hhea)
	add("hmtx", make([]byte, 12))
	add("loca", []byte{0, 0, 0, 0, 0, 1, 2, 0})
	add("maxp", maxp)
	add("name", []byte{0, 0, 0, 0, 0, 6})
	add("post", make([]byte, 32))
	if err = emit(source, list, head, false); err != nil {
		t.Fatal(err)
	}
	source.Close()
	dest := filepath.Join(dir, "cache")
	if err := os.Mkdir(dest, 0700); err != nil {
		t.Fatal(err)
	}
	for attempt := 0; attempt < 2; attempt++ {
		f, st, err := openSource(path)
		if err != nil {
			t.Fatal(err)
		}
		if attempt == 0 {
			if err = convert(f, st, testSlots(), filepath.Join(dest, "small.woff"), 1); err == nil {
				t.Fatal("ignored size limit")
			}
			files, _ := os.ReadDir(dest)
			if len(files) != 0 {
				t.Fatal("dirty output after failure")
			}
		}
		if err = webkitCache(f, st, testSlots(), dest); err != nil {
			t.Fatal(err)
		}
		f.Close()
	}
	files, err := os.ReadDir(dest)
	if err != nil || len(files) != 1 || filepath.Ext(files[0].Name()) != ".woff" {
		t.Fatalf("unexpected cache %v %v", files, err)
	}
	testDeviceCache(t, path)
}

func testDeviceCache(t *testing.T, source string) {
	root := t.TempDir()
	d := device{root, filepath.Join(root, "fonts"), filepath.Join(root, "cache")}
	if err := os.Mkdir(d.fonts, 0755); err != nil {
		t.Fatal(err)
	}
	data, _ := os.ReadFile(source)
	path := filepath.Join(d.fonts, "中文 $(bad) 'font'.ttf")
	if err := os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	files, err := d.sources()
	if err != nil || len(files) != 1 || files[0].ready || files[0].alias == "" {
		t.Fatalf("missing original %v %v", files, err)
	}
	original := files[0]
	if err = d.run("scan"); err == nil {
		t.Fatal("obsolete menu scan accepted")
	}
	if err = d.run(original.alias); err == nil {
		t.Fatal("obsolete per-font action accepted")
	}
	identity := testSlots()
	for i := range identity {
		identity[i] = rune(0x4e00 + i)
	}
	queue := []candidate{
		{alias: wenKaiFamily, bundled: true, ready: true},
		{alias: "cached", ready: true},
		{path: "ignored.otf"},
		original, original,
	}
	if pending, skipped, failed := conversionQueue(queue, testSlots()); len(pending) != 1 || pending[0] != original || skipped != 3 || failed != 0 {
		t.Fatalf("wrong conversion total: %v, skipped=%d failed=%d", pending, skipped, failed)
	}
	if pending, skipped, failed := conversionQueue(queue, identity); len(pending) != 0 || skipped != 4 || failed != 0 {
		t.Fatalf("font without remappable glyphs counted: %v, skipped=%d failed=%d", pending, skipped, failed)
	}
	if err = d.create(original, identity); err != errNoHan {
		t.Fatal("expected no matching glyphs", err)
	}
	if n, err := d.checkStore(); err != nil || n != 0 {
		t.Fatal("unused directory reserved a cache slot", err)
	}
	if err = d.create(original, testSlots()); err != nil {
		t.Fatal(err)
	}
	files, err = d.sources()
	if err != nil || !files[0].ready {
		t.Fatal("shared cache not recognized", err)
	}
	var out bytes.Buffer
	list := path + "\tLocal\n"
	if err = d.catalog(files, strings.NewReader(list), &out); err != nil || out.String() != "Local\n" {
		t.Fatal("Fontconfig fallback", err, out.String())
	}
	newPath := filepath.Join(d.store(), original.alias, original.alias+".ttf")
	conf, err := d.prepareIndexes(append(files, files[0]))
	if err != nil {
		t.Fatal(err)
	}
	config, err := os.ReadFile(conf)
	if err != nil || bytes.Count(config, []byte("<dir>")) != 2 || !bytes.Contains(config, []byte("<dir>"+filepath.Dir(newPath)+"</dir>")) || bytes.Contains(config, []byte(filepath.Base(path))) {
		t.Fatalf("wrong or duplicated font directory: %s, %v", config, err)
	}
	before, err := os.Stat(conf)
	if err != nil {
		t.Fatal(err)
	}
	if _, err = d.prepareIndexes(files); err != nil {
		t.Fatal(err)
	}
	if after, err := os.Stat(conf); err != nil || !os.SameFile(before, after) {
		t.Fatal("rewrote config on unchanged catalog", err)
	}
	list += newPath + "\t" + original.alias + "\n"
	out.Reset()
	if err = d.catalog(files, strings.NewReader(list), &out); err != nil || out.String() != "Local\t"+original.alias+"\n" {
		t.Fatal(err, out.String())
	}
	if err := ensureDir(d.cache); err != nil {
		t.Fatal(err)
	}
	if err := os.Rename(newPath, filepath.Join(d.cache, original.alias+".ttf")); err != nil {
		t.Fatal(err)
	}
	legacy, err := d.sources()
	if err != nil || len(legacy) != 1 || legacy[0].cacheDir != d.cache {
		t.Fatal("old conversion not reused", err)
	}
	if _, err = d.prepareIndexes(legacy); err != nil {
		t.Fatal(err)
	}
	config, err = os.ReadFile(conf)
	if err != nil || !bytes.Contains(config, []byte("<dir>"+d.cache+"</dir>")) || bytes.Contains(config, []byte(original.alias)) {
		t.Fatal("expected legacy directory alone", err)
	}
	// Changing a source table invalidates the old cache key, even if the
	// filename and file length have not changed.
	data[12+16+4] ^= 1
	if err = os.WriteFile(path, data, 0600); err != nil {
		t.Fatal(err)
	}
	next, err := d.sources()
	if err != nil || next[0].ready || next[0].alias == original.alias {
		t.Fatal("stale font matched")
	}
}

func (d device) catalog(files []candidate, in io.Reader, out io.Writer) error {
	var names fontNames
	if err := names.read(in); err != nil {
		return err
	}
	return names.write(files, out)
}

func TestIndexStoreGuards(t *testing.T) {
	root := t.TempDir()
	d := device{root, filepath.Join(root, "fonts"), filepath.Join(root, "cache")}
	if err := ensureDir(d.store()); err != nil {
		t.Fatal(err)
	}
	dir := filepath.Join(d.store(), wenKaiFamily)
	if err := ensureDir(dir); err != nil {
		t.Fatal(err)
	}
	if n, err := d.checkStore(); err != nil || n != 1 {
		t.Fatal("cannot resume empty directory", err)
	}
	for _, path := range []string{dir + "/other.ttf", d.store() + "/fonts.conf", d.store() + "/index", d.store() + "/sources.v1", d.store() + "/WBInk000000000000000000000000"} {
		if err := os.Symlink(root, path); err != nil {
			t.Fatal(err)
		}
		if _, err := d.sources(); err == nil {
			t.Fatalf("followed link %q", path)
		}
		if err := os.Remove(path); err != nil {
			t.Fatal(err)
		}
	}
	if err := os.WriteFile(filepath.Join(dir, "other.ttf"), nil, 0600); err != nil {
		t.Fatal(err)
	}
	if _, err := d.sources(); err == nil {
		t.Fatal("accepted unrelated file in face directory")
	}
}
