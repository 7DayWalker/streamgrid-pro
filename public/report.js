export function renderReport(container, report) {
  const { summary, mockAnalytics, tiles } = report;
  const stats = document.createElement('div');
  stats.className = 'report-grid';
  for (const [label, value] of [
    ['Started', `${summary.started} / ${report.tileCount}`],
    ['Qualified tiles', summary.qualifiedViews],
    ['P95 startup', ms(summary.p95StartupMs)],
    ['Avg completion', `${Math.round(summary.avgCompletionRatio * 100)}%`],
    ['Played (all tiles)', seconds(summary.totalPlayedSeconds)],
  ]) {
    const stat = document.createElement('div');
    stat.className = 'report-stat';
    stat.append(text('span', label), text('strong', value));
    stats.append(stat);
  }

  const note = text('p', `Clip totals across ${mockAnalytics.runs} retained run(s): ${mockAnalytics.rawStarts} starts → ${mockAnalytics.uniqueCountedViews} mock view(s); ${mockAnalytics.suppressedDuplicateViews} duplicate(s) suppressed.`);
  note.className = 'report-note';
  const details = document.createElement('details');
  details.append(text('summary', 'Per-window measurements'));
  const table = document.createElement('table');
  table.className = 'data-table';
  const header = table.createTHead().insertRow();
  for (const label of ['Window', 'Final state', 'Startup', 'Played', 'Stalls', 'Errors']) {
    const th = text('th', label);
    th.scope = 'col';
    header.append(th);
  }
  const body = table.createTBody();
  for (const tile of tiles) {
    const row = body.insertRow();
    for (const value of [tile.index, tile.state, ms(tile.startupMs), seconds(tile.playedSeconds), tile.bufferingEvents, tile.errors]) {
      row.insertCell().textContent = value;
    }
  }
  details.append(table);
  container.replaceChildren(stats, note, details);
}

export function downloadReport(report) {
  const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `streamgrid-${report.id}.json`;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function text(tag, value) {
  const node = document.createElement(tag);
  node.textContent = value;
  return node;
}

const ms = (value) => value == null ? '—' : `${Math.round(value)} ms`;
const seconds = (value) => `${Number(value).toFixed(1)}s`;
