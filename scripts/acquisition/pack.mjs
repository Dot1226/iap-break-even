// Bundle the ESM API and self-contained CLI without runtime dependencies.
import { build } from 'esbuild';
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';

const { version } = JSON.parse(readFileSync('package.json', 'utf8'));
const folder = 'dist/monthly';
mkdirSync(folder, { recursive: true });
await build({
  entryPoints: ['scripts/acquisition/index.mjs'],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  target: 'es2022',
  outfile: folder + '/index.mjs',
});
copyFileSync('LICENSE', folder + '/LICENSE');
copyFileSync('docs/PACKAGE.md', folder + '/README.md');
writeFileSync(
  folder + '/cli.mjs',
  '#!/usr/bin/env node\n' + readFileSync('skills/iap-break-even/scripts/iap.mjs', 'utf8'),
  { mode: 0o755 },
);
writeFileSync(
  folder + '/package.json',
  JSON.stringify(
    {
      name: 'iap-break-even',
      version,
      type: 'module',
      exports: './index.mjs',
      license: 'MIT',
      bin: { 'iap-break-even': './cli.mjs' },
      engines: { node: '>=22' },
      homepage: 'https://dot1226.github.io/iap-break-even/payback/',
      mcpName: 'io.github.Dot1226/iap-break-even',
      keywords: ['iap', 'app-monetization', 'subscription', 'cash-flow', 'mcp', 'revenuecat'],
      files: ['cli.mjs', 'index.mjs', 'LICENSE', 'README.md'],
      repository: 'github:Dot1226/iap-break-even',
      description:
        'Local IAP cash payback, acquisition limits and incremental investment analysis with a CLI and MCP server.',
    },
    null,
    2,
  ) + '\n',
);
execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', '..'], {
  cwd: folder,
  stdio: 'inherit',
});
