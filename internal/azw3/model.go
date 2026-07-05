package azw3

import "github.com/flashdict/kindle2flashdict/internal/ebook"

const textRecordSize = 4096
const nullIndex = 0xffffffff

type compiledBook struct {
	metadata ebook.Metadata
	style    ebook.Style

	text       []byte
	chunks     []textChunk
	anchors    map[string]anchorTarget
	skelTable  []skelEntry
	chunkTable []chunkEntry
	tocTable   []ncxEntry
	guideTable []guideEntry

	firstNonTextRecord int
	chunkIndexRecord   uint32
	skelIndexRecord    uint32
	guideIndexRecord   uint32
	ncxIndexRecord     uint32
	fdstRecord         uint32
	flisRecord         uint32
	fcisRecord         uint32
	fdstCount          uint32
}

type record struct {
	data []byte
}

type textChunk struct {
	data  []byte
	start int
}

type anchorTarget struct {
	offset int
	chunk  int
	off    int
}

type skelEntry struct {
	name       string
	chunkCount int
	startPos   int
	length     int
}

type chunkEntry struct {
	insertPos      int
	selector       string
	fileNumber     int
	sequenceNumber int
	startPos       int
	length         int
}

type ncxEntry struct {
	index      int
	label      string
	depth      int
	offset     int
	length     int
	posFID     [2]int
	parent     int
	firstChild int
	lastChild  int
}

type guideEntry struct {
	title  string
	typ    string
	posFID [2]int
}
