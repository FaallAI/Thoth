import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

/** Lets finite enter animations (affectUI buttons blur their label in over 480ms) end before a screenshot. */
const settle = () => Promise.all(document.getAnimations()
  .filter((animation) => animation.effect?.getComputedTiming().iterations !== Infinity)
  .map((animation) => animation.finished.catch(() => undefined))).then(() => undefined);

test('the queue, document list and editor fit the viewport', async ({ app, browser, screen }) => {
  await app.open('/');
  await expect(screen.getByRole('link', 'A morning at the harbor')).toBeVisible();
  const overflow = () => document.documentElement.scrollWidth - window.innerWidth;
  expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
  await browser.evaluate(settle);
  await app.screenshot('runs');
  await app.open('/studio');
  await expect(screen.getByRole('link', 'Harbor dispatch')).toBeVisible();
  expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
  await browser.evaluate(settle);
  await app.screenshot('documents');
  await screen.getByRole('link', 'Harbor dispatch').tap();
  await expect(screen.getByRole('region', 'Guided Studio')).toBeVisible();
  expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
  await browser.evaluate(settle);
  await app.screenshot('editor');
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
