import { expect, test } from '@playwright/test';

test('conversation rows keep unread counts visible and close from the context menu', async ({ page }) => {
  await page.goto('/e2e/menus/index.html?buffer-menu');
  const row = page.getByRole('button', { name: 'Open #help (unread)', exact: true, includeHidden: true });
  const count = row.getByText('12', { exact: true });
  const menu = page.getByRole('menu', { name: 'Actions for #help' });
  const close = menu.getByRole('menuitem', { name: 'Close', exact: true });
  const output = page.locator('output');

  await row.hover();
  await expect(count).toBeVisible();
  const badgeBounds = await count.boundingBox();
  const labelBounds = await row.getByText('help', { exact: true }).boundingBox();
  expect(badgeBounds!.x + badgeBounds!.width).toBeLessThan(labelBounds!.x);
  await row.click({ button: 'right' });
  await expect(close).toBeVisible();
  await expect(count).toBeVisible();
  await expect(output).toContainText('action=none');
  await close.click();
  await expect(output).toContainText('action=close #help');

  await row.click();
  await expect(output).toContainText('action=open #help');
  await row.focus();
  await expect(count).toBeVisible();
  await row.press('Shift+F10');
  await expect(close).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(menu).toHaveCount(0);
  await expect(row).toBeFocused();
  await expect(output).toContainText('jumps=0; palette=0; action=open #help');

  await row.press('Shift+F10');
  await page.keyboard.press('ArrowDown');
  await expect(close).toBeFocused();
  await page.keyboard.press('Enter');
  await expect(output).toContainText('action=close #help');
  await expect(page.locator('vite-error-overlay')).toHaveCount(0);
});

for (const target of ['#help', 'Alice']) {
  test(`closes ${target} from its row with mouse or keyboard`, async ({ page }) => {
    await page.goto('/e2e/menus/index.html?buffer-menu');
    const row = page.getByRole('button', { name: `Open ${target} (unread)`, exact: true });
    const close = page.getByRole('button', { name: `Close ${target}`, exact: true });
    const output = page.locator('output');

    await expect(close).toBeHidden();
    await row.hover();
    await expect(row.getByText('12')).toBeVisible();
    await close.click();
    await expect(output).toContainText(`action=close ${target}`);

    await row.click();
    await expect(output).toContainText(`action=open ${target}`);
    await page.getByRole('heading', { name: 'Menu regression fixture' }).hover();
    await expect(close).toBeVisible();
    await row.press('Tab');
    await expect(close).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(output).toContainText(`action=close ${target}`);
  });
}
