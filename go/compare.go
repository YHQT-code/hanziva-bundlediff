package bundlediff

import (
	"sort"
	"unicode/utf8"
)

// Status describes the change to a file at a given path.
type Status string

const (
	// Added means the path appears only in the after manifest.
	Added Status = "added"
	// Removed means the path appears only in the before manifest.
	Removed Status = "removed"
	// Modified means the path appears in both manifests with a different size or digest.
	Modified Status = "modified"
	// Unchanged means both manifests record the same size and digest at the path.
	Unchanged Status = "unchanged"
)

// Counts contains the number of paths in each change category.
type Counts struct {
	Added     int `json:"added"`
	Removed   int `json:"removed"`
	Modified  int `json:"modified"`
	Unchanged int `json:"unchanged"`
}

// Row reports a path's status and evidence. A nil side means the file was absent.
type Row struct {
	Path   string    `json:"path"`
	Status Status    `json:"status"`
	Before *Evidence `json:"before"`
	After  *Evidence `json:"after"`
}

// Report contains one row per distinct path and the corresponding counts.
type Report struct {
	Rows   []Row  `json:"rows"`
	Counts Counts `json:"counts"`
}

// Compare compares two parsed manifests by exact path. Rows use the UTF-16
// lexical order of the BundleDiff browser and Node.js tools.
func Compare(before, after Manifest) Report {
	paths := make([]string, 0, len(before.files)+len(after.files))
	for path := range before.files {
		paths = append(paths, path)
	}
	for path := range after.files {
		if _, exists := before.files[path]; !exists {
			paths = append(paths, path)
		}
	}
	sort.Slice(paths, func(i, j int) bool { return utf16Less(paths[i], paths[j]) })

	report := Report{Rows: make([]Row, 0, len(paths))}
	for _, path := range paths {
		previous, hadPrevious := before.files[path]
		current, hasCurrent := after.files[path]
		row := Row{Path: path}
		if hadPrevious {
			row.Before = &previous
		}
		if hasCurrent {
			row.After = &current
		}

		switch {
		case !hadPrevious:
			row.Status = Added
			report.Counts.Added++
		case !hasCurrent:
			row.Status = Removed
			report.Counts.Removed++
		case previous.Size != current.Size || previous.SHA256 != current.SHA256:
			row.Status = Modified
			report.Counts.Modified++
		default:
			row.Status = Unchanged
			report.Counts.Unchanged++
		}
		report.Rows = append(report.Rows, row)
	}
	return report
}

func utf16Less(left, right string) bool {
	for _, leftRune := range left {
		if right == "" {
			return false
		}
		rightRune, width := utf8.DecodeRuneInString(right)
		if leftRune != rightRune {
			leftUnit := firstUTF16Unit(leftRune)
			rightUnit := firstUTF16Unit(rightRune)
			if leftUnit != rightUnit {
				return leftUnit < rightUnit
			}
			// Supplementary runes with the same high surrogate have low
			// surrogates in code point order.
			return leftRune < rightRune
		}
		right = right[width:]
	}
	return right != ""
}

func firstUTF16Unit(value rune) rune {
	if value >= 0x10000 {
		return 0xD800 + ((value - 0x10000) >> 10)
	}
	return value
}
