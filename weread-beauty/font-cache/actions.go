package main

import (
	"bytes"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"path/filepath"
	"time"
)

func (d device) run(action string) error {
	if action != "all" && action != "catalog" {
		return errors.New("expected catalog or all")
	}
	start := time.Now()
	files, err := d.sources()
	if err != nil {
		return err
	}
	if action == "catalog" {
		scan := time.Now()
		if _, err = d.prepareIndexes(files); err != nil {
			return err
		}
		indexed := time.Now()
		var rows bytes.Buffer
		names, err := listFonts(os.Getenv("FONTCONFIG_FILE"))
		if err != nil {
			return err
		}
		if err = names.write(files, &rows); err != nil {
			return err
		}
		listed := time.Now()
		if _, err = rows.WriteTo(os.Stdout); err != nil {
			return err
		}
		fmt.Fprintf(os.Stderr, "font-cache: candidates=%d inspect_ms=%d index_ms=%d fc_list_ms=%d\n", len(files), scan.Sub(start).Milliseconds(), indexed.Sub(scan).Milliseconds(), listed.Sub(indexed).Milliseconds())
		return nil
	}
	slots, err := readSlots(filepath.Join(d.root, "fonts", "fzys-v1.table"))
	if err != nil {
		return err
	}
	pending, skipped, failed := conversionQueue(files, slots)
	created := 0
	for i, c := range pending {
		fontStatus(fmt.Sprintf("Converting %d/%d - no USB", i+1, len(pending)))
		if err := d.create(c, slots); err != nil {
			failed++
			fmt.Fprintf(os.Stderr, "conversion %d/%d: %v\n", i+1, len(pending), err)
			continue
		}
		created++
	}
	if checkDir(d.fonts) == nil {
		fontStatus("Indexing fonts - no USB")
	}
	if created > 0 {
		files, err = d.sources()
		if err != nil {
			return err
		}
	}
	fmt.Fprintf(os.Stderr, "converted=%d skipped=%d failed=%d\n", created, skipped, failed)
	if err = d.warm(files); err != nil {
		return fmt.Errorf("font index incomplete, retry local font conversion: %w", err)
	}
	if failed != 0 {
		return errors.New("some fonts could not be converted")
	}
	if created == 0 {
		fontStatus("Done - no new fonts")
	} else {
		fontStatus(fmt.Sprintf("Done - %d/%d fonts converted", created, len(pending)))
	}
	return nil
}

// Only KUAL conversion builds a queue. Inspect one cmap at a time to exclude
// non-Han fonts without retaining font data or slowing down reader startup.
func conversionQueue(files []candidate, slots []rune) (pending []candidate, skipped, failed int) {
	seen := make(map[string]bool)
	for i, c := range files {
		if c.alias == "" {
			continue
		}
		if c.ready || seen[c.alias] {
			skipped++
			continue
		}
		seen[c.alias] = true
		if err := checkMapping(c, slots); err != nil {
			if errors.Is(err, errNoHan) {
				skipped++
			} else {
				failed++
				fmt.Fprintf(os.Stderr, "font %d scan: %v\n", i+1, err)
			}
			continue
		}
		pending = append(pending, c)
	}
	return
}

func checkMapping(c candidate, slots []rune) error {
	f, st, err := openSource(c.path)
	if err != nil {
		return err
	}
	defer f.Close()
	tables, err := directory(f, st.Size())
	if err != nil {
		return err
	}
	glyphs, err := glyphCount(tables)
	if err != nil {
		return err
	}
	cmap, err := tables["cmap"].read(1 << 20)
	if err != nil {
		return err
	}
	_, err = mapGlyphs(cmap, slots, glyphs)
	return err
}

// KPW1 uses 16-pixel cells. Pad the line so a shorter status erases the
// previous one. A display error must never discard a valid font conversion.
func fontStatus(message string) {
	fmt.Fprintln(os.Stderr, message)
	cmd := exec.Command("/usr/sbin/eips", "1", "1", fmt.Sprintf("%-30s", message))
	cmd.Stderr = os.Stderr
	if err := cmd.Run(); err != nil && !errors.Is(err, os.ErrNotExist) {
		fmt.Fprintln(os.Stderr, "font progress display:", err)
	}
}
