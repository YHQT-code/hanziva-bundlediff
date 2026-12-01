# HANZIVA BundleDiff

Two deliveries can show the same file names and byte sizes and still have different contents. BundleDiff compares local folders or SHA-256 manifests in your browser and shows which files were added, removed, or changed. It can also check a RunReceipt against the newer delivery.

在浏览器里对比本地文件夹或两份交付清单，找出新增、缺失、大小不变但内容被改过的文件。也可以核对命令回执记录的产物是否与新交付一致。

[Open the example in your browser](https://yhqt-code.github.io/hanziva-bundlediff/?example=1) · [Reproduce a same-size file edit](https://yhqt-code.github.io/hanziva-bundlediff/guides/same-size.html) · [Verify a download](https://yhqt-code.github.io/hanziva-bundlediff/verify/)

![Sample delivery showing file changes and recorded output checks](https://yhqt-code.github.io/hanziva-bundlediff/assets/preview.jpg)

## Try the sample

Serve the project directory with `python3 -m http.server 8000 --bind 127.0.0.1`, then open `http://127.0.0.1:8000/?example=1`. Look for an edited file with the same size and a different hash. Check the RunReceipt results against the newer manifest.

## Verify a downloaded file

Select the ZIP, wheel, or other file in your browser and paste the publisher’s SHA-256 hash or SHA256SUMS text. The browser calculates the hash from the file’s bytes. [Open the download verifier](https://yhqt-code.github.io/hanziva-bundlediff/verify/)

## Compare a delivery

1. For each side, choose a folder in the browser or select an existing FileLedger JSON manifest. You can mix the two input types. [FileLedger](https://github.com/YHQT-code/hanziva-fileledger)
2. Select **Compare deliveries** after both inputs are ready. Use **Download manifest** on either folder to save its hashes as FileLedger JSON. Save it outside the folder it describes so the manifest itself does not change the delivery.
3. Optionally select a RunReceipt JSON file. Set the output prefix when its paths start from a parent directory. For example, the prefix `delivery` maps `delivery/report.csv` to `report.csv` in the manifest. [RunReceipt](https://github.com/YHQT-code/hanziva-runreceipt)
4. Download a Markdown report or a standalone HTML report with the comparison totals and receipt results. The HTML file opens offline and can be printed. Select **Include paths and SHA-256 hashes** to add file and receipt evidence. The same setting applies to both formats. [Download a counts-only HTML sample](https://github.com/YHQT-code/hanziva-bundlediff/releases/download/v0.3.1/bundlediff-sample-report.html)

Folder hashes are calculated locally from the files the browser exposes. Paths are relative to the selected folder. Empty directories do not appear in file manifests. Each folder allows 1,000 files, 32 MiB per file and 256 MiB total. Folder selection needs HTTPS or localhost and a browser that provides directory picking and Web Crypto. If folder selection is unavailable or the folder exceeds these limits, build the manifests with FileLedger and import the JSON.

You can verify a downloaded folder manifest against a delivery with `fileledger check ./received-delivery ./bundlediff-after.json`. That check can also detect symlinks and special files. Use RunReceipt to recheck recorded outputs on disk. BundleDiff processes all selected files in the browser. The shareable example link loads only the built-in sample.

## Create or check a folder manifest

Select one folder to save its FileLedger SHA-256 manifest. Add a trusted reference manifest to check a received folder for missing, extra or changed files. The browser reads the files exposed by its picker and applies the folder limits above. Use the FileLedger CLI to detect symlinks and special files. [Open the folder manifest tool](https://yhqt-code.github.io/hanziva-bundlediff/folders/)

Build the single-file edition with `node folders/package.mjs ./fileledger-folders.html`. It includes the app and styles for offline use in browsers that expose Web Crypto and folder selection to local HTML. [Download offline HTML and checksum](https://github.com/YHQT-code/hanziva-bundlediff/releases/tag/folders-v0.1.0)

## Compare manifests from a terminal

Compare two FileLedger JSON files with Node.js 24. npm can run the package from the GitHub release asset.

```sh
npm exec --yes --ignore-scripts --package=https://github.com/YHQT-code/hanziva-bundlediff/releases/download/npm-v0.1.0/hanziva-bundlediff-0.1.0.tgz -- bundlediff before.json after.json
```

From a source checkout, use either command below.

```sh
node cli/compare.mjs before.json after.json
node cli/compare.mjs --format markdown before.json after.json
```

JSON includes path records and counts. Markdown includes counts only. Exit status is `0` for matches, `1` for changes and `2` for invalid input. Each input is limited to 8 MiB.

## Install with Homebrew

Install the native command and compare two FileLedger JSON manifests. [Homebrew tap](https://github.com/YHQT-code/homebrew-hanziva)

```sh
brew install yhqt-code/hanziva/bundlediff
bundlediff --version
bundlediff before.json after.json
```

## Use BundleDiff in Go

With Go 1.26 or later, install the native command from the public module.

```sh
go install github.com/yhqt-code/hanziva-bundlediff/go/cmd/bundlediff@v0.1.0
bundlediff before.json after.json
```

The command compares the recorded sizes and SHA-256 values from two FileLedger manifests. Output is JSON with four counts. Use `--include-paths` before the filenames to include file paths and individual evidence. Exit status is `0` for a match, `1` for changes, and `2` for input or usage errors.

Import `github.com/yhqt-code/hanziva-bundlediff/go` to parse FileLedger manifests from an `io.Reader` and compare them in a Go application. [Go package documentation](https://pkg.go.dev/github.com/yhqt-code/hanziva-bundlediff/go) · [Native binaries](https://github.com/YHQT-code/hanziva-bundlediff/releases/tag/go%2Fv0.1.0)

## Check manifests in GitHub Actions

Add the action after checking out the repository and preparing your two manifests.

```yaml
- uses: YHQT-code/hanziva-bundlediff@action-v0.1.1
  id: bundle-diff
  with:
    before: evidence/before.json
    after: evidence/after.json
    fail-on-change: 'true'
```

The action uses the Node 24 Actions runtime. It exposes `changed`, `added`, `removed`, `modified` and `unchanged` after a valid comparison. It always fails on invalid input. Leave `fail-on-change` unset to review counts without making differences fail the step.

## Compare manifests from an MCP client

Send the earlier and later FileLedger manifests as JSON text to `bundlediff_compare`. The default result gives counts of added, removed, modified and unchanged files. Set `includePaths` to `true` to include a limited set of paths, sizes and SHA-256 hashes. [Set up HANZIVA Checks MCP](https://github.com/YHQT-code/hanziva-checks-mcp)

## Develop

Run `node --test tests/*.test.mjs` using Node.js 24. The browser app uses standards-based HTML, CSS and JavaScript without a build step.

[Try a cross-browser reproduction](https://yhqt-code.github.io/hanziva-labs/contribute/#bundlediff) · [Report a reproducible problem](https://github.com/YHQT-code/hanziva-bundlediff/issues/new?template=repro.yml)

MIT licensed. See [LICENSE](LICENSE).
