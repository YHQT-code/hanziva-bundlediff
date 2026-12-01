// Package bundlediff parses and compares FileLedger manifests.
package bundlediff

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"math"
	"slices"
	"strconv"
	"strings"
	"unicode"
	"unicode/utf8"

	"golang.org/x/text/cases"
	"golang.org/x/text/unicode/norm"
)

// Format identifies the FileLedger manifest format understood by Parse.
const Format = "hanziva-fileledger/v1"

// MaxManifestBytes is the maximum size, in bytes, of one manifest document.
const MaxManifestBytes = 8 << 20

const maxSafeInteger = 1<<53 - 1

// Evidence records a relative file path, its byte size, and its SHA-256 digest.
type Evidence struct {
	Path   string `json:"path"`
	Size   int64  `json:"size"`
	SHA256 string `json:"sha256"`
}

// Manifest is a validated FileLedger file inventory. Its zero value is empty.
type Manifest struct {
	files map[string]Evidence
}

// Parse reads a UTF-8 FileLedger v1 manifest. It validates the document and
// portable paths without opening any files named in the manifest.
func Parse(r io.Reader) (Manifest, error) {
	data, err := io.ReadAll(io.LimitReader(r, MaxManifestBytes+1))
	if err != nil {
		return Manifest{}, fmt.Errorf("read manifest: %w", err)
	}
	if len(data) > MaxManifestBytes {
		return Manifest{}, fmt.Errorf("manifest exceeds %d bytes", MaxManifestBytes)
	}
	data = bytes.TrimPrefix(data, []byte("\ufeff"))
	// encoding/json replaces invalid UTF-8 and lone surrogate escapes with
	// U+FFFD. Reject both so a malformed path cannot acquire a different name.
	if !utf8.Valid(data) || !validSurrogates(data) {
		return Manifest{}, errors.New("manifest contains invalid Unicode")
	}

	decoder := json.NewDecoder(bytes.NewReader(data))
	decoder.UseNumber()
	var manifest Manifest
	err = readObject(decoder, []string{"format", "files"}, func(key string) error {
		if key == "format" {
			format, err := readString(decoder, key)
			if err != nil {
				return err
			}
			if format != Format {
				return fmt.Errorf("expected manifest format %q", Format)
			}
			return nil
		}
		files, err := readFiles(decoder)
		manifest.files = files
		return err
	})
	if err != nil {
		return Manifest{}, fmt.Errorf("parse manifest: %w", err)
	}
	if _, err := decoder.Token(); !errors.Is(err, io.EOF) {
		return Manifest{}, errors.New("unexpected data after the manifest")
	}
	return manifest, nil
}

func readObject(decoder *json.Decoder, fields []string, readField func(string) error) error {
	if err := readDelimiter(decoder, '{'); err != nil {
		return err
	}
	seen := make(map[string]bool, len(fields))
	for decoder.More() {
		key, err := readString(decoder, "object key")
		if err != nil {
			return err
		}
		if !slices.Contains(fields, key) {
			return fmt.Errorf("expected only fields %s", strings.Join(fields, ", "))
		}
		if seen[key] {
			return fmt.Errorf("repeated JSON key %q", key)
		}
		seen[key] = true
		if err := readField(key); err != nil {
			return err
		}
	}
	if err := readDelimiter(decoder, '}'); err != nil {
		return err
	}
	if len(seen) != len(fields) {
		return fmt.Errorf("missing required fields (expected %s)", strings.Join(fields, ", "))
	}
	return nil
}

func readDelimiter(decoder *json.Decoder, expected json.Delim) error {
	token, err := decoder.Token()
	if err != nil {
		return err
	}
	if token != expected {
		return fmt.Errorf("expected %q", string(expected))
	}
	return nil
}

func readString(decoder *json.Decoder, field string) (string, error) {
	token, err := decoder.Token()
	if err != nil {
		return "", err
	}
	value, ok := token.(string)
	if !ok {
		return "", fmt.Errorf("%s must be a string", field)
	}
	return value, nil
}

func readSize(decoder *json.Decoder) (int64, error) {
	token, err := decoder.Token()
	if err != nil {
		return 0, err
	}
	if number, ok := token.(json.Number); ok {
		// Match the JavaScript reader, which checks whether the decoded
		// binary64 number is a nonnegative safe integer.
		if value, err := number.Float64(); err == nil && value >= 0 &&
			value <= maxSafeInteger && value == math.Trunc(value) {
			return int64(value), nil
		}
	}
	return 0, errors.New("size must be a nonnegative safe integer")
}

func readFiles(decoder *json.Decoder) (map[string]Evidence, error) {
	if err := readDelimiter(decoder, '['); err != nil {
		return nil, err
	}

	files := make(map[string]Evidence)
	var paths []portablePath
	fold := cases.Fold()
	for decoder.More() {
		file, err := readEvidence(decoder)
		if err != nil {
			return nil, fmt.Errorf("file %d: %w", len(paths)+1, err)
		}
		files[file.Path] = file
		paths = append(paths, portablePath{
			path:   file.Path,
			folded: strings.ReplaceAll(fold.String(file.Path), "/", "\x00"),
		})
	}
	if err := readDelimiter(decoder, ']'); err != nil {
		return nil, err
	}
	if err := checkPathConflicts(paths); err != nil {
		return nil, err
	}
	return files, nil
}

func readEvidence(decoder *json.Decoder) (Evidence, error) {
	var file Evidence
	err := readObject(decoder, []string{"path", "size", "sha256"}, func(key string) error {
		var err error
		switch key {
		case "path":
			file.Path, err = readString(decoder, key)
		case "size":
			file.Size, err = readSize(decoder)
		case "sha256":
			file.SHA256, err = readString(decoder, key)
		}
		return err
	})
	if err != nil {
		return Evidence{}, err
	}
	if !norm.NFC.IsNormalString(file.Path) {
		return Evidence{}, errors.New("path must be normalized as Unicode NFC")
	}
	if !isPortableName(file.Path) {
		return Evidence{}, errors.New("path must be a portable relative path")
	}
	if len(file.SHA256) != 64 || strings.ContainsFunc(file.SHA256, func(character rune) bool {
		return !(character >= '0' && character <= '9' || character >= 'a' && character <= 'f')
	}) {
		return Evidence{}, errors.New("sha256 must be 64 lowercase hexadecimal characters")
	}
	return file, nil
}

func isPortableName(path string) bool {
	for {
		part, remainder, directory := strings.Cut(path, "/")
		if part == "" || strings.HasSuffix(part, ".") || strings.HasSuffix(part, " ") ||
			strings.ContainsAny(part, "<>:\"\\|?*") || strings.ContainsFunc(part, unicode.IsControl) {
			return false
		}
		stem, _, _ := strings.Cut(part, ".")
		stem = strings.TrimRightFunc(stem, func(character rune) bool {
			return character == '\ufeff' || unicode.IsSpace(character)
		})
		if isReservedStem(strings.ToUpper(stem)) {
			return false
		}
		if !directory {
			return true
		}
		path = remainder
	}
}

func isReservedStem(stem string) bool {
	switch stem {
	case "CON", "PRN", "AUX", "NUL", "CONIN$", "CONOUT$":
		return true
	}
	if !strings.HasPrefix(stem, "COM") && !strings.HasPrefix(stem, "LPT") {
		return false
	}
	switch stem[3:] {
	case "1", "2", "3", "4", "5", "6", "7", "8", "9", "¹", "²", "³":
		return true
	}
	return false
}

type portablePath struct {
	path   string
	folded string
}

func checkPathConflicts(paths []portablePath) error {
	// NUL sorts before every character allowed in a name. It keeps all
	// descendants together, directly after a conflicting file if one exists,
	// without storing every directory prefix separately.
	slices.SortFunc(paths, func(a, b portablePath) int {
		return strings.Compare(a.folded, b.folded)
	})
	for i := 1; i < len(paths); i++ {
		previous, current := paths[i-1], paths[i]
		tail, prefix := strings.CutPrefix(current.folded, previous.folded)
		if prefix && (tail == "" || tail[0] == 0) || differentDirectorySpelling(previous, current) {
			return errors.New("manifest repeats or conflicts with a file or directory path")
		}
	}
	return nil
}

func differentDirectorySpelling(a, b portablePath) bool {
	for {
		nameA, restA, dirA := strings.Cut(a.folded, "\x00")
		nameB, restB, dirB := strings.Cut(b.folded, "\x00")
		if !dirA || !dirB || nameA != nameB {
			return false
		}
		exactA, pathA, _ := strings.Cut(a.path, "/")
		exactB, pathB, _ := strings.Cut(b.path, "/")
		if exactA != exactB {
			return true
		}
		a, b = portablePath{pathA, restA}, portablePath{pathB, restB}
	}
}

func validSurrogates(data []byte) bool {
	for i := 0; i+1 < len(data); i++ {
		if data[i] != '\\' {
			continue
		}
		i++ // Consume escapes together so an escaped backslash is not scanned.
		if data[i] != 'u' || i+4 >= len(data) {
			continue
		}
		unit, err := strconv.ParseUint(string(data[i+1:i+5]), 16, 16)
		i += 4
		if err != nil || unit < 0xd800 || unit > 0xdfff {
			continue
		}
		if unit >= 0xdc00 || i+6 >= len(data) || data[i+1] != '\\' || data[i+2] != 'u' {
			return false
		}
		next, err := strconv.ParseUint(string(data[i+3:i+7]), 16, 16)
		if err != nil || next < 0xdc00 || next > 0xdfff {
			return false
		}
		i += 6
	}
	return true
}
