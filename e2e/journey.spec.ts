import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, type Page, test } from '@playwright/test';

test.describe.configure({ mode: 'serial' });
const GITHUB = 'http://127.0.0.1:4010';
const AXE = readFileSync(createRequire(import.meta.url).resolve('axe-core/axe.min.js'), 'utf8');
let page: Page, reviewPath = '', repoPath = '';
const problems: string[] = [];
const SHOTS = process.env.SHOTS;
const shot = async (name: string) => { if (SHOTS) await page.screenshot({ path: `${SHOTS}/${name}.png`, fullPage: true }); };

test.beforeAll(async ({ browser }) => {
  page = await (await browser.newContext({ viewport: { width: 1280, height: 860 } })).newPage();
  page.on('console', (m) => { if (m.type() === 'error' && !m.location().url.startsWith(GITHUB)) problems.push(`${page.url()}: ${m.text()} ${m.location().url}`); });
  page.on('pageerror', (e) => problems.push(`${page.url()}: ${e.message}`));
});
test.afterAll(() => page.context().close());

test('sign in with GitHub and install the app', async () => {
  await page.goto('/');
  await page.getByRole('link', { name: 'Connect a repository' }).first().click();
  await expect(page.getByRole('heading', { name: 'Sign in to Patch' })).toBeVisible();
  await shot('signin');
  await page.getByRole('link', { name: 'Continue with GitHub' }).click();
  await page.getByRole('button', { name: /\bdev\b/ }).click();
  await expect(page.getByRole('heading', { name: /Choose what Patch can read/ })).toBeVisible();
  await shot('onboarding');
  await page.getByRole('link', { name: 'Install on GitHub' }).click();
  await page.getByRole('button').first().click();
  await expect(page).toHaveURL(/\/app\/acme\/repositories\?installed=1/);
  await expect(page.getByRole('row', { name: /acme\/orders/ })).toContainText('Indexed');
  await shot('repositories');
});

test('a pull request is reviewed and commented on without anyone asking', async () => {
  const github = await page.context().newPage();
  await github.goto(GITHUB);
  await github.getByRole('button', { name: /example pull request/i }).click();
  await page.goto('/app/acme/pulls');
  const row = page.getByRole('row', { name: /Add order discounts/ });
  await expect(row).toContainText('Reviewed', { timeout: 40_000 });
  await shot('pulls');
  await row.getByRole('link', { name: /Reviewed/ }).click();
  await expect(page.getByText('SQL query built from user input').first()).toBeVisible();
  await expect(page.getByText('Loop reads past the end of the array').first()).toBeVisible();
  await shot('review');
  reviewPath = new URL(page.url()).pathname;
  await github.reload();
  await expect(github.locator('body')).toContainText('Patch found');
  await expect(github.locator('body')).toContainText('SQL query built from user input');
  await github.close();
});

test('a finding becomes a fix pull request only after approval', async () => {
  const finding = page.getByRole('article', { name: 'SQL query built from user input' }).first();
  await finding.getByRole('button', { name: 'Review the fix' }).click();
  await finding.getByRole('button', { name: 'Open fix pull request' }).click();
  await page.getByRole('alertdialog').getByRole('button', { name: 'Open fix pull request' }).click();
  await expect(finding.getByRole('link', { name: 'View on GitHub' })).toBeVisible();
  await shot('fix');
  const github = await page.context().newPage();
  await github.goto(GITHUB);
  await expect(github.locator('body')).toContainText('Fix: SQL query built from user input');
  await github.close();
});

test('the keyboard reaches everything', async () => {
  await page.goto('/app/acme');
  await page.keyboard.press('Tab');
  await expect(page.getByRole('link', { name: 'Skip to content' })).toBeFocused();
  await page.keyboard.press('Control+k');
  await page.getByLabel('Search pages and repositories').fill('acme/orders');
  await expect(page.getByRole('option', { name: 'acme/orders' })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/repositories\/./);
  repoPath = new URL(page.url()).pathname;
  await page.goto(reviewPath);
  await expect(page.getByRole('article').first()).toBeVisible();
  await page.keyboard.press('j');
  await expect(page.getByRole('article', { name: 'SQL query built from user input' })).toBeFocused();
  await page.getByRole('button', { name: 'Review again' }).press('Enter');
  await expect(page.getByRole('dialog')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Review again' })).toBeFocused();
});

test('chat answers from the code and cites it', async () => {
  await page.goto('/app/acme/chat');
  await shot('chat-empty');
  await page.getByLabel('Your question').fill('How is the order total calculated?');
  await page.keyboard.press('Enter');
  await expect(page.getByText(/Read \d+ places in the code/)).toBeVisible();
  await expect(page).toHaveURL(/chat=/);
  await expect(page.getByText(/answered by patch-dev-simulator/)).toBeVisible();
  await expect(page.getByRole('link', { name: /^src\/orders\.ts:/ }).first()).toBeVisible();
  await expect(page.getByText('src/nowhere.ts:12 (not found in the index)')).toBeVisible();
  await expect(page.getByRole('link', { name: /nowhere/ })).toHaveCount(0);
  await expect(page.getByText('How is the order total calculated?').first()).toBeVisible();
  await shot('chat');
});

test('a manual Max review runs', async () => {
  await page.goto('/admin/organizations');
  await page.getByLabel('Plan of acme').selectOption('team');
  await expect(page.getByText('acme is on the Team plan')).toBeVisible();
  await page.goto('/app/acme/pulls');
  await page.getByRole('row', { name: /Add order discounts/ }).first().getByRole('button', { name: 'Review' }).click();
  await page.getByRole('radio', { name: /^Max/ }).check({ force: true });
  await shot('start-review');
  await page.getByRole('button', { name: 'Start review' }).click();
  await expect(page).toHaveURL(/\/reviews\//);
  await expect(page.getByText('SQL query built from user input').first()).toBeVisible({ timeout: 40_000 });
});

const APP = ['', '/pulls', '/reviews', '/findings', '/findings?category=', '/repositories', '/intelligence', '/chat', '/usage', '/organization', '/billing', '/settings'].map((p) => `/app/acme${p}`);
const ADMIN = ['', '/users', '/organizations', '/queues', '/health', '/usage', '/audit', '/models', '/settings'].map((p) => `/admin${p}`);
const SITE = ['/', '/pricing', '/docs', '/docs/reviews', '/docs/effort', '/docs/configuration', '/docs/privacy', '/changelog', '/status'];
for (const [theme, width, height] of [['dark', 1280, 860], ['light', 1280, 860], ['dark', 375, 812]] as const)
  test(`every page fits and is accessible (${theme}, ${width}px)`, async () => {
    test.setTimeout(180_000);
    await page.setViewportSize({ width, height });
    await page.evaluate((t) => localStorage.setItem('theme', t), theme);
    for (const path of [...SITE, ...APP, reviewPath, repoPath, ...ADMIN]) {
      await page.goto(path);
      await expect(page.locator('h1')).toHaveCount(1);
      await expect(page.locator('main .animate-wait')).toHaveCount(0);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect.soft(overflow, `${path} overflows`).toBeLessThanOrEqual(0);
      const levels = await page.locator('h1,h2,h3,h4').evaluateAll((hs) => hs.map((h) => Number(h.tagName[1])));
      expect.soft(levels.every((l, i) => i === 0 || l - levels[i - 1]! <= 1), `${path} skips a heading level: ${levels.join()}`).toBe(true);
      const broken = await page.evaluate(`(() => { ${AXE}; return axe.run(document, { resultTypes: ['violations'] }).then((r) => r.violations.map((v) => v.id + ': ' + v.nodes.slice(0, 3).map((n) => n.target.join(' ') + ' ' + (n.any[0]?.message ?? '')).join(' | '))); })()`);
      expect.soft(broken, `${path} accessibility`).toEqual([]);
      await shot(`${theme}-${width}-${path === reviewPath ? 'review' : path === repoPath ? 'repo' : path.replace(/[/?=]/g, '_')}`);
    }
  });

test('an organization is asked for its own AI provider', async () => {
  const share = async () => {
    await page.goto('/admin/settings');
    await page.getByRole('switch', { name: 'Share the models of this server' }).click();
    await page.getByRole('button', { name: 'Save settings' }).click();
    await expect(page.getByText('Settings saved')).toBeVisible();
  };
  await share();
  await page.goto('/app/acme');
  await page.getByRole('link', { name: 'Add a provider and a model' }).click();
  await expect(page).toHaveURL(/\/app\/acme\/settings/);
  await expect(page.getByText('the provider bills you directly')).toBeVisible();
  await shot('needs-provider');
  await page.getByRole('button', { name: 'Add provider' }).click();
  await page.getByLabel('Name').fill('Ours');
  await page.getByLabel('API key').fill('not-a-real-key');
  await page.getByRole('dialog').getByRole('button', { name: 'Add provider' }).click();
  await page.getByRole('button', { name: 'Add model' }).click();
  await page.getByLabel('Model ID').fill('example-model');
  await page.getByRole('dialog').getByRole('button', { name: /^Add/ }).click();
  await expect(page.getByText('Reviews and chat need an AI provider of your own')).toHaveCount(0);
  await page.getByRole('button', { name: 'Delete' }).first().click();
  await page.getByRole('button', { name: 'Delete provider' }).click();
  await expect(page.getByRole('link', { name: 'Add a provider and a model' })).toBeVisible();
  await share();
});

test('a signed-out visitor and another tenant see nothing', async ({ browser }) => {
  const anon = await (await browser.newContext()).newPage();
  await anon.goto('/app/acme');
  await expect(anon).toHaveURL(/\/signin/);
  expect((await anon.request.get('/api/orgs/acme/repos')).status()).toBe(401);
  await anon.getByRole('link', { name: 'Continue with GitHub' }).click();
  await anon.getByRole('button', { name: /teammate/ }).click();
  await anon.goto('/app/acme/repositories');
  await expect(anon.getByRole('row', { name: /acme\/orders/ })).toBeVisible();
  await expect(anon.getByText('acme/vault')).toHaveCount(0);
  // The administration does not even say that it exists.
  expect((await anon.request.get('/api/admin/overview')).status()).toBe(404);
  await anon.context().close();
});

test('disconnecting a repository deletes its reviews', async () => {
  await page.setViewportSize({ width: 1280, height: 860 });
  await page.goto('/app/acme/repositories');
  await page.getByRole('link', { name: 'acme/orders' }).click();
  await page.getByRole('button', { name: 'Disconnect repository' }).click();
  await page.getByRole('button', { name: 'Disconnect and delete data' }).click();
  await expect(page.getByRole('row', { name: /acme\/orders/ })).toContainText('Disconnected');
  await page.goto('/app/acme/reviews');
  await expect(page.getByText('No reviews yet')).toBeVisible();
});

test('no page logged an error', () => { expect(problems).toEqual([]); });
