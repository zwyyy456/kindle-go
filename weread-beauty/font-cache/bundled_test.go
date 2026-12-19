package main

import (
	"bytes"
	"encoding/binary"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

func TestBundledCatalog(t *testing.T) {
	d := device{cache: "cache"}
	f := candidate{path: "wenkai/" + wenKaiFamily + ".ttf", alias: wenKaiFamily, bundled: true, ready: true}
	user := candidate{path: "fonts/book.ttf"}
	for _, tc := range []struct{ lines, want string }{
		{f.path + "\t" + wenKaiFamily + "\n", "LXGW WenKai\t" + wenKaiFamily + "\n"},
		{f.path + "\tWrong\n", ""},
		{"fonts/book.ttf\t霞鹜文楷\n", "霞鹜文楷\n"},
		{f.path + "\t" + wenKaiFamily + "\nfonts/book.ttf\t霞鹜文楷\n", "LXGW WenKai\t" + wenKaiFamily + "\n"},
		{f.path + "\t" + wenKaiFamily + "\nfonts/book.ttf\tUser\n", "LXGW WenKai\t" + wenKaiFamily + "\nUser\n"},
	} {
		var buf bytes.Buffer
		if err := d.catalog([]candidate{f, user}, strings.NewReader(tc.lines), &buf); err != nil || buf.String() != tc.want {
			t.Fatalf("catalog %q: got %q, want %q (%v)", tc.lines, buf.String(), tc.want, err)
		}
	}
}

func TestBundledFontconfigIndexes(t *testing.T) {
	// The cache filename and both absolute strings are specific to the installation path.
	for reader, index := range map[string]string{
		"weread-kpw1-webkit": "22f65f0f496e1a906e72e63be5c3f169",
		"weread-standalone":  "767056202de29d7c44d189f763bcd656",
	} {
		data, err := os.ReadFile(filepath.Join("index", index+"-le32d8.cache-3"))
		if err != nil {
			t.Fatal(err)
		}
		dir := "/mnt/us/extensions/" + reader + "/wenkai"
		if len(data) < 32 || binary.LittleEndian.Uint32(data[4:]) != 3 ||
			int(binary.LittleEndian.Uint32(data[8:])) != len(data) ||
			!bytes.HasPrefix(data[32:], []byte(dir+"\x00")) ||
			!bytes.Contains(data, []byte(dir+"/"+wenKaiFamily+".ttf\x00")) ||
			bytes.Count(data, []byte("/mnt/us/")) != 2 {
			t.Fatalf("invalid private font index for %s", reader)
		}
	}
}
