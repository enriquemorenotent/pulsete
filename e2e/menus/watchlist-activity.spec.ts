import { expect, test } from '@playwright/test';

test('watchlist bars show observed frequency and open the selected activity view', async ({ page }) => {
  await page.route('**/api/friends/online-percentages', route => route.fulfill({
    json: { Mira: 25, Alex: 10, Jules: 0.03, Ren: null, Bea: 0 },
  }));
  await page.route('**/api/friends/Alex/activity', route => route.fulfill({
    json: { since: 0, until: 1, intervals: [], networks: [] },
  }));
  await page.goto('/e2e/menus/index.html?watchlist');
  for (const [nick, bars] of [['Mira', 3], ['Alex', 2], ['Jules', 1], ['Bea', 0]] as const) {
    const button = page.getByRole('button', { name: `Activity for ${nick}` });
    await expect(button.locator('rect[fill="currentColor"]')).toHaveCount(bars);
    await expect(button.locator('rect[fill="none"]')).toHaveCount(3 - bars);
  }
  for (const [nick, tone] of [['Mira', 'text-emerald-400'], ['Alex', 'text-yellow-400'], ['Jules', 'text-orange-400']]) {
    const filledBar = page.getByRole('button', { name: `Activity for ${nick}` }).locator('rect[fill="currentColor"]').first();
    await expect(filledBar).toHaveClass(tone);
  }
  await expect(page.getByRole('button', { name: 'Activity for Ren' })).toHaveText('—');
  await page.getByRole('button', { name: 'Activity for Jules' }).focus();
  await expect(page.getByRole('tooltip')).toContainText('Online less than 1% of observed time');
  await page.getByRole('button', { name: 'Activity for Bea' }).focus();
  await expect(page.getByRole('tooltip')).toContainText('Online 0% of observed time');
  const alex = page.getByRole('button', { name: 'Activity for Alex' });
  await alex.hover();
  await expect(page.getByRole('tooltip')).toContainText('Online 10% of observed time');
  await alex.click();
  await expect(page.getByRole('dialog', { name: 'Alex' })).toBeVisible();
  await page.getByRole('button', { name: 'Close activity' }).click();
  await page.getByRole('button', { name: 'Activity for Ren' }).focus();
  await expect(page.getByRole('tooltip')).toContainText('Needs 24 observed hours');
});

test('watchlist shows the observed duration on hover and keyboard focus', async ({ page }) => {
  await page.route('**/api/friends/online-percentages', route => route.fulfill({ json: {} }));
  await page.goto('/e2e/menus/index.html?watchlist');
  const mira = page.getByRole('button', { name: 'Open Mira (online)' });
  const tooltip = page.getByRole('tooltip');
  await mira.hover();
  await expect(tooltip).toHaveText('Seen online for 2h 15m');
  await page.getByRole('button', { name: 'Open Alex (offline)' }).hover();
  await expect(tooltip).toHaveCount(0);
  await mira.focus();
  await expect(tooltip).toHaveText('Seen online for 2h 15m');
});
