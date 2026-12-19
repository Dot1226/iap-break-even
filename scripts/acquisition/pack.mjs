// Bundle only the monthly model and CSV parser, without runtime dependencies.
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
copyFileSync('docs/ACQUISITION.md', folder + '/README.md');
writeFileSync(
  folder + '/package.json',
  JSON.stringify(
    {
      name: 'iap-break-even',
      version,
      type: 'module',
      exports: './index.mjs',
      license: 'MIT',
      files: ['index.mjs', 'LICENSE', 'README.md'],
      repository: 'github:Dot1226/iap-break-even',
      description: 'Monthly subscription payback, a sustainable CPI ceiling and local CSV parsing.',
    },
    null,
    2,
  ) + '\n',
);
execFileSync('npm', ['pack', '--ignore-scripts', '--pack-destination', '..'], {
  cwd: folder,
  stdio: 'inherit',
});
