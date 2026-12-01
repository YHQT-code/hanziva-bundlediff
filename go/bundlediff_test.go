package bundlediff_test

import (
	"fmt"
	"reflect"
	"strings"
	"testing"

	"github.com/yhqt-code/hanziva-bundlediff/go"
)

func manifestJSON(files ...string) string {
	return `{"format":"hanziva-fileledger/v1","files":[` + strings.Join(files, ",") + `]}`
}

func evidenceJSON(path, size, hash string) string {
	return fmt.Sprintf(`{"path":%s,"size":%s,"sha256":"%s"}`, path, size, hash)
}

func mustParse(t *testing.T, input string) bundlediff.Manifest {
	t.Helper()
	manifest, err := bundlediff.Parse(strings.NewReader(input))
	if err != nil {
		t.Fatalf("Parse() error: %v", err)
	}
	return manifest
}

func TestCompare(t *testing.T) {
	oldHash := strings.Repeat("a", 64)
	newHash := strings.Repeat("b", 64)
	before := mustParse(t, manifestJSON(
		evidenceJSON(`"\ue000-art.txt"`, "12", oldHash),
		evidenceJSON(`"reports/summary.csv"`, "19", oldHash),
		evidenceJSON(`"docs/notes.txt"`, "41", oldHash),
	))
	after := mustParse(t, manifestJSON(
		evidenceJSON(`"\ud800\udc00-art.txt"`, "12", newHash),
		evidenceJSON(`"reports/summary.csv"`, "19", newHash),
		evidenceJSON(`"docs/notes.txt"`, "41", oldHash),
	))

	report := bundlediff.Compare(before, after)
	wantCounts := bundlediff.Counts{Added: 1, Removed: 1, Modified: 1, Unchanged: 1}
	if report.Counts != wantCounts {
		t.Errorf("counts = %+v, want %+v", report.Counts, wantCounts)
	}
	notes := &bundlediff.Evidence{Path: "docs/notes.txt", Size: 41, SHA256: oldHash}
	wantRows := []bundlediff.Row{
		{Path: notes.Path, Status: bundlediff.Unchanged, Before: notes, After: notes},
		{
			Path:   "reports/summary.csv",
			Status: bundlediff.Modified,
			Before: &bundlediff.Evidence{Path: "reports/summary.csv", Size: 19, SHA256: oldHash},
			After:  &bundlediff.Evidence{Path: "reports/summary.csv", Size: 19, SHA256: newHash},
		},
		// BundleDiff sorts UTF-16 units, so U+10000 precedes U+E000.
		{
			Path:   "\U00010000-art.txt",
			Status: bundlediff.Added,
			After:  &bundlediff.Evidence{Path: "\U00010000-art.txt", Size: 12, SHA256: newHash},
		},
		{
			Path:   "\ue000-art.txt",
			Status: bundlediff.Removed,
			Before: &bundlediff.Evidence{Path: "\ue000-art.txt", Size: 12, SHA256: oldHash},
		},
	}
	if !reflect.DeepEqual(report.Rows, wantRows) {
		t.Errorf("rows = %+v, want %+v", report.Rows, wantRows)
	}
}

func TestParseBOMAndIntegralJSONNumber(t *testing.T) {
	before := mustParse(t, manifestJSON())
	after := mustParse(t, "\uFEFF"+manifestJSON(
		evidenceJSON(`"Café/notes.txt"`, "1.20e2", strings.Repeat("a", 64)),
	))
	report := bundlediff.Compare(before, after)
	if len(report.Rows) != 1 || report.Rows[0].After == nil || report.Rows[0].After.Size != 120 {
		t.Fatalf("unexpected report for integral exponent: %+v", report)
	}
}

func TestParseRejectsInvalidManifest(t *testing.T) {
	hash := strings.Repeat("a", 64)
	tests := []struct {
		name  string
		input string
	}{
		{"duplicate key with alternate escaping", `{"format":"hanziva-fileledger/v1","files":[],"\u0066iles":[]}`},
		{"invalid UTF-8", manifestJSON(evidenceJSON(`"bad`+"\xff"+`.txt"`, "1", hash))},
		{"unpaired surrogate", manifestJSON(evidenceJSON(`"bad\ud800.txt"`, "1", hash))},
		{"decomposed Unicode", manifestJSON(evidenceJSON(`"Cafe\u0301.txt"`, "1", hash))},
		{"reserved Windows path", manifestJSON(evidenceJSON(`"archive/COM¹.txt"`, "1", hash))},
		{"case-folded filename collision", manifestJSON(
			evidenceJSON(`"Straße.txt"`, "1", hash), evidenceJSON(`"STRASSE.txt"`, "1", hash),
		)},
		{"inconsistent directory casing", manifestJSON(
			evidenceJSON(`"Docs/a.txt"`, "1", hash), evidenceJSON(`"docs/b.txt"`, "1", hash),
		)},
		{"file used as a directory", manifestJSON(
			evidenceJSON(`"docs"`, "1", hash), evidenceJSON(`"docs/a.txt"`, "1", hash),
		)},
		{"fractional size", manifestJSON(evidenceJSON(`"notes.txt"`, "1e-2", hash))},
		{"unsafe integer size", manifestJSON(evidenceJSON(`"notes.txt"`, "9007199254740992", hash))},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if _, err := bundlediff.Parse(strings.NewReader(test.input)); err == nil {
				t.Error("Parse() accepted an invalid manifest")
			}
		})
	}
}

func ExampleCompare() {
	before, err := bundlediff.Parse(strings.NewReader(
		`{"format":"hanziva-fileledger/v1","files":[]}`,
	))
	if err != nil {
		panic(err)
	}
	after, err := bundlediff.Parse(strings.NewReader(`{
		"format":"hanziva-fileledger/v1",
		"files":[{
			"path":"notes.txt",
			"size":0,
			"sha256":"e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855"
		}]
	}`))
	if err != nil {
		panic(err)
	}

	report := bundlediff.Compare(before, after)
	fmt.Printf("%d file added\n", report.Counts.Added)
	// Output: 1 file added
}
