import { appendFileSync } from 'node:fs';
import { payback } from './index.mjs';

try {
  const deadline = Number(process.env.DEADLINE);
  const result = payback(JSON.parse(process.env.SCENARIO), deadline);
  const { cashMonth, maxCpiCents, passes } = result;
  if (process.env.GITHUB_OUTPUT)
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      'cash-month=' + (cashMonth ?? 'none') + '\nmax-cpi-cents=' + (maxCpiCents ?? 'none') + '\n',
    );
  console.log('Sustained cash recovery by M' + deadline + ' ' + (passes ? 'passed' : 'missed'));
  if (!passes) process.exitCode = 1;
} catch {
  console.error('Invalid monthly subscription scenario or deadline. See docs/ACQUISITION.md.');
  process.exitCode = 2;
}
