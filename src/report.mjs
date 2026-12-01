const manifestStatuses = ['added', 'removed', 'modified', 'unchanged'];
const receiptStatuses = ['matched', 'mismatched', 'missing', 'unrecorded'];

function countTable(labels, values) {
  return [
    `| ${labels.join(' | ')} |`,
    `| ${labels.map(() => '---:').join(' | ')} |`,
    `| ${values.join(' | ')} |`,
  ].join('\n');
}

function evidenceRows(headers, rows) {
  // Each untrusted path is a one-line JSON string inside a fenced text block.
  return ['```text', headers.join('\t'), ...rows.map((row) => row.join('\t')), '```'].join('\n');
}

function quotePath(path) {
  return JSON.stringify(path).replace(/[\p{Cf}\p{Zl}\p{Zp}]/gu, (character) =>
    character.split('').map((unit) => `\\u${unit.charCodeAt(0).toString(16).padStart(4, '0')}`).join(''));
}

export function renderReport(diff, receipt, includeEvidence = false) {
  const sections = [
    '# BundleDiff comparison',
    '## File changes',
    countTable(['Added', 'Removed', 'Modified', 'Unchanged'],
      manifestStatuses.map((status) => diff.counts[status])),
  ];

  if (receipt) {
    sections.push(
      '## Receipt check',
      `The recorded run state is **${receipt.state}**.`,
      countTable(['Matched', 'Mismatched', 'Missing', 'Unrecorded', 'Outside prefix'],
        [...receiptStatuses.map((status) => receipt.counts[status]), receipt.ignored]),
    );
  }

  if (includeEvidence) {
    sections.push('## Manifest evidence', evidenceRows(['Status', 'Path', 'Before SHA-256', 'After SHA-256'],
      diff.rows.map((row) => [row.status, quotePath(row.path), row.before?.sha256 ?? '—', row.after?.sha256 ?? '—'])));

    if (receipt) {
      sections.push('## Receipt evidence', evidenceRows(['Status', 'Output path', 'Receipt SHA-256', 'After SHA-256'],
        receipt.rows.map((row) => [row.status, quotePath(row.path), receipt.outputs.get(row.path)?.sha256 ?? '—',
          receipt.afterFiles.get(row.manifestPath)?.sha256 ?? '—'])));
    }
  }

  sections.push('BundleDiff compares the evidence recorded in the selected documents. [Open the sample comparison](https://yhqt-code.github.io/hanziva-bundlediff/?example=1)');
  return `${sections.join('\n\n')}\n`;
}

function escapeHtml(value) {
  return String(value).replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
}

function labeled(status) {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function htmlCounts(counts) {
  const items = Object.entries(counts).map(([status, count]) =>
    `<div><dt>${labeled(status)}</dt><dd>${count}</dd></div>`);
  return `<dl class="counts">${items.join('')}</dl>`;
}

function evidenceCell(file) {
  if (!file || Object.hasOwn(file, 'problem')) return '—';
  return `<code>${escapeHtml(file.sha256)}</code><small>${file.size} bytes</small>`;
}

function htmlEvidence(statuses, rows, priorLabel, getPrior, getCurrent) {
  const groups = new Map(statuses.map((status) => [status, []]));
  for (const row of rows) groups.get(row.status).push(row);

  const panels = [];
  for (const [status, entries] of groups) {
    if (entries.length === 0) continue;
    const body = entries.map((row) => `<tr>
      <th scope="row"><code>${escapeHtml(quotePath(row.path))}</code></th>
      <td>${evidenceCell(getPrior(row))}</td>
      <td>${evidenceCell(getCurrent(row))}</td>
    </tr>`).join('\n');
    panels.push(`<details>
      <summary>${labeled(status)} (${entries.length})</summary>
      <table>
        <thead><tr><th scope="col">Path</th><th scope="col">${priorLabel}</th><th scope="col">After manifest</th></tr></thead>
        <tbody>${body}</tbody>
      </table>
    </details>`);
  }
  return panels.join('\n') || '<p>No path evidence in this section.</p>';
}

export function renderHtmlReport(diff, receipt, includeEvidence = false) {
  let manifestDetails = '';
  let receiptDetails = '';
  if (includeEvidence) {
    manifestDetails = htmlEvidence(manifestStatuses, diff.rows, 'Before manifest', (row) => row.before, (row) => row.after);
    if (receipt) {
      receiptDetails = htmlEvidence(receiptStatuses, receipt.rows, 'Run receipt',
        (row) => receipt.outputs.get(row.path), (row) => receipt.afterFiles.get(row.manifestPath));
    }
  }

  const receiptSection = receipt ? `<section aria-labelledby="receipt-title">
    <h2 id="receipt-title">Receipt check</h2>
    <p>Recorded run state <strong>${escapeHtml(labeled(receipt.state))}</strong></p>
    ${htmlCounts({ ...receipt.counts, 'outside prefix': receipt.ignored })}
    ${receiptDetails}
  </section>` : '';

  return `<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="referrer" content="no-referrer">
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
  <title>BundleDiff comparison</title>
  <style>
    :root { color-scheme: light; background: #f5f6f0; color: #17342e; font: 100%/1.5 system-ui, sans-serif; }
    body { margin: clamp(1.2rem, 5vw, 4.5rem) auto; max-width: 64rem; padding-inline: 1rem; }
    h1, h2 { line-height: 1.15; }
    h1 { font-size: clamp(1.9rem, 5vw, 3.5rem); margin: 0; }
    h2 { font-size: 1.15rem; margin: 0 0 .8rem; }
    p { margin: .65rem 0 0; }
    section { background: #fffefb; border: 1px solid #cbd2c8; border-radius: .65rem; margin-top: 1.25rem; padding: clamp(.75rem, 3vw, 1.5rem); }
    .counts { display: grid; grid-template-columns: repeat(auto-fit, minmax(7rem, 1fr)); gap: .5rem; margin: .8rem 0 0; }
    .counts div { border-left: 3px solid #76917d; background: #ecf0e9; padding: .45rem .6rem; }
    dt { font-size: .86rem; }
    dd { font: 700 1.45rem/1.2 ui-monospace, monospace; margin: .22rem 0 0; }
    details { margin-top: .9rem; border-top: 1px solid #cbd2c8; }
    summary { cursor: pointer; padding: .5rem 0; font-weight: 650; }
    table { width: 100%; table-layout: fixed; border-collapse: collapse; }
    th, td { border-bottom: 1px solid #cbd2c8; text-align: left; vertical-align: top; padding: .45rem .35rem; overflow-wrap: anywhere; }
    th[scope="row"] { font-weight: 500; }
    code { font-family: ui-monospace, monospace; font-size: .86rem; }
    small { display: block; }
    footer { border-top: 1px solid #cbd2c8; margin-top: 1.5rem; padding-top: .8rem; }
    a { color: #174c3b; }
    @media print {
      :root, section, .counts div { background: #fff; color: #000; }
      body { margin: 0; padding: 0; }
      section { padding: .75rem; }
      h2, summary { break-after: avoid; }
      tr, .counts div { break-inside: avoid; }
    }
  </style>
</head>
<body>
  <header>
    <h1>BundleDiff comparison</h1>
    <p>${includeEvidence ? 'Includes file paths, sizes and SHA-256 hashes. Expand a change type to inspect its rows.' : 'Summary only. File paths, sizes and SHA-256 hashes are omitted.'}</p>
  </header>
  <main>
    <section aria-labelledby="file-changes-title">
      <h2 id="file-changes-title">File changes</h2>
      ${htmlCounts(diff.counts)}
      ${manifestDetails}
    </section>
    ${receiptSection}
  </main>
  <footer>
    <p>BundleDiff compares the evidence recorded in the selected documents.</p>
    <p><a href="https://yhqt-code.github.io/hanziva-bundlediff/?example=1" rel="noreferrer">Open the public sample in BundleDiff</a></p>
  </footer>
</body>
</html>\n`;
}
