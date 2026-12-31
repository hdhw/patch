import { expect, test } from '@playwright/test';

test('the example review runs, and its fix can be applied and undone', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Try the example review' }).click();
  for (const [level, count] of [['Instant', '1 finding'], ['Max', '4 findings']] as const) {
    await page.getByRole('group', { name: 'Review effort' }).getByText(level, { exact: true }).click();
    await page.getByRole('button', { name: /Review this change|Run again/ }).click();
    await expect(page.getByText(`${count} at ${level}.`)).toBeVisible();
  }
  await page.getByRole('button', { name: 'Apply suggested fix' }).first().click();
  await expect(page.getByRole('button', { name: 'Undo fix' })).toHaveCount(1);
  await page.getByRole('button', { name: 'Undo fix' }).click();
  await expect(page.getByRole('button', { name: 'Undo fix' })).toHaveCount(0);
});

test('the event list, theme and links of the site work', async ({ page }) => {
  await page.goto('/');
  await page.getByText('You push another commit').click();
  await expect(page.getByText('pull_request, synchronize')).toBeVisible();
  await page.getByRole('button', { name: 'Switch to the light theme' }).click();
  await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
  await page.reload();
  await expect(page.getByRole('button', { name: 'Switch to the dark theme' })).toBeVisible();
  const links = new Set(await page.locator('a[href^="/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')!.split('#')[0]!).filter((h) => h && !h.startsWith('/api'))));
  await page.goto('/docs');
  for (const h of await page.locator('a[href^="/"]').evaluateAll((as) => as.map((a) => a.getAttribute('href')!.split('#')[0]!))) if (!h.startsWith('/api')) links.add(h);
  expect(links.size).toBeGreaterThan(10);
  for (const link of links) expect((await page.request.get(link)).status(), link).toBe(200);
  expect((await page.request.get('/no-such-page')).status()).toBe(404);
});

test('the phone menu opens, closes with Escape and navigates', async ({ page }) => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('/');
  const menu = page.getByRole('button', { name: 'Open menu' });
  await menu.click();
  await expect(page.getByRole('menuitem', { name: 'Pricing' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('menu')).toHaveCount(0);
  await expect(menu).toBeFocused();
  await menu.click();
  await page.getByRole('menuitem', { name: 'Pricing' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Pricing' })).toBeVisible();
});
