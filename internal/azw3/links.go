package azw3

import (
	"bytes"
	"fmt"
	"html"
	"strings"

	"github.com/flashdict/kindle2flashdict/internal/ebook"
)

func compileBook(b ebook.Book) (compiledBook, error) {
	var body bytes.Buffer
	anchors := map[string]anchorTarget{}
	docRanges := make([]docRange, 0, len(b.Spine))
	for i, doc := range b.Spine {
		if i > 0 {
			body.WriteString("\n<mbp:pagebreak/>\n")
		}
		start := body.Len()
		rendered := renderDocument(b.Metadata, b.Style, doc)
		body.WriteString(rendered)
		end := body.Len()
		docRanges = append(docRanges, docRange{href: doc.Href, title: doc.Title, start: start, end: end})
		for id, offset := range findIDOffsets([]byte(rendered)) {
			anchors[doc.Href+"#"+id] = anchorTarget{offset: start + offset}
		}
		anchors[doc.Href] = anchorTarget{offset: start}
	}
	text := body.Bytes()
	chunks := chunkBytes(text, textRecordSize)
	chunkTable := buildChunkTable(docRanges)
	for href, target := range anchors {
		chunk, off := locateDocPosition(docRanges, target.offset)
		target.chunk = chunk
		target.off = off
		anchors[href] = target
	}
	return compiledBook{
		metadata:   b.Metadata,
		style:      b.Style,
		text:       text,
		chunks:     chunks,
		anchors:    anchors,
		skelTable:  buildSkelTable(docRanges),
		chunkTable: chunkTable,
		tocTable:   buildNCXTable(b.TOC, anchors, len(text)),
		guideTable: buildGuideTable(b.Guide, anchors),
	}, nil
}

type docRange struct {
	href  string
	title string
	start int
	end   int
}

func renderDocument(meta ebook.Metadata, style ebook.Style, doc ebook.Document) string {
	var body bytes.Buffer
	body.WriteString(`<?xml version="1.0" encoding="UTF-8"?>` + "\n")
	body.WriteString(`<html xmlns="http://www.w3.org/1999/xhtml" xmlns:mbp="https://kindlegen.s3.amazonaws.com/AmazonKindlePublishingGuidelines.pdf"`)
	if meta.Language != "" {
		fmt.Fprintf(&body, ` xml:lang="%s" lang="%s"`, html.EscapeString(meta.Language), html.EscapeString(meta.Language))
	}
	body.WriteString(">\n<head>\n")
	fmt.Fprintf(&body, "<title>%s</title>\n", html.EscapeString(doc.Title))
	body.WriteString("<style type=\"text/css\">\n")
	body.WriteString(css(style))
	body.WriteString("</style>\n")
	body.WriteString("</head>\n")
	renderNode(&body, doc.Body)
	body.WriteString("\n</html>\n")
	return body.String()
}

func renderNode(w *bytes.Buffer, n *ebook.Node) {
	if n == nil {
		return
	}
	if n.Type == ebook.TextNode {
		w.WriteString(html.EscapeString(n.Data))
		return
	}
	name := safeElementName(n.Data)
	if name == "" {
		name = "span"
	}
	w.WriteByte('<')
	w.WriteString(name)
	for _, attr := range n.Attr {
		key := safeAttrName(attr.Key)
		if key == "" {
			continue
		}
		fmt.Fprintf(w, ` %s="%s"`, key, html.EscapeString(attr.Val))
	}
	w.WriteByte('>')
	for _, child := range n.Children {
		renderNode(w, child)
	}
	fmt.Fprintf(w, "</%s>", name)
}

func safeElementName(name string) string {
	name = strings.TrimSpace(name)
	for _, r := range name {
		if !(r == '-' || r == ':' || r >= 'a' && r <= 'z' || r >= 'A' && r <= 'Z' || r >= '0' && r <= '9') {
			return ""
		}
	}
	return name
}

func safeAttrName(name string) string {
	return safeElementName(name)
}

func findIDOffsets(data []byte) map[string]int {
	out := map[string]int{}
	pos := 0
	for {
		idx := bytes.Index(data[pos:], []byte(` id="`))
		if idx < 0 {
			return out
		}
		attrStart := pos + idx + len(` id="`)
		attrEnd := bytes.IndexByte(data[attrStart:], '"')
		if attrEnd < 0 {
			return out
		}
		id := html.UnescapeString(string(data[attrStart : attrStart+attrEnd]))
		tagStart := bytes.LastIndexByte(data[:pos+idx], '<')
		if tagStart < 0 {
			tagStart = pos + idx
		}
		if id != "" {
			out[id] = tagStart
		}
		pos = attrStart + attrEnd + 1
	}
}

func locateDocPosition(docs []docRange, offset int) (int, int) {
	for i, doc := range docs {
		if offset >= doc.start && offset < doc.end {
			return i, offset - doc.start
		}
	}
	if len(docs) == 0 {
		return 0, 0
	}
	last := len(docs) - 1
	return last, max(0, docs[last].end-docs[last].start-1)
}
