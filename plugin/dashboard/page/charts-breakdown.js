// Claude Code cache rebuilds, broken down by thread and by cause.
import { labels } from './labels.js';
import { computeRebuildsSum, timesLabel } from './charts-calc.js';
import { drawHorizontalBars } from './charts-core.js';

const THREAD_COLORS = {
  principal: 'var(--cc-accent)', sousAgent: 'color-mix(in oklab, var(--cc-accent) 50%, var(--color-panel))',
};

export function drawRebuilds(el, ctx) {
  const sum = computeRebuildsSum(ctx);
  if (!sum) { el.replaceChildren(); return; }
  el.classList.remove('dash-skeleton');
  const hasData = labels.THREADS.some(t => sum.get(t).get('total').count > 0);
  if (!hasData) { el.replaceChildren(); return; }
  const rows = labels.THREADS.flatMap(thread => labels.CAUSES.map(c => {
    const entry = sum.get(thread).get(c);
    const count = entry.count;
    const timesWord = timesLabel(count);
    return {
      thread,
      cause: `${labels.thread(thread)} · ${labels.cause(c)} (${ctx.int(count)} ${timesWord})`,
      v: entry[ctx.field()], count,
    };
  })).filter(r => r.count > 0); // a cause with zero cases teaches nothing
  drawHorizontalBars(el, rows, 'cause', 'v', ctx.fmt, d => THREAD_COLORS[d.thread]);
}
