# IAP Break-Even visual guidelines

[GitHub cover](assets/model.png) · [Dark cover](assets/model-night.png) · [Social preview](assets/model-share.png) · [Interface tokens](../src/identity.css) · [Icon](../src/mark.svg) · [Page styles](../scripts/site/identity.css) · [Media renderer](../scripts/site/media.cjs)

![Cumulative cash recovery at four deadlines](assets/study.png)

## Visual hierarchy

Begin with a decision. Show the time horizon, currency and a comparable number. Place editable assumptions next to the result on desktop and below it on a phone. Tables and charts keep their own units. Show a dash with a written explanation when no result is possible.

| Role | Color | Use |
| --- | --- | --- |
| Paper | `--color-paper` | Cool near-white workspace and page background |
| Ink | `--color-ink` | Headings, figures and navigation |
| Cobalt | `--color-accent` | Primary action, focus and cash recovery |
| Graphite | `--color-graphite` | Scenario plots and acquisition results |
| Hairline | `--color-rule` | Table rows and panel edges |
| Signal | `--color-glyph-1` through `--color-glyph-4` | The 8 by 16 character field |

The three columns of the mark refer to monthly profit, cumulative profit and cash recovery. The GitHub artwork uses 49 offset monthly cash curves, varying conversion from 5% to 9.8% on synthetic inputs. The surface illustrates the range of results. Use the [annotated payout chart](PAYBACK.md) for numerical comparisons.

## Interfaces

- Use Familjen Grotesk for headings and figures, IBM Plex Sans for reading and JetBrains Mono for machine values and the character field. Local system fonts cover Chinese. Keep font notices in offline builds.
- Set the landing page in a centered 1,440 px frame. Calculators use a 1,140 px content width with 16 px mobile gutters. Cut opposing corners on panels. Reserve the raised bottom edge for pressable controls.
- Pair selection color with an outline, label or pressed state. Keep keyboard focus visible. The field pauses outside the viewport and stays still for reduced motion.
- Publish synthetic examples. Inspect filenames, account information and visible assumptions before sharing.

## Video and social cards

The two bilingual tours use 1,440 × 810 H.264, 24 fps, four five-second chapters and no audio. Each chapter has a short decision, a number and a view from the working calculator. A blue marker tracks elapsed time. Social cards use a 1,440 × 756 canvas. Keep the source, simulation label and units visible.

[English overview](https://dot1226.github.io/iap-break-even/overview-en.mp4) · [中文总览](https://dot1226.github.io/iap-break-even/overview-zh.mp4) · [CPI demo](https://dot1226.github.io/iap-break-even/cpi/demo.mp4) · [获客试算](https://dot1226.github.io/iap-break-even/cpi/zh/demo.mp4)

## Reproduce

Use Node 24. For the optional media step, make Playwright available to Node, install Chrome and put FFmpeg with libx264 on PATH or set `FFMPEG`. Text rendering depends on the local system fonts.

```sh
npm ci
npm run pages
npm run verify:launch
npm run pack:monthly
node scripts/site/media.cjs dist/pages
node scripts/site/model-art.cjs
```

The media step also updates the screenshots and cards in `docs/assets`. For deployment, use the existing Pages checkout as the output directory for `node scripts/site/build.mjs` and the media command. Preserve its Excel template, license, verification files and `.nojekyll`. Review both languages before pushing.
