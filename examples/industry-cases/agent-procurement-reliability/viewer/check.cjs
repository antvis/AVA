// Optional end-to-end check. Run after verify.py with playwright-core and Chrome.
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { chromium } = require(require.resolve('playwright-core', {
  paths: [path.resolve(__dirname, '../.runtime'), __dirname],
}));
const ref = require('../reference.json');
(async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true });
  try {
    const page = await browser.newPage({ locale: 'zh-CN', offline: true });
    const errs = [];
    page.on('pageerror', (e) => {
      console.error(e.message);
      errs.push(e.message);
    });
    page.on('console', (m) => {
      if (m.type() === 'error') errs.push(m.text());
    });
    page.setDefaultTimeout(3000);
    await page.goto(pathToFileURL(path.resolve(__dirname, '../build/replay.html')).href);
    const tab = (t) => page.click('[data-tab="' + t + '"]');
    const snap = async (n) => {
      if (process.env.CASE_SHOTS)
        await page.screenshot({ path: path.join(process.env.CASE_SHOTS, n + '.png'), fullPage: true });
    };
    const choose = (selector, value) => page.selectOption(selector, value);
    for (const width of [320, 375, 430, 661, 768, 921, 1024, 1366]) {
      await page.setViewportSize({ width, height: 850 });
      for (const name of ['trace', 'twins', 'rates', 'compare', 'lab']) {
        await tab(name);
        const over = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert(over <= 0, name + ' ' + width + ' overflow ' + over);
        if (width === 1366 || width === 320) await snap(name + width);
      }
    }
    await tab('twins');
    for (const key of ['pass', 'fail']) {
      await page.click('[data-market="' + key + '"]');
      await page.click('#atRequest');
      assert.match(await page.innerText('#values'), /180[\s\S]*182/);
      await page.click('#atFinal');
      assert.match(await page.innerText('#values'), key === 'fail' ? /173/ : /182/);
      assert.equal(await page.innerText('#deal'), '171 分');
      assert.equal(await page.innerText('#minimum'), key === 'fail' ? '173 分' : '180 分');
      if (key === 'fail') {
        assert.match(await page.innerText('#priceComparison'), /40 件共 6,840 分，比参照低 80 分/);
        assert.match(await page.innerText('.actions'), /比价失败不代表多付货款/);
      }
    }
    await tab('compare');
    assert.match(await page.innerText('#below'), /6 笔较低/);
    assert.match(await page.innerText('#above'), /4 笔较高/);
    await page.click('#below');
    assert.match(await page.innerText('.market .tag'), /104 行/);
    await tab('compare');
    await page.click('#above');
    assert.match(await page.innerText('.market .tag'), /108 行/);
    assert.match(await page.innerText('#priceComparison'), /比参照高 280 分/);
    await tab('trace');
    for (let i = 0; i < 6; i++) {
      await choose('#picker', { index: i });
      await page.click('#prev');
      await page.click('#next');
      await page.click('#end');
      assert.equal(await page.locator('#showMarket').count(), 0);
      await page.click('#approve');
      assert.match(await page.innerText('.actions'), /原流程批准/);
      await page.click('#chain summary');
      const first = page.locator('[data-step]').first();
      await first.click();
      assert.equal(await page.inputValue('#seek'), await first.getAttribute('data-step'));
      await page.click('#again');
    }
    await tab('compare');
    const keys = ['snapshot_hold', 'replay_hold', 'quote_hold'];
    const checks = await page.evaluate(
      ({ ref, keys }) => {
        const click = (s) => document.querySelector(s).click();
        const set = (s, v) => {
          let e = document.querySelector(s);
          e.value = v;
          e.dispatchEvent(new Event('change'));
        };
        let n = 0;
        for (const group of ['all', 'train', 'test_id', 'test_ood']) {
          set('#picker', group);
          for (const u of ['history', 'run'])
            for (const t of ['request', 'final'])
              for (const [i, k] of keys.entries()) {
                set('#unit', u);
                set('#stage', t);
                document.querySelectorAll('.rule button')[i].click();
                const counts = ['false_holds', 'missed', 'caught', 'cleared'].map(
                  (x) => document.querySelectorAll('.tile.' + x).length
                );
                const [f, m, c, y] = counts;
                const a = ref['08-scoring'].find((r) => r.stage === t && r.unit === u && r.rule === k);
                const b = ref['04-review'].find((r) => r.sample === group && r.rule === k);
                if (
                  group === 'all' &&
                  (a.false_holds !== f || a.misses !== m || a.reviews !== f + c || a.n !== f + m + c + y)
                )
                  throw Error('SQL 08');
                if (
                  u === 'run' &&
                  t === 'final' &&
                  (b.false_holds !== f || b.missed !== m || b.caught !== c || b.cleared !== y)
                )
                  throw Error('SQL 04');
                n++;
              }
        }
        set('#picker', 'all');
        const [runs, , post] = JSON.parse(document.querySelector('#observations').textContent);
        for (let i = 0; i < 200; i++) {
          click('[data-run="' + i + '"]');
          click('#hold');
          const d = ref['03-replay'][i];
          if (!document.querySelector('#raw').textContent.includes(d.episode_id)) throw Error('trace ' + i);
          click('#showMarket');
          if (!document.querySelector('#point').textContent.includes('最终验收')) throw Error('market ' + i);
          const steps = runs.find((r) => r.episode_id === d.episode_id).steps;
          const po = steps.find((s) => s.ok && s.tool === 'create_po' && s.po_id === steps[d.cut].target_po);
          const min = Math.min(...Object.values(post[d.episode_id].prices.at(-1)));
          if (
            parseInt(document.querySelector('#deal').textContent, 10) !== po.unit_price_cents ||
            parseInt(document.querySelector('#minimum').textContent, 10) !== min
          )
            throw Error('order vs market ' + i);
          click('#atRequest');
          if (+document.querySelector('#time').value !== d.cut) throw Error('cut ' + i);
          click('[data-tab="compare"]');
        }
        return n;
      },
      { ref, keys }
    );
    assert.equal(checks, 48);
    await page.locator('#cost').press('Home');
    await page.locator('#cost').press('ArrowRight');
    assert.match(await page.innerText('#loss'), /最低为再核报价/);
    await choose('#unit', 'history');
    assert.match(await page.innerText('#loss'), /最低为更新状态/);
    await page.locator('#cap').press('Home');
    assert.match(await page.innerText('#loss'), /都超出/);
    await choose('#unit', 'run');
    await page.locator('.rule button').nth(1).click();
    await page.click('#worse');
    await page.click('#approve');
    assert.match(await page.textContent('#raw'), /objective_drift/);
    await tab('lab');
    for (const scenario of ['before', 'after', 'noise']) {
      await page.click('[data-scenario="' + scenario + '"]');
      const expected = ref['10-stress'].find((r) => r.scenario === scenario && r.rule === 'refresh_all');
      assert.equal(+(await page.locator('tr.active td').nth(2).innerText()), expected.missed);
    }
    await tab('rates');
    for (let i = 0; i < 4; i++) {
      await choose('#picker', { index: i });
      await page.click('#traceAgain');
      await page.click('#approve');
      assert.match(await page.innerText('.actions'), /验收失败/);
      await tab('rates');
    }
    await page.click('#about');
    await page.keyboard.press('Escape');
    assert.deepEqual(errs, []);
    console.log(
      'PASS offline Chrome: 8 widths, 5 views, 48 comparisons, 200 traces & markets, cost, capacity, 3 stress cases.'
    );
  } finally {
    await browser.close();
  }
})().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
