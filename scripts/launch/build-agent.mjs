import {build} from 'esbuild';
import {cp,copyFile} from 'node:fs/promises';
const out='dist/iap-break-even';
await cp('skills/iap-break-even',out,{recursive:true});
await copyFile('LICENSE',out+'/LICENSE');
await build({entryPoints:['scripts/launch/cli.mjs'],bundle:true,platform:'node',target:'node22',format:'esm',outfile:out+'/scripts/iap.mjs'});
