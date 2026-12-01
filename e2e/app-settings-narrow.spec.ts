import { expect, type Page, test } from '@playwright/test';

import { launchApp, type LaunchedApp, revealSettingInPage, teardownApp } from './electronApp';
import { openTool } from './fixtures/meshcord-navigation';

const COLOR_SCHEME_ANCHOR = 'app.appearance.colorScheme';

interface ColorSchemeLayout {
  detailsOpen: boolean;
  /** Right edge of the Color scheme card; it sits inside the App tabpanel and its padding. */
  sectionRight: number;
  swatchRows: { label: string | null; lines: number; right: number }[];
  scrollContainers: { overflowX: number }[];
  pageOverflowX: number;
}

/** Reads where the colour swatch rows sit and how far each enclosing scroll container overflows. */
function measureColorScheme(page: Page): Promise<ColorSchemeLayout> {
  return page.evaluate((anchorId) => {
    const details = document.querySelector<HTMLDetailsElement>(
      `[data-setting-anchor="${anchorId}"]`,
    );
    const rows = details
      ? [...details.querySelectorAll('[role="group"][aria-labelledby^="theme-color-heading-"]')]
      : [];
    const scrollContainers: ColorSchemeLayout['scrollContainers'] = [];
    for (let node = details?.parentElement ?? null; node; node = node.parentElement) {
      const overflowX = getComputedStyle(node).overflowX;
      if (overflowX === 'auto' || overflowX === 'scroll') {
        scrollContainers.push({ overflowX: node.scrollWidth - node.clientWidth });
      }
    }
    return {
      detailsOpen: details?.open ?? false,
      sectionRight: details?.getBoundingClientRect().right ?? 0,
      swatchRows: rows.map((row) => {
        // The swatches, not the group box: a group that does not wrap keeps its own box inside
        // the panel while its swatches run past it.
        const swatches = [...row.querySelectorAll('button')];
        return {
          label: row.getAttribute('aria-labelledby'),
          // Offset positions describe flex lines even when the pointer scales a hovered swatch.
          lines: new Set(swatches.map((button) => button.offsetTop)).size,
          right: Math.max(...swatches.map((button) => button.getBoundingClientRect().right)),
        };
      }),
      scrollContainers,
      pageOverflowX: document.documentElement.scrollWidth - document.documentElement.clientWidth,
    };
  }, COLOR_SCHEME_ANCHOR);
}

/** Resizes the app window's content area and waits until the page reports the new width. */
async function setWindowWidth(launched: LaunchedApp, width: number): Promise<void> {
  await launched.app.evaluate(({ BrowserWindow }, w) => {
    const win = BrowserWindow.getAllWindows()[0];
    win?.setMinimumSize(360, 600);
    win?.setContentSize(w, 700);
  }, width);
  const { page } = launched;
  await expect.poll(() => page.evaluate(() => window.innerWidth)).toBe(width);
  await expect(page.getByRole('button', { name: 'conversations', exact: true })).toHaveCount(
    width < 768 ? 1 : 0,
  );
  // Chromium can paint the new viewport a frame before the sidebar responds to matchMedia.
  await page.evaluate(
    () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() =>
          requestAnimationFrame(() => {
            resolve();
          }),
        ),
      ),
  );
}

/** Checks the measurement found the open Color scheme card, its rows and the panel scroller. */
function expectColorSchemeMeasured(layout: ColorSchemeLayout, width: number): void {
  expect(layout.detailsOpen, `Color scheme open at ${width}`).toBe(true);
  expect(layout.swatchRows.length, `colour rows at ${width}`).toBeGreaterThan(0);
  expect(layout.scrollContainers.length, `App panel scroll container at ${width}`).toBeGreaterThan(
    0,
  );
  expect(layout.sectionRight, `Color scheme card edge at ${width}`).toBeGreaterThan(0);
}

/** Checks that neither the App panel nor the page scrolls sideways. */
function expectNoSidewaysScroll(layout: ColorSchemeLayout, width: number): void {
  for (const container of layout.scrollContainers) {
    expect(container.overflowX, `sideways scroll at ${width}`).toBeLessThanOrEqual(0);
  }
  expect(layout.pageOverflowX, `page sideways scroll at ${width}`).toBeLessThanOrEqual(0);
}

/**
 * Each colour row contains 27 preset swatches. The compact drawer and desktop sidebar
 * leave different amounts of room for the panel, so verify actual swatch positions and
 * scroll bounds in Chromium at both narrow and wide content sizes.
 */
test.describe('App settings colour rows at phone and desktop widths', () => {
  let launched: LaunchedApp;

  test.afterEach(async () => {
    if (launched) await teardownApp(launched);
  });

  test('Color scheme swatches wrap on phones and stay on one line on desktop', async () => {
    launched = await launchApp();
    const { page } = launched;
    await openTool(page, 'App');
    await revealSettingInPage(page, COLOR_SCHEME_ANCHOR);

    for (const width of [375, 768]) {
      await setWindowWidth(launched, width);
      const layout = await measureColorScheme(page);
      expectColorSchemeMeasured(layout, width);
      for (const row of layout.swatchRows) {
        expect(row.lines, `${row.label} wraps at ${width}`).toBeGreaterThan(1);
        // The scroll container's edge would let swatches run into the padding around the
        // tabpanel without scrolling, so the bound is the Color scheme card itself.
        expect(
          row.right,
          `${row.label} inside the Color scheme card at ${width}`,
        ).toBeLessThanOrEqual(layout.sectionRight + 1);
      }
      expectNoSidewaysScroll(layout, width);
    }

    for (const width of [1200, 1440]) {
      await setWindowWidth(launched, width);
      const layout = await measureColorScheme(page);
      expectColorSchemeMeasured(layout, width);
      for (const row of layout.swatchRows) {
        expect(row.lines, `${row.label} on one line at ${width}`).toBe(1);
      }
      expectNoSidewaysScroll(layout, width);
    }
    expect(launched.crashed).toBe(false);
  });
});
