// Run after site/build.mjs with Playwright, Chrome and FFmpeg available.
const { chromium } = require('playwright');
const { readFileSync, writeFileSync } = require('node:fs');
const { resolve, join } = require('node:path');
const { pathToFileURL } = require('node:url');
const { spawn } = require('node:child_process');
const { once } = require('node:events');
const root = resolve(process.argv[2]);
const local = (s) => pathToFileURL(join(root, s, 'index.html')).href;
const b64 = (b) => 'data:image/png;base64,' + b.toString('base64');
const save = (path, url) => writeFileSync(path, Buffer.from(url.split(',')[1], 'base64'));
async function main() {
  const { cases } = await import('../study/data.mjs');
  const { experiments } = await import('../lab/data.mjs');
  const { project } = await import('../payback/model.mjs');
  const cutoffs = [6, 12, 18, 24].map(
    (m) => cases.filter((r) => r.milestones[2] && r.milestones[2] <= m).length,
  );
  const balances = [1.03, 1.04].map((cpi) =>
    project([500, cpi, 6, 9.99, 10, 15, 1, 200, 2000, 1]).rows[11].cash.toFixed(2),
  );
  const { renderCover } = await import('./cover.mjs');
  renderCover();
  const browser = await chromium.launch({ channel: 'chrome' });
  try {
    const p = await browser.newPage({ viewport: { width: 1440, height: 1020 }, deviceScaleFactor: 1.5 });
    await p.goto(local(''));
    await p.evaluate(() => localStorage.setItem('iap-language', 'en'));
    await p.reload();
    await p.emulateMedia({ reducedMotion: 'reduce' });
    await p.evaluate(() => document.fonts.ready);
    await p.waitForTimeout(420);
    await p.screenshot({ path: 'docs/assets/home.png' });
    await p.setViewportSize({ width: 1440, height: 810 });
    await p.locator('.current').screenshot({ path: join(root, 'cover.png') });
    await p.setViewportSize({ width: 1440, height: 1020 });
    await p.goto(local('') + '?lang=en');
    await p.waitForTimeout(1500);
    await p.screenshot({ path: 'docs/assets/dashboard.png' });
    const mark = 'data:image/svg+xml;base64,' + readFileSync('src/mark.svg').toString('base64');
    for (const zh of [false, true]) {
      const dir = zh ? 'cpi/zh' : 'cpi';
      const tour = [];
      for (const [path, selector, width] of [
        ['payback', '.plot', 1440],
        ['lab', 'section', 860],
        ['study', 'table', 800],
        ['tokens', '.chart', 1440],
      ]) {
        const suffix = path === 'tokens' ? '' : zh ? '/zh' : '';
        await p.setViewportSize({ width, height: 1020 });
        await p.goto(local(path + suffix) + '?lang=' + (zh ? 'zh' : 'en'));
        await p.waitForTimeout(275);
        tour.push(b64(await p.locator(selector).first().screenshot({ animations: 'disabled' })));
      }
      await p.goto(local(dir));
      await p.screenshot({ path: join('docs/assets', zh ? 'acquisition-zh.png' : 'acquisition.png') });
      const panels = [],
        targets = [];
      for (const [i, cap] of [
        [1, '$1.03'],
        [2, '$1.72'],
        [3, '$2.18'],
      ]) {
        await p.locator('#plot button').nth(i).click();
        await p.mouse.move(0, 0);
        if ((await p.locator('#big').innerText()) !== cap) throw Error('CPI example changed');
        targets.push(
          await p.evaluate(() => {
            const a = document.querySelector('.panel').getBoundingClientRect(),
              b = document.querySelector('[aria-pressed=true]').getBoundingClientRect();
            return [(b.left + b.width * 0.62 - a.left) / a.height, (b.top + b.height * 0.5 - a.top) / a.height];
          }),
        );
        panels.push(b64(await p.locator('.panel').screenshot({ animations: 'disabled' })));
      }
      await p.evaluate(
        async ({ zh, mark, tour, panels, targets, cutoffs, pricing, balances }) => {
          const load = async (src) => {
            const img = new Image();
            img.src = src;
            await img.decode();
            return img;
          };
          const slides = await Promise.all(tour.map(load));
          const logo = await load(mark),
            images = await Promise.all(panels.map(load));
          const c = document.createElement('canvas'),
            x = c.getContext('2d');
          const theme = getComputedStyle(document.documentElement),
            v = (k) => theme.getPropertyValue('--' + k).trim();
          const mint = v('primary'),
            gold = v('press'),
            fog = v('sub'),
            ink = v('paper'),
            white = v('ink');
          await Promise.all(
            ['600 48px "Familjen Grotesk"', '500 16px "IBM Plex Sans"', '500 15px "JetBrains Mono"'].map((f) =>
              document.fonts.load(f),
            ),
          );
          const t = (en, cn) => (zh ? cn : en);
          function text(s, l, y, size, col = white, w = 600, max = 1300, mono = false) {
            x.font = w + ' ' + size + 'px ' + v(mono ? 'mono' : 'display');
            x.fillStyle = col;
            x.letterSpacing = (mono ? 1 : size > 45 ? -1.6 : 0) + 'px';
            if (x.measureText(s).width > max * 1.1) throw Error('Text too wide: ' + s);
            x.fillText(s, l, y, max);
          }
          function rect(l, y, w, h, r, col) {
            x.fillStyle = col;
            x.beginPath();
            x.roundRect(l, y, w, h, r);
            x.fill();
          }
          function dot(l, y, r, col) {
            x.fillStyle = col;
            x.beginPath();
            x.arc(l, y, r, 0, Math.PI * 2);
            x.fill();
          }
          function frame(h, title) {
            c.width = 1440;
            c.height = h;
            rect(0, 0, 1440, h, 0, ink);
            x.save();
            x.font = '13px "JetBrains Mono"';
            for (let col = 0; col < 180; col++) {
              const l = col * 8,
                y = 137 + Math.sin(col / 17) * 14 + Math.cos(col / 8) * 5;
              const amp = (0.5 + 0.5 * Math.cos(col / 8)) * (0.65 + 0.35 * Math.cos(col / 30));
              for (let k = -2; k <= 2; k++) {
                const n = Math.floor(amp * 8) - Math.abs(k) * 2;
                if (n < 0) continue;
                x.fillStyle = v('color-glyph-' + (1 + Math.floor(n / 3)));
                x.fillText('.:-=+*#%@'[n], l, Math.round(y / 16) * 16 + 16 * k);
              }
            }
            x.restore();
            x.drawImage(logo, 74, 43, 40, 50);
            text('IAP Break-Even', 124, 79, 34);
            text(title, 800, 76, 22, gold, 500, 570);
            rect(76, h - 108, 1288, 1, 0, v('rim'));
            text('github.com/Dot1226/iap-break-even', 76, h - 53, 23, fog, 500);
            text(t('Synthetic example', '模拟示例'), 1110, h - 53, 23, fog, 500, 250);
          }
          const data = {
            cpi: [
              t('Acquisition costs', '获客成本  /  每次安装成本上限'),
              t('How much can', '每次安装，'),
              t('you bid?', '最多能花多少钱？'),
              t('500 installs a month  ·  $9.99 plan', '月安装 500 次  ·  月订阅 $9.99'),
              t('CPI ceiling by payback deadline', '按回本期限反推获客成本上限'),
              ['M12', 'M18', 'M24'],
              [1.03, 1.72, 2.18],
              '$',
            ],
            study: [
              'Research   /   1,000 cases',
              'How long until',
              'cash recovery?',
              '1,000 synthetic subscription scenarios',
              'Cases sustaining recovery through M24',
              ['M06', 'M12', 'M18', 'M24'],
              cutoffs,
              '',
            ],
            pricing: [
              'Pricing lab   /   100 cases',
              'A higher price.',
              'More cash?',
              '$12.99 plan  ·  Three conversion rates',
              'Cash balance at month 24',
              ['5.0%', '4.5%', '4.0%'],
              pricing,
              '$',
            ],
            payback: [
              'Monthly plan   /   Payback',
              'Profit in month 8.',
              'Cash in month 22.',
              '500 installs a month  ·  $2.00 CPI',
              'First sustained break-even month',
              ['Monthly', 'Accrued', 'Cash'],
              [8, 19, 22],
              'M',
            ],
            tokens: [
              'AI costs   /   36 cases',
              'What does more',
              'AI usage cost?',
              'Monthly tokens per paying user',
              'Day 180 acquisition recovery  ·  $2.45 CPI',
              ['1.6M', '2.4M', '3.2M'],
              [102.05, 83.74, 65.42],
              '%',
            ],
            funnel: [
              'APP 商业化  /  付费转化',
              '一万次安装，',
              '多少人会付费？',
              '2,240 人试用，64 人直接购买',
              '试用转付费率与预计付费人数',
              ['34%', '44%', '50%'],
              [826, 1050, 1184],
              '',
            ],
          };
          window.card = (key) => {
            const [tag, a, b, desc, legend, labels, values, unit] = data[key];
            frame(756, tag);
            text(a, 76, 309, 71, white, 650, 645);
            text(b, 76, 399, 71, mint, 650, 645);
            text(desc, 78, 492, 29, fog, 450, 630);
            const min = Math.min(0, ...values),
              max = Math.max(...values);
            text(legend, 800, 207, 24, fog, 500, 560);
            const span = 320 / (max - min),
              zero = 922 - min * span;
            rect(zero, 240, 2, 314, 0, '#628896');
            labels.forEach((label, i) => {
              const y = 270 + i * (260 / (labels.length - 1)),
                n = values[i],
                end = zero + n * span;
              text(label, 800, y + 8, 22, fog, 550, 116);
              rect(Math.min(end, zero), y - 8, Math.abs(n * span), 16, 5, n < 0 ? v('warning') : mint);
              dot(end, y, 13, v('selected'));
              dot(end, y, 8, gold);
              const amount = Math.abs(n).toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0 });
              text(
                (n < 0 ? '−' : '') + (unit === '%' ? amount + '%' : unit + amount),
                1261,
                y + 8,
                23,
                white,
                600,
                110,
              );
            });
            return c.toDataURL();
          };
          const lines = [
            [
              t('Set a cash', '先定回本期限'),
              t('deadline.', '再算获客上限'),
              t('500 installs a month at 6% conversion.', '每月安装 500 次，付费转化率 6%。'),
              t('A $9.99 plan supports $1.03 per install.', '月价 $9.99，12 个月回本的上限是 $1.03。'),
            ],
            [
              t('One cent more.', '每次多花 1 美分'),
              t('$60 less cash.', '一年少了 60 美元'),
              t('Month 12 balance at 6,000 installs', '同样是 6,000 次安装，第 12 个月末现金'),
            ],
            [
              t('Give it six', '多给 6 个月'),
              t('more months.', '上限升至 $1.72'),
              t('At 18 months the ceiling rises to $1.72.', '保持安装量和转化率不变。'),
              t('That allows $860 a month in ad spend.', '每月投放上限变为 $860。'),
            ],
            [
              t('24 months.', '回本期限 24 个月'),
              t('$2.18 per install.', '每次可花 $2.18'),
              t('Change the assumptions to find your limit.', '换成你的订阅价格和成本，试算预算上限。'),
              t('Try the calculator on GitHub.', '在 GitHub 打开获客成本计算器。'),
            ],
          ];
          const captions = [
            [
              t('Profit in month 8.', '第 8 个月盈利'),
              t('Cash in month 22.', '第 22 个月回本'),
              t('Monthly profit covers current costs.', '单月利润覆盖了当月支出。'),
              t('Cash takes 14 more months to recover.', '收回全部投入，还要等 14 个月。'),
            ],
            [
              t('Raise the price.', '月价提高 $3'),
              t('Recover sooner?', '回本会更快吗？'),
              t('From $9.99 to $12.99 at 5% conversion,', '月价从 $9.99 调到 $12.99，转化率降至 5%。'),
              t('cash recovers four months earlier.', '按这组假设，现金提前 4 个月回正。'),
            ],
            [
              t('1,000 scenarios.', '1,000 组模拟'),
              t('234 by month 12.', '一年回本 234 组'),
              t('Vary price, conversion and churn.', '改变月价、付费转化率和月流失率。'),
              t('661 recover cash within two years.', '两年内现金回本的情景增加到 661 组。'),
            ],
            [
              t('50% more tokens.', '人均用量增加 50%'),
              t('Still viable?', '还能收回获客费吗？'),
              t('At $2.45 CPI, day 180 recovery falls', '每次安装 $2.45，180 天获客回收率'),
              t('from 102.05% to 83.74%.', '从 102.05% 降至 83.74%。'),
            ],
          ];
          window.draw = (idx, overview) => {
            const step = Math.floor(idx / 120),
              u = (idx % 120) / 120,
              fade = 1 - (1 - Math.min(1, u * 6)) ** 3;
            if (overview) {
              const tags = [
                t('Cash recovery', '现金回本'),
                t('Pricing', '订阅定价'),
                t('Sensitivity', '敏感性分析'),
                t('AI costs', 'AI 成本'),
              ];
              frame(810, tags[step] + '    /    0' + (step + 1) + '   —   04');
              const img = slides[step],
                scale = Math.min(660 / img.width, 501 / img.height);
              const w = scale * img.width,
                h = scale * img.height,
                l = 1034 - w / 2,
                top = 403 - h / 2;
              x.save();
              x.globalAlpha = 0.45 + fade * 0.55;
              x.translate(0, 16 * (1 - fade));
              const pad = step === 2 ? 18 : 1;
              rect(l - pad, top - pad, w + pad * 2, h + pad * 2, 16, step === 3 ? v('rim') : '#fff');
              x.save();
              x.beginPath();
              x.roundRect(l, top, w, h, 15);
              x.clip();
              x.drawImage(img, l, top, w, h);
              x.restore();
              const [a, b, desc, sub] = captions[step];
              text(a, 76, 295, 61, white, 650, 588);
              text(b, 76, 374, 61, mint, 650, 588);
              text(desc, 77, 458, 25, fog, 450, 593);
              text(sub, 77, 499, 25, fog, 450, 593);
            } else {
              frame(810, t('Cost per install    /    0', '获客成本上限    /    0') + (step + 1) + '   —   04');
              const img = images[[0, 0, 1, 2][step]],
                height = 528,
                width = (height * img.width) / img.height,
                left = 1081 - width / 2;
              x.save();
              x.globalAlpha = 0.35 + fade * 0.65;
              x.translate(0, 16 * (1 - fade));
              rect(left - 1, 143, width + 2, height + 2, 15, v('rim'));
              x.save();
              x.beginPath();
              x.roundRect(left, 144, width, height, 14);
              x.clip();
              x.drawImage(img, left, 144, width, height);
              x.restore();
              if (step !== 1) {
                const [tx, ty] = targets[[0, 0, 1, 2][step]];
                const phase = Math.min(1, u * 2.5);
                x.save();
                x.globalAlpha = 1 - phase;
                dot(left + tx * height, 144 + ty * height, 10 + phase * 32, v('key-halo'));
                dot(left + tx * height, 144 + ty * height, 8, gold);
                x.restore();
              }
              const [a, b, desc, sub] = lines[step];
              text(a, 76, 283, 70, white, 650, 670);
              text(b, 76, 369, 70, mint, 650, 685);
              text(desc, 78, 461, 28, fog, 450, 680);
              if (step === 1) {
                for (let j = 0; j < 2; j++) {
                  const l = 78 + j * 305;
                  text('$1.0' + (j + 3) + ' CPI', l, 527, 20, fog, 600, 280, true);
                  text(
                    (j ? '−' : '+') + '$' + Math.abs(balances[j]).toFixed(2),
                    l,
                    593,
                    48,
                    j ? v('warning') : mint,
                  );
                }
              } else text(sub, 78, 509, 28, fog, 450, 675);
            }
            x.restore();
            const end = 76 + (1288 * (idx + 1)) / 480;
            rect(76, 701, end - 76, 3, 1, mint);
            dot(end, 702, 10, v('key-halo'));
            dot(end, 702, 5, gold);
            return c.toDataURL('image/jpeg', 0.963).split(',')[1];
          };
        },
        {
          zh,
          mark,
          tour,
          panels,
          targets,
          cutoffs,
          balances,
          pricing: experiments.slice(1, 4).map((e) => Math.round(e.cash)),
        },
      );
      const files = { cpi: [join(root, dir, 'card.png')] };
      if (!zh)
        Object.assign(files, {
          study: [join(root, 'study/study.png'), 'docs/assets/study.png'],
          pricing: [join(root, 'lab/pricing.png'), 'docs/assets/pricing.png'],
          payback: [join(root, 'payback/card.png')],
          tokens: [join(root, 'tokens/chart.png'), join(root, 'tokens/preview.png')],
          funnel: [join(root, 'app-monetization/funnel.png')],
        });
      for (const [name, paths] of Object.entries(files)) {
        const card = await p.evaluate((k) => window.card(k), name);
        for (const path of paths) save(path, card);
      }
      for (const overview of [false, true]) {
        const name = overview ? (zh ? 'overview-zh' : 'overview-en') : dir + '/demo';
        const render = (i) => p.evaluate(([i, overview]) => window.draw(i, overview), [i, overview]);
        if (process.env.PREVIEW) {
          for (const i of [35, 155, 275, 395])
            writeFileSync(
              join(process.env.PREVIEW, (overview ? 'tour' : '') + (zh ? 'zh' : 'en') + i + '.jpg'),
              Buffer.from(await render(i), 'base64'),
            );
          continue;
        }
        const ff = spawn(
          process.env.FFMPEG || 'ffmpeg',
          [
            '-hide_banner',
            '-loglevel',
            'error',
            '-y',
            '-f',
            'image2pipe',
            '-c:v',
            'mjpeg',
            '-framerate',
            '24',
            '-i',
            '-',
            '-c:v',
            'libx264',
            '-preset',
            'fast',
            '-crf',
            '16',
            '-pix_fmt',
            'yuv420p',
            '-movflags',
            '+faststart',
            join(root, name + '.mp4'),
          ],
          { stdio: ['pipe', 'ignore', 'inherit'] },
        );
        const done = once(ff, 'exit');
        for (let i = 0; i < 480; i++) {
          if (!ff.stdin.write(Buffer.from(await render(i), 'base64'))) await once(ff.stdin, 'drain');
        }
        ff.stdin.end();
        if ((await done)[0] !== 0) throw Error('Encoding failed');
        console.log('Rendered ' + name);
      }
    }
  } finally {
    await browser.close();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
