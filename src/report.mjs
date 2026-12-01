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
