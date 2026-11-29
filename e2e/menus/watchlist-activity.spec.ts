import { expect, test } from '@playwright/test';

test('watchlist bars show observed frequency and open the selected activity view', async ({ page }) => {
  await page.route('**/api/friends/online-percentages', route => route.fulfill({
    json: { Mira: 90, Alex: 52, Jules: 10, Ren: null },
  }));
  await page.route('**/api/friends/Alex/activity', route => route.fulfill({
    json: { since: 0, until: 1, intervals: [], networks: [] },
  }));
  await page.goto('/e2e/menus/index.html?watchlist');
  for (const [nick, bars] of [['Mira', 3], ['Alex', 2], ['Jules', 1], ['Ren', 0]] as const) {
    const button = page.getByRole('button', { name: `Activity for ${nick}` });
    await expect(button.locator('rect[fill="currentColor"]')).toHaveCount(bars);
    await expect(button.locator('rect[fill="none"]')).toHaveCount(3 - bars);
  }
  const alex = page.getByRole('button', { name: 'Activity for Alex' });
  await alex.hover();
  await expect(page.getByRole('tooltip')).toContainText('Online 52% of observed time');
  await alex.click();
  await expect(page.getByRole('dialog', { name: 'Alex' })).toBeVisible();
  await page.getByRole('button', { name: 'Close activity' }).click();
  await page.getByRole('button', { name: 'Activity for Ren' }).focus();
  await expect(page.getByRole('tooltip')).toContainText('Needs 24 observed hours');
});
