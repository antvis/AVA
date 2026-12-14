const { createHash } = require('node:crypto');
const { readFileSync, writeFileSync } = require('node:fs');
const { chromium } = require('playwright-core');

const reportUrl = 'https://report.invalid/';
const reportPolicy = [
  'sandbox allow-scripts', "default-src 'none'", "script-src 'unsafe-inline' https:",
  "style-src 'unsafe-inline' https:", 'img-src data: blob: https:', 'font-src data: https:',
  "base-uri 'none'", "form-action 'none'",
].join('; ');

function chartState() {
  function hasInk(canvas) {
    if (!canvas.width || !canvas.height || !canvas.getBoundingClientRect().width) return false;
    const context = canvas.getContext('2d');
    if (!context) return false;
    const { data } = context.getImageData(0, 0, canvas.width, canvas.height);
    for (let index = 0; index < data.length; index += 4) {
      if (data[index + 3] > 50 && Math.min(data[index], data[index + 1], data[index + 2]) < 230) return true;
    }
    return false;
  }

  return [...document.querySelectorAll('[data-ava-chart]')].map((container, index) => ({
    chart: container.id || container.getAttribute('data-ava-chart') || `chart ${index + 1}`,
    drawn: [...container.querySelectorAll('canvas')].some(hasInk) ||
      [...container.querySelectorAll('svg path, svg line, svg rect, svg circle, svg polyline, svg polygon, svg text')]
        .some((mark) => mark.getBoundingClientRect().width || mark.getBoundingClientRect().height),
  }));
}

async function check(reportPath, outputPath) {
  const report = readFileSync(reportPath);
  const result = {
    reportSha256: createHash('sha256').update(report).digest('hex'),
    charts: [],
    errors: [],
  };
  let browser;
  try {
    browser = await chromium.launch({
      executablePath: process.env.AVA_RENDER_CHROMIUM || '/usr/bin/chromium',
      chromiumSandbox: process.getuid() !== 0,
    });
    const page = await browser.newPage({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    page.on('pageerror', (error) => result.errors.push(error.message));
    page.on('requestfailed', (request) => result.errors.push(`${request.url()} ${request.failure()?.errorText}`));
    page.on('response', (response) => {
      if (response.status() >= 400) result.errors.push(`${response.url()} HTTP ${response.status()}`);
    });
    await page.route('**/*', (route) => {
      const request = route.request();
      if (request.url() === reportUrl && request.isNavigationRequest()) {
        return route.fulfill({ body: report, contentType: 'text/html; charset=utf-8', headers: { 'Content-Security-Policy': reportPolicy } });
      }
      if (!request.isNavigationRequest() && request.method() === 'GET' && request.url().startsWith('https://')) {
        return route.continue();
      }
      return route.abort();
    });
    await page.goto(reportUrl, { waitUntil: 'networkidle', timeout: 20000 });
    result.charts = await page.evaluate(chartState);
    if (result.charts.some((chart) => !chart.drawn) && result.errors.length === 0) {
      await page.waitForTimeout(1000);
      result.charts = await page.evaluate(chartState);
    }
    if (result.charts.length === 0) result.errors.push('Add data-ava-chart to each intended chart container.');
    for (const chart of result.charts) {
      if (!chart.drawn) result.errors.push(`Chart did not draw: ${chart.chart}`);
    }
  } catch (error) {
    result.errors.push(error.message);
  } finally {
    if (browser) await browser.close();
  }
  result.ok = result.errors.length === 0;
  writeFileSync(outputPath, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify(result));
  process.exitCode = result.ok ? 0 : 1;
}

const [reportPath, outputPath] = process.argv.slice(2);
if (!reportPath || !outputPath) {
  console.error('Usage: node check.cjs <report.html> <result.json>');
  process.exitCode = 1;
} else {
  check(reportPath, outputPath).catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
}
