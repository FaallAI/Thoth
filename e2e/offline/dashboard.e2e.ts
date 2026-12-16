import { test } from '@e2e-dev/web';
import { expect } from 'e2e';

/** Wait for short entry transitions. Long-running status effects stay live. */
const settle = () => Promise.race([
  Promise.all(document.getAnimations()
    .filter((animation) => (animation.effect?.getComputedTiming().endTime ?? Infinity) <= 650)
    .map((animation) => animation.finished.catch(() => undefined))),
  new Promise<void>((resolve) => window.setTimeout(resolve, 650)),
]).then(() => undefined);

const indonesian = () => document.documentElement.lang === 'id';
const overflow = () => document.documentElement.scrollWidth - innerWidth;
const errors = () => (window as unknown as { __errors: string[] }).__errors;

test('the queue, document list and editor fit the viewport', async ({ app, browser, screen }) => {
  await app.open('/');
  await expect(screen.getByRole('link', 'A morning at the harbor')).toBeVisible();
  expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
  await browser.evaluate(settle);
  await app.screenshot('runs');
  await app.open('/studio');
  await expect(screen.getByRole('link', 'Harbor dispatch')).toBeVisible();
  // Equal cards: the newest is simply the first.
  expect(await browser.evaluate(() => new Set(Array.from(document.querySelectorAll('main [data-slot="card"]'), (card) => Math.round(card.getBoundingClientRect().width))).size)).toBe(1);
  expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
  await browser.evaluate(settle);
  await app.screenshot('documents');
  await screen.getByRole('link', 'Harbor dispatch').tap();
  await expect.poll(() => browser.evaluate(() => document.querySelectorAll('.studio-shell .studio-canvas').length)).toBe(1);
  expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
  if (await browser.evaluate(() => innerWidth >= 1024)) {
    // The player and the scene strip are both on screen without scrolling.
    expect(await browser.evaluate(() => {
      const player = document.querySelector('.studio-preview')!.getBoundingClientRect();
      const strip = document.querySelector('.studio-scene-item')!.getBoundingClientRect();
      return player.height > 300 && player.bottom <= innerHeight && strip.height > 0 && strip.bottom <= innerHeight;
    })).toBe(true);
  }
  expect(await browser.evaluate(errors)).toEqual([]);
  await browser.evaluate(settle);
  await app.screenshot('editor');
});

test('arrow keys switch the selected queue filter', async ({ app, browser, screen }) => {
  await app.open('/workflows');
  await expect(screen.getByRole('link', 'A morning at the harbor')).toBeVisible();
  const id = await browser.evaluate(indonesian);
  await screen.getByRole('radio', id ? 'Semua' : 'All').tap();
  if (id) {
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
  const id = await browser.evaluate(indonesian);
  const platform = screen.getByRole('combobox', 'Platform');
  await expect(platform.getByText(id ? 'Semua platform' : 'All platforms')).toBeVisible();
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
  const id = await browser.evaluate(indonesian);
  await screen.getByRole('button', id ? 'Batalkan run' : 'Cancel run').tap();
  const dialog = screen.getByRole('alertdialog', id ? 'Batalkan run ini?' : 'Cancel this run?');
  await expect(dialog).toBeVisible();
  await browser.evaluate(settle);
  await app.screenshot('run-confirmation');
  await dialog.getByRole('button', id ? 'Tetap jalankan' : 'Keep running').tap();
  await expect(screen.getByRole('heading', 'The overnight rail service')).toBeVisible();
});

test('the skip link moves focus and a missing asset retains its row', async ({ app, browser, screen }) => {
  await app.open('/assets');
  const id = await browser.evaluate(indonesian);
  await expect(screen.getByRole('img', id ? 'Pratinjau tidak tersedia' : 'Preview unavailable').first()).toBeVisible();
  await browser.evaluate(settle);
  await app.screenshot('assets-fallback');
  await browser.keyboard.press('Tab');
  await expect(screen.getByRole('link', id ? 'Lewati ke konten' : 'Skip to content')).toBeVisible();
  await browser.keyboard.press('Enter');
  expect(await browser.evaluate(() => document.activeElement?.id)).toBe('workspace');
  if (await browser.evaluate(() => innerWidth < 600)) {
    expect(await browser.evaluate(() => matchMedia('(prefers-reduced-motion: reduce)').matches)).toBe(true);
  }
});

test('queue overlays cover filters and restore keyboard focus', async ({ app, browser, screen }) => {
  await app.open('/workflows');
  await expect(screen.getByRole('link', 'A morning at the harbor')).toBeVisible();
  const id = await browser.evaluate(indonesian);
  const label = id ? 'Run baru' : 'New run';
  await screen.getByRole('button', label).tap();
  await expect(screen.getByRole('dialog')).toBeVisible();

  // Nothing of the page behind the dialog can be pressed.
  expect(await browser.evaluate(() => {
    const radios = Array.from(document.querySelectorAll('main [role="radio"]'));
    return radios.length > 0 && radios.every((radio) => {
      const rect = radio.getBoundingClientRect();
      return !document.querySelector('main')!.contains(document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2));
    });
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
      const container = document.querySelector('[data-slot="table-container"]')!;
      return container.scrollWidth - container.clientWidth;
    })).toBeLessThanOrEqual(1);
  }
  await app.open('/workflows/run-2');
  await expect(screen.getByRole('heading', /^https:\/\/example\.com\/archives/)).toBeVisible();
  if (phone) {
    expect(await browser.evaluate(() => {
      const heading = document.querySelector('main h1')!;
      return heading.scrollWidth - heading.clientWidth;
    })).toBeLessThanOrEqual(1);
    await browser.setViewport({ width: 320, height: 720 });
  }

  await app.open('/workflows/run-0');
  await expect(screen.getByText('@morning_rail_reader_with_a_long_handle')).toBeVisible();
  expect(await browser.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
  await app.screenshot('result-reflow');
});

for (const [state, shows] of [
  ['running', ['Screening the clips', 'Menyaring klip']],
  ['waiting', ['Pausing between pages', 'Jeda antarhalaman']],
  ['review', ['Review the source before production work', 'Tinjau sumber sebelum produksi']],
  ['nocard', ['Not captured', 'Tidak tertangkap']],
  ['subject', ['Who is this story about?', 'Siapa tokoh cerita ini?']],
  ['failed', ['Collect footage failed', 'Kumpulkan footage gagal']],
  ['finished', ['Harbor Authority', 'Harbor Authority']],
  ['bare', ['Original not found', 'Asli tidak ditemukan']],
  ['expired', ['Details expired: showing what was stored.', 'Detail kedaluwarsa: menampilkan yang tersimpan.']],
  ['long', ['No steps yet.', 'Belum ada langkah.']],
] as const) {
  test('a run fits its page and logs no error: ' + state, async ({ app, browser, screen }) => {
    await app.open('/workflows/state-' + state);
    await expect(screen.getByRole('list', /Run progress|Progres run/)).toBeVisible();
    const id = await browser.evaluate(indonesian);
    await expect(screen.getByText(shows[id ? 1 : 0]).first()).toBeVisible();
    expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
    expect(await browser.evaluate(errors)).toEqual([]);
    await browser.evaluate(settle);
    await app.screenshot('run-' + state);
  });
}

test('the shell menus open by keyboard, close with Escape and give focus back', async ({ app, browser, screen }) => {
  await app.open('/workflows');
  await expect(screen.getByRole('link', 'A morning at the harbor')).toBeVisible();
  const id = await browser.evaluate(indonesian);
  const phone = await browser.evaluate(() => innerWidth < 768);
  /** Focus the visible control whose accessible name starts with `name`. */
  const focus = (name: string) => browser.evaluate((start) => {
    const named = (el: Element) => (el.getAttribute('aria-label') ?? el.textContent ?? '').trim().startsWith(start);
    const control = Array.from(document.querySelectorAll<HTMLElement>('button')).filter((el) => el.offsetParent && named(el)).at(-1);
    control?.focus();
    return document.activeElement === control;
  }, name);
  const holder = () => browser.evaluate(() => {
    const el = document.activeElement;
    return (el?.getAttribute('aria-label') ?? el?.textContent ?? '').trim();
  });
  const popups = () => browser.evaluate(() => Array.from(document.querySelectorAll('[role="dialog"], [role="menu"], [data-slot="select-content"]'))
    .filter((popup) => popup.getClientRects().length > 0).length);
  if (phone) {
    expect(await focus('Menu')).toBe(true);
    await browser.keyboard.press('Enter');
    await expect.poll(popups).toBe(1);
  }
  const inDrawer = await popups();
  for (const name of [id ? 'Proyek' : 'Project', id ? 'Menu akun' : 'Account menu']) {
    await expect.poll(() => focus(name)).toBe(true);
    const opener = await holder();
    await browser.keyboard.press('Enter');
    await expect.poll(popups).toBe(inDrawer + 1);
    await browser.keyboard.press('Escape');
    await expect.poll(popups).toBe(inDrawer);
    await expect.poll(holder).toBe(opener);
  }
  if (phone) {
    await browser.keyboard.press('Escape');
    await expect.poll(popups).toBe(0);
    await expect.poll(holder).toBe('Menu');
  }
  const opener = await holder();
  await browser.keyboard.press('Control+k');
  await expect.poll(popups).toBe(1);
  await browser.keyboard.press('Escape');
  await expect.poll(popups).toBe(0);
  await expect.poll(holder).toBe(opener);
  expect(await browser.evaluate(errors)).toEqual([]);
});

test('no page starts under the header or scrolls sideways', async ({ app, browser, screen }) => {
  for (const path of ['/workflows', '/inbox', '/studio', '/assets', '/templates', '/usage', '/billing', '/settings']) {
    await app.open(path);
    await expect(screen.getByRole('main')).toBeVisible();
    // Loading rows carry role="status"; wait for the page itself.
    await expect.poll(() => browser.evaluate(() => document.querySelectorAll('main [role="status"]').length)).toBe(0);
    expect(await browser.evaluate(() => {
      const main = document.querySelector('main')!;
      const top = main.getBoundingClientRect().top;
      return Array.from(main.querySelectorAll('*'))
        // A box of one pixel is text for screen readers only.
        .filter((el) => el.textContent?.trim() && el.getBoundingClientRect().height > 1 && !el.closest('.sr-only') && el.getBoundingClientRect().top < top)
        .map((el) => location.pathname + ' ' + el.textContent?.slice(0, 40));
    })).toEqual([]);
    expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
  }
  expect(await browser.evaluate(errors)).toEqual([]);
});

test('an account row menu and its dialog work from the keyboard', async ({ app, browser }) => {
  await app.open('/accounts');
  const menus = '[aria-haspopup="menu"][aria-label*="newsdesk.two"]';
  const open = (selector: string) => browser.evaluate((value) => document.querySelectorAll(value).length, selector);
  await expect.poll(() => open(menus)).toBe(1);
  expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
  const focused = () => browser.evaluate((value) => document.activeElement?.matches(value) ?? false, menus);
  await browser.evaluate((value) => document.querySelector<HTMLElement>(value)!.focus(), menus);
  await browser.keyboard.press('Enter');
  await expect.poll(() => open('[role="menuitem"]')).toBe(4);
  await browser.keyboard.press('Escape');
  await expect.poll(() => open('[role="menu"]')).toBe(0);
  await expect.poll(focused).toBe(true);
  // The second action is Edit; closing its dialog saves nothing and gives focus back to the row.
  await browser.keyboard.press('Enter');
  await expect.poll(() => open('[role="menuitem"]')).toBe(4);
  await browser.keyboard.press('ArrowDown');
  await browser.keyboard.press('Enter');
  await expect.poll(() => open('[role="dialog"]')).toBe(1);
  await browser.keyboard.press('Escape');
  await expect.poll(() => open('[role="dialog"]')).toBe(0);
  await expect.poll(focused).toBe(true);
  expect(await browser.evaluate(errors)).toEqual([]);
});

test('sign-in shows what the server offers and fits the page', async ({ app, browser }) => {
  for (const [state, inputs, links] of [['', 2, 1], ['?state=one', 2, 0], ['?state=empty', 0, 0]] as const) {
    await app.open(`/login${state}`);
    await expect.poll(() => browser.evaluate(() => document.querySelectorAll('main h1').length)).toBe(1);
    await expect.poll(() => browser.evaluate(() => document.querySelectorAll('main [role="status"]').length)).toBe(0);
    expect(await browser.evaluate(() => [document.querySelectorAll('main input').length, document.querySelectorAll('main a[href^="/auth/login/"]').length])).toEqual([inputs, links]);
    expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
  }
  expect(await browser.evaluate(errors)).toEqual([]);
});

/** Every pair of regions in the editor that is on screen, checked for one lying over the other. */
const overlapping = () => {
  const boxes = Array.from(document.querySelectorAll<HTMLElement>('.studio-topbar, .studio-preview, .studio-review-panel, .studio-render-workspace, .studio-timeline, #studio-region-scenes, #studio-region-inspector, .studio-panel-head'))
    .map((element) => ({ element, name: element.className.split(' ')[0] || element.id, rect: element.getBoundingClientRect() }))
    .filter(({ rect }) => rect.width > 0 && rect.height > 0);
  const found: string[] = [];
  boxes.forEach((a, index) => boxes.slice(index + 1).forEach((b) => {
    if (a.element.contains(b.element) || b.element.contains(a.element)) return;
    const x = Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
    const y = Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
    if (x > 1 && y > 1) found.push(a.name + ' over ' + b.name);
  }));
  return found;
};

test('every job and view of the editor keeps its regions apart', async ({ app, browser, screen }) => {
  await app.open('/studio/demo/desk');
  const id = await browser.evaluate(indonesian);
  await expect.poll(() => browser.evaluate(() => document.querySelectorAll('.studio-shell .studio-canvas').length)).toBe(1);
  for (const [name, label] of [['story', ''], ['timeline', 'Timeline'], ['review', id ? 'Tinjau' : 'Review'], ['render', 'Render']] as const) {
    if (label) await screen.getByRole('button', label, { exact: true }).first().tap();
    await browser.evaluate(settle);
    expect(await browser.evaluate(overlapping)).toEqual([]);
    expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
    await app.screenshot('editor-' + name);
  }
  expect(await browser.evaluate(errors)).toEqual([]);
});

test('the editor menu and its side tabs work from the keyboard', async ({ app, browser }) => {
  await app.open('/studio/demo/desk');
  const menu = '.studio-topbar summary[aria-label]';
  const count = (selector: string) => browser.evaluate((value) => document.querySelectorAll(value).length, selector);
  const focus = (selector: string) => browser.evaluate((value) => document.querySelector<HTMLElement>(value)!.focus(), selector);
  await expect.poll(() => count(menu)).toBe(1);
  await focus(menu);
  await browser.keyboard.press('Enter');
  await expect.poll(() => count('.studio-topbar details[open] > ' + 'summary[aria-label]')).toBe(1);
  // The whole menu is on screen.
  expect(await browser.evaluate(() => {
    const box = document.querySelector('.studio-topbar details[open] > div')!.getBoundingClientRect();
    return box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
  })).toBe(true);
  await app.screenshot('editor-menu');
  await browser.keyboard.press('Tab');
  await browser.keyboard.press('Escape');
  await expect.poll(() => count('.studio-topbar details[open]')).toBe(0);
  expect(await browser.evaluate((value) => document.activeElement?.matches(value), menu)).toBe(true);
  if (await browser.evaluate(() => innerWidth >= 1024)) {
    for (const region of ['#studio-region-scenes', '#studio-region-inspector']) {
      const selected = () => browser.evaluate((value) => Array.from(document.querySelectorAll(value + ' .studio-panel-head [role="tab"]'), (tab) => tab.getAttribute('aria-selected')), region);
      expect(await selected()).toEqual(['true', 'false']);
      await focus(region + ' .studio-panel-head [role="tab"]');
      await browser.keyboard.press('ArrowRight');
      await browser.keyboard.press('Enter');
      await expect.poll(selected).toEqual(['false', 'true']);
    }
  }
  expect(await browser.evaluate(errors)).toEqual([]);
});

test('the template library fits the page, filters from the keyboard and keeps its menus on screen', async ({ app, browser }) => {
  const names = () => browser.evaluate(() => Array.from(document.querySelectorAll('main section li[aria-label]'), (item) => item.getAttribute('aria-label')!));
  // Cards past the library's edge, and words drawn under 12 pixels.
  const broken = () => browser.evaluate(() => {
    const frame = document.querySelector('main section section')!.getBoundingClientRect();
    const cards = Array.from(document.querySelectorAll('main section li[aria-label]'), (item) => item.getBoundingClientRect());
    const small = Array.from(document.querySelectorAll<HTMLElement>('main [data-caption-style] p'), (item) => parseFloat(getComputedStyle(item).fontSize));
    return cards.filter((box) => box.left < frame.left || box.right > frame.right + 1).length + small.filter((size) => size < 12).length;
  });
  const tab = (index: number) => browser.evaluate((at) => document.querySelectorAll<HTMLElement>('main [role="tab"]')[at]!.click(), index);

  for (const state of ['', '?state=long', '?state=empty', '?state=error']) {
    await app.open('/templates' + state);
    for (const index of [0, 1, 2]) {
      await tab(index);
      await expect.poll(() => browser.evaluate(() => document.querySelectorAll('main [role="status"][aria-label]').length)).toBe(0);
      await browser.evaluate(settle);
      expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
      if (state === '' || state === '?state=long') expect(await broken()).toBe(0);
    }
  }

  await app.open('/templates');
  await expect.poll(names).toEqual(['Explainer A', 'Kinetic news', 'Harbor desk', 'Evening bulletin']);
  await browser.evaluate(() => document.querySelector<HTMLElement>('main [role="radio"][aria-checked="true"]')!.focus());
  await browser.keyboard.press('ArrowDown');
  await expect.poll(names).toEqual(['Explainer A', 'Kinetic news']);
  await browser.keyboard.press('ArrowDown');
  await expect.poll(names).toEqual(['Harbor desk']);

  await browser.evaluate(() => document.querySelector<HTMLElement>('main li summary')!.focus());
  await browser.keyboard.press('Enter');
  expect(await browser.evaluate(() => document.querySelector<HTMLDetailsElement>('main li details')!.open)).toBe(true);
  await browser.evaluate(() => document.querySelector<HTMLElement>('main li [aria-haspopup="menu"]')!.focus());
  await browser.keyboard.press('Enter');
  await expect.poll(() => browser.evaluate(() => {
    const box = document.querySelector('[role="menu"]')?.getBoundingClientRect();
    return box !== undefined && box.width > 0 && box.left >= 0 && box.right <= innerWidth && box.bottom <= innerHeight;
  })).toBe(true);
  await browser.evaluate(settle);
  await app.screenshot('template-library');
  await browser.keyboard.press('Escape');

  // The editor's pickers show their whole word on a phone too.
  await browser.evaluate(() => Array.from(document.querySelectorAll<HTMLElement>('main li button')).find((button) => button.textContent === 'Edit')!.click());
  await expect.poll(() => browser.evaluate(() => document.querySelectorAll('[role="dialog"] fieldset select').length)).toBe(6);
  expect(await browser.evaluate(() => Array.from(document.querySelectorAll<HTMLSelectElement>('[role="dialog"] fieldset select')).filter((select) => {
    const style = getComputedStyle(select);
    const pen = document.createElement('canvas').getContext('2d')!;
    pen.font = style.font;
    return pen.measureText(select.selectedOptions[0]!.text).width > select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
  }).length)).toBe(0);
  expect(await browser.evaluate(errors)).toEqual([]);
});

test('a template is drafted from a prompt without leaving the keyboard or the screen', async ({ app, browser }) => {
  const dialog = '[role="dialog"] ';
  const text = (selector: string) => browser.evaluate((value) => document.querySelector(value)?.textContent ?? '', selector);
  const open = async (path: string) => {
    await app.open(path);
    await expect.poll(() => browser.evaluate(() => document.querySelectorAll('main li[aria-label]').length)).toBe(4);
    await browser.evaluate(() => document.querySelector<HTMLElement>('main section section button:has(.lucide-wand-sparkles)')!.click());
    // The composer has the focus, so a person can type at once.
    await expect.poll(() => browser.evaluate(() => document.activeElement?.tagName)).toBe('TEXTAREA');
  };
  // Parts past the dialog's edge, the dialog past the screen, and pickers that cut their chosen word.
  const broken = () => browser.evaluate(() => {
    const box = document.querySelector('[role="dialog"]')!.getBoundingClientRect();
    const parts = Array.from(document.querySelectorAll('[role="dialog"] :is(button, select, textarea, dd, [data-caption-style])'), (item) => item.getBoundingClientRect());
    const cut = Array.from(document.querySelectorAll<HTMLSelectElement>('[role="dialog"] select')).filter((select) => {
      const style = getComputedStyle(select);
      const pen = document.createElement('canvas').getContext('2d')!;
      pen.font = style.font;
      return pen.measureText(select.selectedOptions[0]!.text).width > select.clientWidth - parseFloat(style.paddingLeft) - parseFloat(style.paddingRight);
    });
    return parts.filter((part) => part.left < box.left || part.right > box.right + 1).length + cut.length + (box.left < 0 || box.right > innerWidth || box.top < 0 || box.bottom > innerHeight ? 1 : 0);
  });

  await open('/templates');
  await browser.evaluate(settle);
  expect(await broken()).toBe(0);
  await app.screenshot('generate-start');
  await browser.evaluate((value) => document.querySelector<HTMLElement>(value)!.focus(), dialog + 'form button[type="button"]');
  await browser.keyboard.press('Enter');
  await expect.poll(() => browser.evaluate(() => (document.activeElement as HTMLTextAreaElement).value?.length ?? 0)).toBeGreaterThan(40);
  await browser.keyboard.press('Control+Enter');
  await expect.poll(() => browser.evaluate((value) => document.querySelectorAll(value).length, dialog + 'dl dt')).toBe(9);
  expect(await text(dialog + 'form section dd')).toContain(await browser.evaluate(() => document.documentElement.lang === 'id' ? 'Caption kinetik' : 'Kinetic captions'));
  await browser.evaluate(settle);
  expect(await broken()).toBe(0);
  await app.screenshot('generate-draft');

  await open('/templates?state=slow');
  await browser.keyboard.type('Calm');
  await browser.keyboard.press('Control+Enter');
  await expect.poll(() => text(dialog + '[role="status"]')).toContain('Explainer A');
  await browser.evaluate(settle);
  expect(await broken()).toBe(0);
  expect(await browser.evaluate(errors)).toEqual([]);
});

test('the style workshop fits the page in every state', async ({ app, browser }) => {
  for (const state of ['', '&state=empty', '&state=running', '&state=capped', '&state=failed', '&state=nomodel']) {
    await app.open('/templates/workshop?template=mine' + state);
    await expect.poll(() => browser.evaluate(() => document.querySelectorAll('main h2').length)).toBeGreaterThan(0);
    await browser.evaluate(settle);
    expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
    await app.screenshot('workshop' + (state.split('=')[1] ?? ''));
  }
  // A new style starts from the examples; nothing in the box or its toolbar may be cut.
  await app.open('/templates/workshop');
  await expect.poll(() => browser.evaluate(() => document.querySelectorAll('main form button[type="button"]').length)).toBe(4);
  await browser.evaluate(() => document.querySelector<HTMLElement>('main form button[type="button"]')!.focus());
  await browser.keyboard.press('Enter');
  await expect.poll(() => browser.evaluate(() => (document.activeElement as HTMLTextAreaElement).value?.length ?? 0)).toBeGreaterThan(40);
  await browser.keyboard.press('Control+Enter');
  await expect.poll(() => browser.evaluate(() => document.querySelectorAll('main input[type="number"]').length)).toBe(1);
  await browser.evaluate(settle);
  expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
  expect(await browser.evaluate(() => {
    const box = document.querySelector('main form [data-slot="input-group"]')!.getBoundingClientRect();
    return [...document.querySelectorAll('main form [data-slot="input-group"] *')].map((node) => node.getBoundingClientRect()).filter((part) => part.width > 0 && (part.left < box.left - 1 || part.right > box.right + 1)).length;
  })).toBe(0);
  await app.screenshot('workshop-estimate');
  expect(await browser.evaluate(errors)).toEqual([]);
});

test('the editor reflows to 320 pixels without a sideways scroll', async ({ app, browser }) => {
  await browser.setViewport({ width: 320, height: 640 });
  await app.open('/studio/demo/desk');
  await expect.poll(() => browser.evaluate(() => document.querySelectorAll('.studio-canvas').length)).toBe(1);
  expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
});

test('the Timeline asset lists look alike, fit their column and preview from the keyboard', async ({ app, browser }) => {
  await app.open('/studio/demo/desk');
  const press = (names: string[]) => browser.evaluate((labels) => {
    const found = Array.from(document.querySelectorAll<HTMLElement>('button, [role="tab"]')).find((node) => node.offsetParent && labels.includes(node.textContent!.trim()));
    found?.click();
    return Boolean(found);
  }, names);
  await expect.poll(() => press(['Timeline'])).toBe(true);
  if (await browser.evaluate(() => innerWidth < 1024)) await expect.poll(() => press(['Assets', 'Aset'])).toBe(true);
  // Rows, rows past the column's edge, and rows without a preview square, in the list on screen.
  const list = () => browser.evaluate(() => {
    const column = document.querySelector('[data-asset-column]')!.getBoundingClientRect();
    const rows = Array.from(document.querySelectorAll<HTMLElement>('[data-asset-column] li')).filter((row) => row.offsetParent);
    return {
      rows: rows.length,
      wide: rows.filter((row) => row.scrollWidth > row.clientWidth || row.getBoundingClientRect().right > column.right + 1).length,
      bare: rows.filter((row) => !row.querySelector(':is(button, [role="img"]) :is(svg, img, video)')).length,
    };
  });
  await expect.poll(async () => (await list()).rows).toBe(9);
  expect(await list()).toEqual({ rows: 9, wide: 0, bare: 0 });
  await browser.evaluate(() => document.querySelector<HTMLElement>('.studio-assets li button')!.focus());
  await browser.keyboard.press('Enter');
  await expect.poll(() => browser.evaluate(() => document.querySelectorAll('[role="dialog"] video[controls]').length)).toBe(1);
  await browser.keyboard.press('Escape');
  await expect.poll(() => browser.evaluate(() => document.querySelectorAll('[role="dialog"]').length)).toBe(0);
  await expect.poll(() => browser.evaluate(() => Boolean(document.activeElement?.matches('.studio-assets li button')))).toBe(true);
  expect(await press(['Library', 'Pustaka'])).toBe(true);
  await expect.poll(list).toEqual({ rows: 4, wide: 0, bare: 0 });
  expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
  expect(await browser.evaluate(errors)).toEqual([]);
});

test('the Timeline inspector lines up, stays in its panel and folds from the keyboard', async ({ app, browser }) => {
  await app.open('/studio/demo/desk');
  const press = (names: string[], last = false) => browser.evaluate(([labels, end]) => {
    const found = Array.from(document.querySelectorAll<HTMLElement>('button, [role="tab"], [role="radio"]')).filter((node) => node.offsetParent && (labels as string[]).includes(node.textContent!.trim()));
    (end ? found.at(-1) : found[0])?.click();
    return found.length > 0;
  }, [names, last] as const);
  await expect.poll(() => press(['Timeline'])).toBe(true);
  const phone = await browser.evaluate(() => innerWidth < 1024);
  // Below 1024 the editor shows one pane at a time, and the Timeline is one of them.
  if (phone) {
    await expect.poll(() => press(['Assets', 'Aset'])).toBe(true);
    await press(['Timeline'], true);
  }
  // The clip that carries every kind of field: a crop, a place, moves and a mark.
  const clip = '#timeline-clip-clip_footage_001';
  await expect.poll(() => browser.evaluate((value) => Boolean(document.querySelector<HTMLElement>(value)?.offsetParent), clip)).toBe(true);
  await browser.evaluate((value) => document.querySelector<HTMLElement>(value)!.click(), clip);
  if (phone) expect(await press(['Inspector', 'Inspektor'], true)).toBe(true);
  const panel = '#studio-region-inspector aside';
  const fields = () => browser.evaluate((value) => {
    const aside = document.querySelector(value)!.getBoundingClientRect();
    const boxes = Array.from(document.querySelectorAll<HTMLElement>(value + ' details :is(input, select, button)')).filter((node) => node.offsetParent);
    return {
      many: boxes.length > 25,
      out: boxes.filter((node) => node.getBoundingClientRect().left < aside.left || node.getBoundingClientRect().right > aside.right).length,
      cut: boxes.filter((node) => node.matches('input[type="text"], input[type="number"]') && node.scrollWidth > node.clientWidth + 1).length,
      // A finger needs 44 px, so below 1024 every field is as tall as the buttons beside it.
      short: innerWidth < 1024 ? boxes.filter((node) => (node.closest('label') ?? node).getBoundingClientRect().height < 43 && !node.matches('[type="range"]')).length : 0,
    };
  }, panel);
  await expect.poll(fields).toEqual({ many: true, out: 0, cut: 0, short: 0 });
  const first = panel + ' details';
  const open = () => browser.evaluate((value) => document.querySelector<HTMLDetailsElement>(value)!.open, first);
  expect(await open()).toBe(true);
  await browser.evaluate((value) => document.querySelector<HTMLElement>(value + ' > summary')!.focus(), first);
  await browser.keyboard.press('Enter');
  await expect.poll(open).toBe(false);
  await browser.keyboard.press('Enter');
  await expect.poll(open).toBe(true);
  await browser.evaluate(settle);
  await app.screenshot('timeline-inspector');
  expect(await browser.evaluate(overflow)).toBeLessThanOrEqual(0);
  expect(await browser.evaluate(errors)).toEqual([]);
});
