# HANZIVA BundleDiff

Two deliveries can show the same file names and byte sizes and still have different contents. BundleDiff compares two SHA-256 manifests in your browser and shows which files were added, removed, or changed. It can also check whether the outputs in a RunReceipt agree with the newer manifest.

在浏览器里对比两份交付清单，找出新增、缺失、大小不变但内容被改过的文件。也可以核对命令回执记录的产物是否与新清单一致。

[Open the example in your browser](https://yhqt-code.github.io/hanziva-bundlediff/?example=1)

![Sample delivery showing file changes and recorded output checks](assets/preview.jpg)

## Try the sample

Serve the project directory with `python3 -m http.server 8000 --bind 127.0.0.1`, then open `http://127.0.0.1:8000/?example=1`. Look for an edited file with the same size and a different hash. Check the RunReceipt results against the newer manifest.

## Compare a delivery

1. Build the older and newer manifests with FileLedger. Keep named manifests outside the scanned directories. [FileLedger](https://github.com/YHQT-code/hanziva-fileledger)
2. Open BundleDiff, select both manifests, and compare them.
3. Optionally select a RunReceipt JSON file. Set the output prefix when its paths start from a parent directory. For example, the prefix `delivery` maps `delivery/report.csv` to `report.csv` in the manifest. [RunReceipt](https://github.com/YHQT-code/hanziva-runreceipt)
4. Download a Markdown report with the comparison totals and the receipt state and totals when present. Select **Include paths and SHA-256 hashes** to add evidence for each file and receipt output in scope.

Selected files are processed in the browser. The shareable example link contains only the built-in sample selector. The comparison uses the paths, sizes and digests recorded in the supplied documents. Use FileLedger to hash actual delivery files and RunReceipt to recheck the recorded output files on disk.

## Develop

Run `node --test tests/*.test.mjs` using Node.js 24. The browser app uses standards-based HTML, CSS and JavaScript without a build step.

MIT licensed. See [LICENSE](LICENSE).
