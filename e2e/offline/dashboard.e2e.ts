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
