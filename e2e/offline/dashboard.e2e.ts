import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

/** Wait for short entry transitions. Long-running status effects stay live. */
const settle = () => Promise.race([
  Promise.all(document.getAnimations()
    .filter((animation) => (animation.effect?.getComputedTiming().endTime ?? Infinity) <= 650)
    .map((animation) => animation.finished.catch(() => undefined))),
  new Promise<void>((resolve) => window.setTimeout(resolve, 650)),
]).then(() => undefined);

test('the queue, document list and editor fit the viewport', async ({ app, browser, screen }) => {
  await app.open('/');
  await expect(screen.getByRole('link', 'A morning at the harbor')).toBeVisible();
  const overflow = () => document.documentElement.scrollWidth - window.innerWidth;
  expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
  await browser.evaluate(settle);
  await app.screenshot('runs');
  await app.open('/studio');
  await expect(screen.getByRole('link', 'Harbor dispatch')).toBeVisible();
  const phone = await browser.evaluate(() => window.innerWidth < 600);
  await expect(screen.getByText(phone ? 'Terakhir diperbarui' : 'Last updated')).toBeVisible();
  expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
  await browser.evaluate(settle);
  await app.screenshot('documents');
  await screen.getByRole('link', 'Harbor dispatch').tap();
  await expect(screen.getByRole('region', 'Guided Studio')).toBeVisible();
  expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
  await browser.evaluate(settle);
  await app.screenshot('editor');
});

test('arrow keys switch the selected queue filter', async ({ app, browser, screen }) => {
  await app.open('/workflows');
  await expect(screen.getByRole('link', 'A morning at the harbor')).toBeVisible();
  const phone = await browser.evaluate(() => window.innerWidth < 600);
  await screen.getByRole('radio', phone ? 'Semua' : 'All').tap();
  if (phone) {
    expect(await browser.evaluate(() => {
      const filters = document.querySelector('[role="radiogroup"][aria-label="Saring run"]');
      return filters !== null && Array.from(filters.querySelectorAll('[role="radio"]')).every((radio) => {
        const rect = radio.getBoundingClientRect();
        return rect.left >= 0 && rect.right <= window.innerWidth;
      });
    })).toBe(true);
  }
  await browser.keyboard.press('ArrowRight');
  await browser.keyboard.press('ArrowRight');
  await expect(screen.getByRole('link', 'The overnight rail service')).toBeVisible();
  expect(await browser.evaluate(() => new URLSearchParams(location.search).get('status'))).toBe('waiting');
});

test('the platform filter keeps its localized default and applies a selection', async ({ app, browser, screen }) => {
  await app.open('/workflows');
  const phone = await browser.evaluate(() => window.innerWidth < 600);
  const platform = screen.getByRole('combobox', 'Platform');
  await expect(platform.getByText(phone ? 'Semua platform' : 'All platforms')).toBeVisible();
  await platform.tap();
  await screen.getByRole('option', 'YouTube').tap();
  expect(await browser.evaluate(() => new URLSearchParams(location.search).get('platform'))).toBe('youtube');
});

test('run detail and confirmation use the rebuilt controls', async ({ app, browser, screen }) => {
  await app.open('/workflows');
  await screen.getByRole('link', 'The overnight rail service').tap();
  await expect(screen.getByRole('heading', 'The overnight rail service')).toBeVisible();
  await browser.evaluate(settle);
  await app.screenshot('run-detail');
  const phone = await browser.evaluate(() => window.innerWidth < 600);
  await screen.getByRole('button', phone ? 'Batalkan run' : 'Cancel run').tap();
  const dialog = screen.getByRole('alertdialog', phone ? 'Batalkan run ini?' : 'Cancel this run?');
  await expect(dialog).toBeVisible();
  await browser.evaluate(settle);
  await app.screenshot('run-confirmation');
  await dialog.getByRole('button', phone ? 'Tetap jalankan' : 'Keep running').tap();
  await expect(screen.getByRole('heading', 'The overnight rail service')).toBeVisible();
});

test('the skip link moves focus and a missing asset retains its row', async ({ app, browser, screen }) => {
  await app.open('/assets');
  const phone = await browser.evaluate(() => window.innerWidth < 600);
  await expect(screen.getByText(phone ? 'Pratinjau tidak tersedia' : 'Preview unavailable')).toBeVisible();
  await browser.evaluate(settle);
  await app.screenshot('assets-fallback');
  await browser.keyboard.press('Tab');
  await expect(screen.getByRole('link', phone ? 'Lewati ke konten' : 'Skip to content')).toBeVisible();
  await browser.keyboard.press('Enter');
  expect(await browser.evaluate(() => document.activeElement?.id)).toBe('workspace');
  if (phone) {
    expect(await browser.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
  }
});

test('queue overlays cover filters and restore keyboard focus', async ({ app, browser, screen }) => {
  await app.open('/workflows');
  await expect(screen.getByRole('link', 'A morning at the harbor')).toBeVisible();
  const phone = await browser.evaluate(() => innerWidth < 600);
  const label = phone ? 'Run baru' : 'New run';
  await screen.getByRole('button', label).tap();
  await expect(screen.getByRole('dialog')).toBeVisible();

  expect(await browser.evaluate(() => {
    const dialog = document.querySelector('[role="dialog"]')!;
    const box = dialog.getBoundingClientRect();
    const hits = Array.from(document.querySelectorAll('main [role="radio"]')).flatMap((radio) => {
      const rect = radio.getBoundingClientRect();
      const x = rect.left + rect.width / 2;
      const y = rect.top + rect.height / 2;
      return x > box.left && x < box.right && y > box.top && y < box.bottom
        ? [dialog.contains(document.elementFromPoint(x, y))]
        : [];
    });
    return hits.length > 0 && hits.every(Boolean);
  })).toBe(true);

  for (const key of ['Tab', 'Shift+Tab']) {
    await browser.keyboard.press(key);
    expect(await browser.evaluate(() => Boolean(document.activeElement?.closest('[role="dialog"]')))).toBe(true);
  }
  await browser.keyboard.press('Escape');
  await expect.poll(() => browser.evaluate(() => document.activeElement?.textContent?.trim())).toBe(label);
  await app.screenshot('queue-after-closing');
});

test('long run titles and completed comments fit the work area', async ({ app, browser, screen }) => {
  await app.open('/workflows');
  await expect(screen.getByRole('link', 'A morning at the harbor')).toBeVisible();
  const phone = await browser.evaluate(() => innerWidth < 600);
  if (!phone) {
    expect(await browser.evaluate(() => {
      const container = document.querySelector('.run-list')!;
      return container.scrollWidth - container.clientWidth;
    })).toBeLessThanOrEqual(1);
  }
  await app.open('/workflows/run-2');
  await expect(screen.getByRole('heading', /^https:\/\/example\.com\/archives/)).toBeVisible();
  if (phone) {
    expect(await browser.evaluate(() => {
      const heading = document.querySelector('.run-detail-summary h2')!;
      return heading.scrollWidth - heading.clientWidth;
    })).toBeLessThanOrEqual(1);
    await browser.setViewport({ width: 320, height: 720 });
  }

  await app.open('/workflows/run-0');
  await expect(screen.getByText('@morning_rail_reader_with_a_long_handle')).toBeVisible();
  expect(await browser.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await app.screenshot('result-reflow');
});
