package main

import (
	"bytes"
	"compress/zlib"
	"errors"
	"fmt"
	"io"
	"os"
	"sort"
)

const maxSize = 64 << 20
const magic = 0xb1b0afba

var errFont = errors.New("invalid or unsupported static TrueType font")

type table struct {
	tag    string
	data   io.ReaderAt
	length int
	sum    uint32
}

func (t table) read(limit int) ([]byte, error) {
	if t.length < 1 || t.length > limit {
		return nil, errFont
	}
	b := make([]byte, t.length)
	if _, err := t.data.ReadAt(b, 0); err != nil {
		return nil, err
	}
	if checksum(b) != t.sum {
		return nil, fmt.Errorf("bad %s checksum", t.tag)
	}
	return b, nil
}

func checksum(b []byte) uint32 {
	var s uint32
	for len(b) >= 4 {
		s += be.Uint32(b)
		b = b[4:]
	}
	for i, c := range b {
		s += uint32(c) << uint(24-8*i)
	}
	return s
}

func directory(f *os.File, size int64) (map[string]table, error) {
	var header [12]byte
	if size > maxSize || size < 12 {
		return nil, errFont
	}
	if _, err := f.ReadAt(header[:], 0); err != nil {
		return nil, err
	}
	n := int(be.Uint16(header[4:]))
	if be.Uint32(header[:]) != 0x10000 || n == 0 || n > 128 {
		return nil, errFont
	}
	tables := make(map[string]table, n)
	type region struct{ start, end int64 }
	var spans []region
	for i := 0; i < n; i++ {
		var r [16]byte
		if _, err := f.ReadAt(r[:], int64(12+16*i)); err != nil {
			return nil, err
		}
		tag := string(r[:4])
		start, l := int64(be.Uint32(r[8:])), int64(be.Uint32(r[12:]))
		if start%4 != 0 || start < int64(12+16*n) || l == 0 || start+l > size || tables[tag].data != nil {
			return nil, errFont
		}
		for _, c := range tag {
			if c < 32 || c > 126 {
				return nil, errFont
			}
		}
		for _, s := range spans {
			if start < s.end && start+l > s.start {
				return nil, errFont
			}
		}
		spans = append(spans, region{start, start + l})
		tables[tag] = table{tag, io.NewSectionReader(f, start, l), int(l), be.Uint32(r[4:])}
	}
	for _, tag := range []string{"glyf", "loca", "head", "hhea", "hmtx", "maxp", "name", "post", "OS/2", "cmap"} {
		if tables[tag].data == nil {
			return nil, errFont
		}
	}
	if tables["fvar"].data != nil || tables["CFF "].data != nil || tables["CFF2"].data != nil {
		return nil, errFont
	}
	delete(tables, "DSIG") // Changing the cmap invalidates any existing signature.
	return tables, nil
}

// Keep the original attribution, license, version and other non-family records.
// Do not register a remapped font under the original family's name.
func renameFont(b []byte, family string) ([]byte, error) {
	if len(b) < 6 || be.Uint16(b) != 0 {
		return nil, errFont
	}
	count, base := int(be.Uint16(b[2:])), int(be.Uint16(b[4:]))
	if count > 1024 || base < 6+12*count || base > len(b) {
		return nil, errFont
	}
	out := make([]byte, 6)
	var text []byte
	for i := 0; i < count; i++ {
		row := b[6+i*12 : 6+(i+1)*12]
		offset, length := int(be.Uint16(row[10:])), int(be.Uint16(row[8:]))
		if base+offset+length > len(b) {
			return nil, errFont
		}
		switch be.Uint16(row[6:]) {
		case 1, 2, 3, 4, 6, 16, 17, 18, 21, 22, 25:
			continue
		}
		if len(text)+length > 65535 {
			return nil, errFont
		}
		out = append(out, row...)
		be.PutUint16(out[len(out)-2:], uint16(len(text)))
		text = append(text, b[base+offset:base+offset+length]...)
	}
	for _, id := range []uint16{1, 2, 3, 4, 6} {
		value := family
		if id == 2 {
			value = "Regular"
		}
		if len(text)+2*len(value) > 65535 {
			return nil, errFont
		}
		for _, x := range []uint16{3, 1, 0x409, id, uint16(2 * len(value)), uint16(len(text))} {
			out = be.AppendUint16(out, x)
		}
		for _, c := range value {
			text = be.AppendUint16(text, uint16(c))
		}
	}
	records := out[6:]
	// Name records must be sorted on platform, encoding, language and name ID.
	for i := 12; i < len(records); i += 12 {
		for j := i; j > 0 && bytes.Compare(records[j:j+8], records[j-12:j-4]) < 0; j -= 12 {
			var tmp [12]byte
			copy(tmp[:], records[j:j+12])
			copy(records[j:j+12], records[j-12:j])
			copy(records[j-12:j], tmp[:])
		}
	}
	be.PutUint16(out[2:], uint16(len(records)/12))
	be.PutUint16(out[4:], uint16(len(out)))
	return append(out, text...), nil
}

func glyphCount(tables map[string]table) (uint32, error) {
	maxp, err := tables["maxp"].read(32)
	if err != nil || len(maxp) != 32 || be.Uint32(maxp) != 0x10000 {
		return 0, errFont
	}
	glyphs := uint32(be.Uint16(maxp[4:]))
	if glyphs < 2 {
		return 0, errFont
	}
	return glyphs, nil
}

func prepare(tables map[string]table, slots []rune) ([]table, []byte, error) {
	os2, err := tables["OS/2"].read(4096)
	if err != nil || len(os2) < 78 {
		return nil, nil, errFont
	}
	if be.Uint16(os2[8:]) != 0 {
		return nil, nil, errors.New("font embedding is restricted")
	}
	glyphs, err := glyphCount(tables)
	if err != nil {
		return nil, nil, err
	}
	head := make([]byte, 54)
	h := tables["head"]
	if h.length != 54 {
		return nil, nil, errFont
	}
	if _, err = h.data.ReadAt(head, 0); err != nil {
		return nil, nil, err
	}
	clear(head[8:12])
	if be.Uint32(head[12:]) != 0x5f0f3cf5 || checksum(head) != h.sum {
		return nil, nil, errFont
	}
	format := be.Uint16(head[50:])
	if format > 1 || tables["loca"].length != (int(glyphs)+1)*(2+int(format)*2) {
		return nil, nil, errFont
	}
	cmap, err := tables["cmap"].read(1 << 20)
	if err != nil {
		return nil, nil, err
	}
	cmap, err = remap(cmap, slots, glyphs)
	if err != nil {
		return nil, nil, err
	}
	name, err := tables["name"].read(128 << 10)
	if err != nil {
		return nil, nil, err
	}
	name, err = renameFont(name, cacheFamily(tables))
	if err != nil {
		return nil, nil, err
	}
	for tag, b := range map[string][]byte{"head": head, "name": name, "cmap": cmap} {
		tables[tag] = table{tag, bytes.NewReader(b), len(b), checksum(b)}
	}
	list := make([]table, 0, len(tables))
	for _, t := range tables {
		list = append(list, t)
	}
	sort.Slice(list, func(i, j int) bool { return list[i].tag < list[j].tag })
	return list, head, nil
}

func padded(n int) int { return (n + 3) &^ 3 }

// Compute checkSumAdjustment against the reconstructed SFNT even for WOFF.
// Data is emitted in the same order as the sorted directory for both formats.
func sfntHeader(list []table, head []byte) ([]byte, int) {
	n := len(list)
	b := make([]byte, 12+16*n)
	be.PutUint32(b, 0x10000)
	be.PutUint16(b[4:], uint16(n))
	searchHeader(b[6:], n, 16)
	size := len(b)
	var sum uint32
	for i, t := range list {
		r := b[12+i*16:]
		copy(r, t.tag)
		be.PutUint32(r[4:], t.sum)
		be.PutUint32(r[8:], uint32(size))
		be.PutUint32(r[12:], uint32(t.length))
		size += padded(t.length)
		sum += t.sum
	}
	be.PutUint32(head[8:], magic-sum-checksum(b))
	return b, size
}

func writeTable(w io.Writer, t table, buf []byte) error {
	var sum uint32
	for pos := 0; pos < t.length; {
		chunk := buf[:min(len(buf), t.length-pos)]
		if _, err := t.data.ReadAt(chunk, int64(pos)); err != nil {
			return err
		}
		sum += checksum(chunk)
		if _, err := w.Write(chunk); err != nil {
			return err
		}
		pos += len(chunk)
	}
	if t.tag != "head" && sum != t.sum {
		return fmt.Errorf("bad %s checksum", t.tag)
	}
	return nil
}

func emit(f *os.File, list []table, head []byte, woff bool) error {
	header, size := sfntHeader(list, head)
	if size > maxSize {
		return errFont
	}
	var compressor *zlib.Writer
	if woff {
		header = make([]byte, 44+20*len(list))
		copy(header, "wOFF")
		be.PutUint32(header[4:], 0x10000)
		be.PutUint16(header[12:], uint16(len(list)))
		be.PutUint32(header[16:], uint32(size))
		be.PutUint16(header[20:], 1)
		compressor = zlib.NewWriter(f)
	}
	if _, err := f.Write(header); err != nil {
		return err
	}
	pos := len(header)
	buf := make([]byte, 32<<10)
	for i, t := range list {
		length := t.length
		if woff && t.length > 128 {
			compressor.Reset(f)
			if err := writeTable(compressor, t, buf); err != nil {
				return err
			}
			if err := compressor.Close(); err != nil {
				return err
			}
			end, err := f.Seek(0, io.SeekCurrent)
			if err != nil {
				return err
			}
			if end-int64(pos) < int64(t.length) {
				length = int(end) - pos
			} else if _, err = f.Seek(int64(pos), io.SeekStart); err != nil {
				return err
			}
		}
		if length == t.length {
			if err := writeTable(f, t, buf); err != nil {
				return err
			}
		}
		if woff {
			r := header[44+20*i:]
			copy(r, t.tag)
			be.PutUint32(r[4:], uint32(pos))
			be.PutUint32(r[8:], uint32(length))
			be.PutUint32(r[12:], uint32(t.length))
			be.PutUint32(r[16:], t.sum)
		}
		if pad := padded(length) - length; pad > 0 {
			if _, err := f.Write([]byte{0, 0, 0}[:pad]); err != nil {
				return err
			}
		}
		pos += padded(length)
	}
	if woff {
		if pos > maxSize {
			return errFont
		}
		be.PutUint32(header[8:], uint32(pos))
		if _, err := f.WriteAt(header, 0); err != nil {
			return err
		}
		return f.Truncate(int64(pos))
	}
	return nil
}
