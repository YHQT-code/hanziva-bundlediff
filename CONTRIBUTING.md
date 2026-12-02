# Contributing

Requirements: Node.js 24+ (and Go 1.26+ for `go/`).

## Run checks locally

```sh
node --test tests/*.test.mjs cli/*.test.mjs action/*.test.mjs
# Optional Go CLI tests:
(cd go && go test ./...)
```

## Guidelines

- Keep changes focused and add regression coverage for behavior, boundary, or integrity fixes.
- Use synthetic or anonymized fixtures in tests and issue reports—never commit private or customer data.
- Describe the exact local commands and environment you ran in your pull request.
- See the [HANZIVA Labs Portfolio & Governance](https://github.com/YHQT-code/hanziva-labs/blob/main/PORTFOLIO.md) for tiering and release conventions.
