# IAP Break-Even visual guidelines

[GitHub cover](assets/cover.svg) · [Interface tokens](../src/identity.css) · [Icon](../src/mark.svg) · [Page styles](../scripts/site/identity.css) · [Media renderer](../scripts/site/media.cjs)

![Cumulative cash recovery at four deadlines](assets/study.png)

## Visual hierarchy

Begin with a decision. Show the time horizon, currency and a comparable number. Place editable assumptions next to the result on desktop and below it on a phone. Tables and charts keep their own units. Show a dash with a written explanation when no result is possible.

| Role | Color | Use |
| --- | --- | --- |
| Night / deep | `#0C1928` → `#122F3D` | Cover, navigation in the full model, presentation backgrounds |
| Mint | `#74E1CE` | Highlighted values and lines on dark surfaces |
| Gold | `#F3D8A0` | Recovery point, selected deadline or chapter mark |
| Fog | `#BAD1DB` | Supporting text on dark surfaces |
| Paper / surface | `#F3F6F8` / `#FFFFFF` | Workspace and editable controls |
| Ink / secondary | `#10283A` / `#476073` | Headings, labels, units and notes on light surfaces |
| Primary | `#00685F` | Links and actions on light surfaces |

The icon pairs a recovery curve with a single gold point. Keep its square aspect ratio. The three cover curves illustrate the idea. For results, plot the calculated values and identify synthetic inputs explicitly.

## Interfaces

- Use system sans-serif fonts, tabular figures and a monospace face for small chapter labels. Align currency by the right edge of table cells.
- Use a maximum 1,140 px content width on public calculators, 16 px mobile gutters and 12–16 px corner radii. Keep data density higher in the full dashboard.
- Preserve focus outlines and keyboard access. Use a label, check mark or outline alongside color for selected states. Test narrow screens and reduced motion. Keep both language options accessible.
- When sharing, use examples with fictional values. Inspect filenames, headers, metadata and visible account information before publication.

## Video and social cards

The two tours use 1,440 × 810 H.264, 24 fps, four five-second chapters and no audio. Each chapter has a short decision, a number and a view from the working calculator. A gold marker tracks elapsed time. Social cards use a 1,440 × 756 canvas. Keep the source, simulation label and units visible.

[English overview](https://dot1226.github.io/iap-break-even/overview-en.mp4) · [中文总览](https://dot1226.github.io/iap-break-even/overview-zh.mp4) · [CPI demo](https://dot1226.github.io/iap-break-even/cpi/demo.mp4) · [获客试算](https://dot1226.github.io/iap-break-even/cpi/zh/demo.mp4)

## Reproduce

Use Node 24. For the optional media step, make Playwright available to Node, install Chrome and put FFmpeg with libx264 on PATH or set `FFMPEG`. Text rendering depends on the local system fonts.

```sh
npm ci
npm run pages
npm run verify:launch
npm run pack:monthly
node scripts/site/media.cjs dist/pages
```

The media step also updates the screenshots and cards in `docs/assets`. For deployment, use the existing Pages checkout as the output directory for `node scripts/site/build.mjs` and the media command. Preserve its Excel template, license, verification files and `.nojekyll`. Review both languages before pushing.
