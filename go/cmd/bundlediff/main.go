package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"os/signal"
	"runtime/debug"
	"strings"
	"syscall"
	"unicode"

	"github.com/yhqt-code/hanziva-bundlediff/go"
)

var version string // Set with -ldflags "-X main.version=…".

const help = `Compare two FileLedger manifests.

Usage
  bundlediff [--include-paths] [--] BEFORE.json AFTER.json
  bundlediff --help
  bundlediff --version

The default JSON report contains only change counts. Use --include-paths for
file paths, byte sizes and SHA-256 hashes. Each manifest may be at most 8 MiB.
Exit codes are 0 for a match, 1 for differences, and 2 for input, usage or
output errors.
`

func main() {
	// Let writes report a closed pipe so the CLI can return its error exit code.
	signal.Ignore(syscall.SIGPIPE)
	os.Exit(run(os.Args[1:], os.Stdout, os.Stderr))
}

func run(args []string, stdout, stderr io.Writer) int {
	flags := flag.NewFlagSet("bundlediff", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	includePaths := flags.Bool("include-paths", false, "show path, size and hash evidence")
	showVersion := flags.Bool("version", false, "show the program version")
	if err := flags.Parse(args); err != nil {
		if errors.Is(err, flag.ErrHelp) {
			_, err = io.WriteString(stdout, help)
			return finishOutput(err, stderr)
		}
		return fail(stderr, err)
	}
	if *showVersion {
		_, err := fmt.Fprintln(stdout, buildVersion())
		return finishOutput(err, stderr)
	}
	if flags.NArg() != 2 {
		return fail(stderr, errors.New("provide a before manifest and an after manifest"))
	}

	before, err := readManifest(flags.Arg(0))
	if err != nil {
		return fail(stderr, fmt.Errorf("before manifest: %w", err))
	}
	after, err := readManifest(flags.Arg(1))
	if err != nil {
		return fail(stderr, fmt.Errorf("after manifest: %w", err))
	}

	report := bundlediff.Compare(before, after)
	var output any = struct {
		Counts bundlediff.Counts `json:"counts"`
	}{Counts: report.Counts}
	if *includePaths {
		output = report
	}
	if err := json.NewEncoder(stdout).Encode(output); err != nil {
		return finishOutput(err, stderr)
	}
	if report.Counts.Added+report.Counts.Removed+report.Counts.Modified > 0 {
		return 1
	}
	return 0
}

func readManifest(path string) (bundlediff.Manifest, error) {
	// Reject special files before opening, since opening a named pipe can block.
	info, err := os.Stat(path)
	if err != nil {
		return bundlediff.Manifest{}, err
	}
	if !info.Mode().IsRegular() {
		return bundlediff.Manifest{}, errors.New("expected a regular file")
	}

	file, err := os.Open(path)
	if err != nil {
		return bundlediff.Manifest{}, err
	}
	defer file.Close()
	info, err = file.Stat()
	if err != nil {
		return bundlediff.Manifest{}, err
	}
	if !info.Mode().IsRegular() {
		return bundlediff.Manifest{}, errors.New("expected a regular file")
	}
	return bundlediff.Parse(file)
}

func buildVersion() string {
	if version != "" {
		return version
	}
	if info, ok := debug.ReadBuildInfo(); ok && info.Main.Version != "(devel)" && info.Main.Version != "" {
		return strings.TrimPrefix(info.Main.Version, "v")
	}
	return "dev"
}

func finishOutput(err error, stderr io.Writer) int {
	if err != nil {
		return fail(stderr, fmt.Errorf("write output: %w", err))
	}
	return 0
}

func fail(stderr io.Writer, err error) int {
	var message strings.Builder
	for _, character := range err.Error() {
		if unicode.IsPrint(character) {
			message.WriteRune(character)
		} else {
			fmt.Fprintf(&message, "\\u{%04x}", character)
		}
	}
	fmt.Fprintf(stderr, "BundleDiff: %s\nUse --help for usage.\n", message.String())
	return 2
}
