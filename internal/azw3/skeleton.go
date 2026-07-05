package azw3

import "unicode/utf8"

func chunkBytes(data []byte, size int) []textChunk {
	if len(data) == 0 {
		return []textChunk{{data: []byte{}, start: 0}}
	}
	chunks := make([]textChunk, 0, (len(data)+size-1)/size)
	start := 0
	for start < len(data) {
		end := safeChunkEnd(data, start, min(start+size, len(data)))
		chunk := make([]byte, end-start)
		copy(chunk, data[start:end])
		chunks = append(chunks, textChunk{data: chunk, start: start})
		start = end
	}
	return chunks
}

func safeChunkEnd(data []byte, start, limit int) int {
	if limit >= len(data) {
		return len(data)
	}
	end := limit
	for end > start && !utf8.Valid(data[start:end]) {
		end--
	}
	if tagEnd := tagBoundary(data, start, end); tagEnd > start {
		end = tagEnd
	}
	if blockEnd := blockBoundary(data, start, end); blockEnd > start {
		end = blockEnd
	}
	if end <= start {
		end = limit
		for end > start && !utf8.Valid(data[start:end]) {
			end--
		}
	}
	if end <= start {
		_, sz := utf8.DecodeRune(data[start:])
		if sz <= 0 {
			return min(start+1, len(data))
		}
		return min(start+sz, len(data))
	}
	return end
}

func tagBoundary(data []byte, start, end int) int {
	lastOpen := lastIndexByte(data[start:end], '<')
	lastClose := lastIndexByte(data[start:end], '>')
	if lastOpen > lastClose {
		return start + lastOpen
	}
	return end
}

func blockBoundary(data []byte, start, end int) int {
	window := data[start:end]
	best := -1
	for _, marker := range [][]byte{
		[]byte("</p>"),
		[]byte("</h1>"),
		[]byte("</h2>"),
		[]byte("</h3>"),
		[]byte("</section>"),
		[]byte("</body>"),
	} {
		if idx := lastIndex(window, marker); idx > best {
			best = idx + len(marker)
		}
	}
	if best > 0 && end-(start+best) < 768 {
		return start + best
	}
	return end
}

func buildChunkTable(docs []docRange) []chunkEntry {
	out := make([]chunkEntry, 0, len(docs))
	for i, doc := range docs {
		out = append(out, chunkEntry{
			insertPos:      doc.start,
			selector:       "S-body",
			fileNumber:     i,
			sequenceNumber: i,
			startPos:       0,
			length:         0,
		})
	}
	return out
}

func buildSkelTable(docs []docRange) []skelEntry {
	out := make([]skelEntry, 0, len(docs))
	for i, doc := range docs {
		out = append(out, skelEntry{
			name:       "SKEL" + decimal10(i),
			chunkCount: 1,
			startPos:   doc.start,
			length:     doc.end - doc.start,
		})
	}
	return out
}

func lastIndex(data, sep []byte) int {
	for i := len(data) - len(sep); i >= 0; i-- {
		match := true
		for j := range sep {
			if data[i+j] != sep[j] {
				match = false
				break
			}
		}
		if match {
			return i
		}
	}
	return -1
}

func lastIndexByte(data []byte, b byte) int {
	for i := len(data) - 1; i >= 0; i-- {
		if data[i] == b {
			return i
		}
	}
	return -1
}
