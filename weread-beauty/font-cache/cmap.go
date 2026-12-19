package main

import (
	"encoding/binary"
	"errors"
	"math/bits"
)

var be = binary.BigEndian
var errNoHan = errors.New("no remappable Han glyphs")
var errCmap = errors.New("invalid or unsupported Unicode cmap")

type bmpMap [65536]uint16

// Both SFNT directories and format 4 use a power-of-two search header.
func searchHeader(b []byte, n, unit int) {
	shift := bits.Len(uint(n)) - 1
	size := unit << shift
	be.PutUint16(b, uint16(size))
	be.PutUint16(b[2:], uint16(shift))
	be.PutUint16(b[4:], uint16(unit*n-size))
}

func decode4(b []byte, dst *bmpMap) error {
	if len(b) < 24 || int(be.Uint16(b[2:])) != len(b) {
		return errCmap
	}
	n := int(be.Uint16(b[6:])) / 2
	if n == 0 || b[7]&1 != 0 || len(b) < 16+8*n || be.Uint16(b[14+2*n:]) != 0 {
		return errCmap
	}
	end := -1
	for i := 0; i < n; i++ {
		start := int(be.Uint16(b[16+2*n+2*i:]))
		if start <= end {
			return errCmap
		}
		end = int(be.Uint16(b[14+2*i:]))
		delta := be.Uint16(b[16+4*n+2*i:])
		ptr := 16 + 6*n + 2*i
		offset := int(be.Uint16(b[ptr:]))
		if end < start || offset%2 != 0 || offset != 0 && (ptr+offset < 16+8*n || ptr+offset+2*(end-start+1) > len(b)) {
			return errCmap
		}
		for cp := start; cp <= end; cp++ {
			gid := uint16(cp)
			if offset != 0 {
				gid = be.Uint16(b[ptr+offset+2*(cp-start):])
				if gid == 0 {
					continue
				}
			}
			dst[cp] = gid + delta
		}
	}
	if end != 65535 || dst[end] != 0 {
		return errCmap
	}
	return nil
}

// Supplementary code points are never remapped. Retain their ranges without
// expanding them into a million-entry Unicode array.
func decode12(b []byte, dst *bmpMap, glyphs uint32) ([]byte, error) {
	if len(b) < 16 || (len(b)-16)%12 != 0 || be.Uint32(b[12:]) != uint32((len(b)-16)/12) {
		return nil, errCmap
	}
	var high []byte
	var next uint32
	for r := b[16:]; len(r) > 0; r = r[12:] {
		start, end, id := be.Uint32(r), be.Uint32(r[4:]), be.Uint32(r[8:])
		if start < next || end < start || end > 0x10ffff || id >= glyphs || end-start >= glyphs-id {
			return nil, errCmap
		}
		next = end + 1
		for x := start; x <= end && x <= 65535; x++ {
			dst[x] = uint16(id + x - start)
		}
		if end >= 65536 {
			first := max(start, 65536)
			high = be.AppendUint32(high, first)
			high = be.AppendUint32(high, end)
			high = be.AppendUint32(high, id+first-start)
		}
	}
	return high, nil
}

type mappedCmap struct {
	bmp       bmpMap
	high, uvs []byte
}

// Choose a Unicode repertoire shared by the legacy BMP and full-range
// subtables. Keep format 14 variation selectors independent of both.
func mapGlyphs(b []byte, slots []rune, glyphs uint32) (*mappedCmap, error) {
	if len(b) < 4 || be.Uint16(b) != 0 || len(slots) != 0x5200 {
		return nil, errCmap
	}
	count := int(be.Uint16(b[2:]))
	if count > 64 || len(b) < 4+count*8 {
		return nil, errCmap
	}
	var four, full, uvs []byte
	for i := 0; i < count; i++ {
		r := b[4+i*8:]
		platform, enc := be.Uint16(r), be.Uint16(r[2:])
		if platform != 0 && !(platform == 3 && (enc == 1 || enc == 10)) {
			continue
		}
		pos := be.Uint32(r[4:])
		if pos < uint32(4+count*8) || pos > uint32(len(b)-4) {
			return nil, errCmap
		}
		sub := b[pos:]
		switch be.Uint16(sub) {
		case 4:
			size := int(be.Uint16(sub[2:]))
			if size < 24 || size > len(sub) {
				return nil, errCmap
			}
			if platform == 3 || four == nil {
				four = sub[:size]
			}
		case 12:
			if len(sub) < 16 {
				return nil, errCmap
			}
			size := be.Uint32(sub[4:])
			if size < 16 || size > uint32(len(sub)) {
				return nil, errCmap
			}
			if platform == 3 || full == nil {
				full = sub[:size]
			}
		case 14:
			if platform != 0 || enc != 5 || len(sub) < 10 {
				return nil, errCmap
			}
			size := be.Uint32(sub[2:])
			if size < 10 || size > uint32(len(sub)) || be.Uint32(sub[6:]) > (size-10)/11 {
				return nil, errCmap
			}
			uvs = sub[:size]
		default:
			return nil, errCmap
		}
	}
	var src bmpMap
	var high []byte
	if full != nil {
		var err error
		high, err = decode12(full, &src, glyphs)
		if err != nil {
			return nil, err
		}
	} else if err := decode4(four, &src); err != nil {
		return nil, err
	}
	for cp, gid := range src {
		if uint32(gid) >= glyphs || (cp == 65535 || cp >= 0xd800 && cp <= 0xdfff) && gid != 0 {
			return nil, errCmap
		}
	}
	// Read from the original entries even for cycles. A missing source glyph
	// must become .notdef, never an unrelated glyph at the old slot.
	dst := &mappedCmap{bmp: src, high: high, uvs: uvs}
	mapped := false
	for i, cp := range slots {
		if cp < 0x4e00 || cp > 0x9fff {
			return nil, errCmap
		}
		dst.bmp[0x4e00+i] = src[cp]
		if cp != rune(i+0x4e00) && src[cp] != 0 {
			mapped = true
		}
	}
	if !mapped {
		return nil, errNoHan
	}
	return dst, nil
}

func remap(b []byte, slots []rune, glyphs uint32) ([]byte, error) {
	dst, err := mapGlyphs(b, slots, glyphs)
	if err != nil {
		return nil, err
	}
	small, err := encode4(&dst.bmp)
	if err != nil {
		return nil, err
	}
	large := encode12(&dst.bmp, dst.high)
	uvs := dst.uvs
	n := 4
	if uvs != nil {
		n++
	}
	out := make([]byte, 4+8*n, 4+8*n+len(small)+len(large)+len(uvs))
	be.PutUint16(out[2:], uint16(n))
	record := func(i, p, e, offset int) {
		r := out[4+i*8:]
		be.PutUint16(r, uint16(p))
		be.PutUint16(r[2:], uint16(e))
		be.PutUint32(r[4:], uint32(offset))
	}
	record(0, 0, 3, len(out))
	record(n-2, 3, 1, len(out))
	out = append(out, small...)
	record(1, 0, 4, len(out))
	record(n-1, 3, 10, len(out))
	out = append(out, large...)
	if uvs != nil {
		record(2, 0, 5, len(out))
		out = append(out, uvs...)
	}
	return out, nil
}

func encode12(m *bmpMap, high []byte) []byte {
	b := make([]byte, 16, 16+len(high)+12*0x5200)
	be.PutUint16(b, 12)
	for i := 0; i < len(m); {
		if m[i] == 0 {
			i++
			continue
		}
		start := i
		i++
		for i < len(m) && m[i] != 0 && m[i] == m[i-1]+1 {
			i++
		}
		b = be.AppendUint32(b, uint32(start))
		b = be.AppendUint32(b, uint32(i-1))
		b = be.AppendUint32(b, uint32(m[start]))
	}
	b = append(b, high...)
	be.PutUint32(b[4:], uint32(len(b)))
	be.PutUint32(b[12:], uint32((len(b)-16)/12))
	return b
}

// A segment takes eight bytes. Use deltas for consecutive runs, and pack
// irregular Han slots into glyph arrays rather than one segment per glyph.
func encode4(m *bmpMap) ([]byte, error) {
	type segment struct {
		start, end int
		array      bool
	}
	var segs []segment
	words := 0
	for i := 0; i < 65535; {
		if m[i] == 0 {
			i++
			continue
		}
		start := i
		i++
		for i < 65535 && m[i] != 0 && m[i] == m[i-1]+1 {
			i++
		}
		if i-start < 5 && len(segs) > 0 {
			last := &segs[len(segs)-1]
			if start-last.end <= 4 && (last.array || last.end-last.start < 4) {
				if !last.array {
					words += last.end - last.start + 1
				}
				words += i - 1 - last.end
				last.end = i - 1
				last.array = true
				continue
			}
		}
		segs = append(segs, segment{start, i - 1, false})
	}
	segs = append(segs, segment{65535, 65535, false})
	n := len(segs)
	size := 16 + 8*n + 2*words
	if size > 65535 {
		return nil, errors.New("remapped BMP exceeds format 4 limit")
	}
	b := make([]byte, 16+8*n, size)
	be.PutUint16(b, 4)
	be.PutUint16(b[2:], uint16(size))
	be.PutUint16(b[6:], uint16(n*2))
	searchHeader(b[8:], n, 2)
	for i, s := range segs {
		be.PutUint16(b[14+2*i:], uint16(s.end))
		be.PutUint16(b[16+2*n+2*i:], uint16(s.start))
		if s.array {
			ptr := 16 + 6*n + 2*i
			be.PutUint16(b[ptr:], uint16(len(b)-ptr))
			for _, v := range m[s.start : s.end+1] {
				b = be.AppendUint16(b, v)
			}
		} else {
			be.PutUint16(b[16+4*n+2*i:], m[s.start]-uint16(s.start))
		}
	}
	return b, nil
}
