import { expect, test, type Page } from '@playwright/test';
const errors = new WeakMap<Page, string[]>();
test.beforeEach(async ({ page }) => {
  const messages: string[] = [];
  errors.set(page, messages);
  page.on('pageerror', error => messages.push(error.message));
  page.on('console', message => { if (message.type() === 'error') messages.push(message.text()); });
  await page.clock.install();
  await page.goto('/e2e/autosave/index.html');
  await expect(page).toHaveTitle('Autosave regression fixture');
  await expect(page.getByRole('textbox', { name: 'Notes', exact: true })).toBeVisible();
});
test.afterEach(async ({ page }) => {
  await expect(page.locator('vite-error-overlay')).toHaveCount(0);
  expect(errors.get(page)).toEqual([]);
});
const notes = (page: Page) => page.getByRole('textbox', { name: 'Notes', exact: true });
const requests = (page: Page) => page.getByTestId('request');

test('notes serialize writes, coalesce edits, and keep the latest text after an old failure', async ({ page }) => {
  await notes(page).fill('old');
  await page.clock.fastForward(650);
  await expect(requests(page)).toHaveCount(1);
  await notes(page).fill('middle');
  await page.clock.fastForward(650);
  await notes(page).fill('latest');
  await page.clock.fastForward(650);
  await expect(requests(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Fail', exact: true }).click();
  await expect(requests(page)).toHaveCount(1);
  await expect(requests(page)).toContainText('latest');
  await page.getByRole('button', { name: 'Complete', exact: true }).click();
  await expect(requests(page)).toHaveCount(0);
  await expect(notes(page)).toHaveValue('latest');
  await expect(page.getByTestId('saved')).toHaveText('{"buffer:a":"latest"}');
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.screenshot({ path: '/tmp/pulsete-autosave.png' });
});

test('scope changes flush the old editor with its own callback and retain pending text on return', async ({ page }) => {
  await notes(page).fill('conversation notes');
  await page.getByRole('button', { name: 'Server', exact: true }).click();
  await expect(notes(page)).toHaveValue('');
  await expect(requests(page)).toContainText('buffer:a: "conversation notes"');
  await notes(page).fill('server notes');
  await page.clock.fastForward(650);
  await expect(requests(page)).toHaveCount(2);
  await page.getByRole('button', { name: 'Conversation', exact: true }).click();
  await expect(notes(page)).toHaveValue('conversation notes');
  await requests(page).filter({ hasText: 'network:a' }).getByRole('button', { name: 'Complete' }).click();
  await expect(notes(page)).toHaveValue('conversation notes');
  await requests(page).getByRole('button', { name: 'Complete' }).click();
  await expect(page.getByTestId('saved')).toContainText('"network:a":"server notes"');
  await expect(page.getByTestId('saved')).toContainText('"buffer:a":"conversation notes"');
});

test('unmount and reopen preserve write ordering, including clearing notes', async ({ page }) => {
  await notes(page).fill('old');
  await page.clock.fastForward(650);
  await notes(page).fill('pending');
  await page.getByRole('button', { name: 'Toggle editor' }).click();
  await page.getByRole('button', { name: 'Toggle editor' }).click();
  await expect(notes(page)).toHaveValue('pending');
  await notes(page).fill('');
  await page.clock.fastForward(650);
  await expect(requests(page)).toHaveCount(1);
  await requests(page).getByRole('button', { name: 'Complete' }).click();
  await expect(requests(page)).toHaveCount(1);
  await expect(requests(page)).toContainText('buffer:a: ""');
  await expect(notes(page)).toHaveValue('');
  await requests(page).getByRole('button', { name: 'Complete' }).click();
  await expect(page.getByTestId('saved')).toHaveText('{"buffer:a":""}');
});

test('failed notes stay editable and a new edit saves without an automatic retry', async ({ page }) => {
  await notes(page).fill('failed');
  await page.clock.fastForward(650);
  await page.getByRole('button', { name: 'Fail', exact: true }).click();
  await expect(page.getByText('Save failed', { exact: true })).toBeVisible();
  await page.clock.fastForward(5000);
  await expect(requests(page)).toHaveCount(0);
  await notes(page).fill('fixed');
  await page.clock.fastForward(650);
  await expect(requests(page)).toHaveCount(1);
  await page.getByRole('button', { name: 'Complete', exact: true }).click();
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
});

test('DM notes render Markdown while typing and autosave the formatted document', async ({ page }) => {
  await page.goto('/e2e/autosave/index.html?markdown');
  const editor = notes(page);
  await expect(editor.getByRole('heading', { name: 'Existing' })).toBeVisible();
  await expect(editor.getByRole('listitem')).toHaveCount(2);
  await editor.getByRole('listitem').last().click();
  await editor.press('End');
  await editor.press('Enter');
  await editor.pressSequentially('**New item**');
  await expect(editor.getByRole('listitem').last().locator('strong')).toHaveText('New item');
  await editor.press('Enter');
  await editor.press('Enter');
  await editor.pressSequentially('## New heading');
  await expect(editor.getByRole('heading', { level: 2, name: 'New heading' })).toBeVisible();
  await page.clock.fastForward(650);
  await expect(requests(page)).toContainText('- **New item**');
  await expect(requests(page)).toContainText('## New heading');
  await page.getByRole('button', { name: 'Complete', exact: true }).click();
  await expect(requests(page)).toHaveCount(0);
  await expect(page.getByText('Saved', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Toggle editor' }).click();
  await page.getByRole('button', { name: 'Toggle editor' }).click();
  await expect(editor.getByRole('listitem').last().locator('strong')).toHaveText('New item');
  await expect(page.getByRole('button', { name: /^(Edit notes|Done)$/ })).toHaveCount(0);
  await page.screenshot({ path: '/tmp/pulsete-markdown-notes.png' });

  await editor.press('Control+a');
  await editor.press('Backspace');
  await page.clock.fastForward(650);
  await expect(requests(page)).toContainText('buffer:a: ""');
});

test('server notes render Markdown and save an emoji selected with the keyboard', async ({ page }) => {
  await page.goto('/e2e/autosave/index.html?serverMarkdown');
  const editor = notes(page);
  await expect(editor.getByRole('heading', { name: 'Existing' })).toBeVisible();
  await expect(editor.getByRole('listitem')).toHaveCount(2);
  await editor.getByRole('heading', { name: 'Existing' }).click();
  await editor.press('End');
  await editor.pressSequentially(' :');
  const picker = page.getByRole('listbox', { name: 'Emoji suggestions' });
  await expect(picker).toBeVisible();
  await editor.pressSequentially('thumb');
  await expect(picker.getByRole('option').first()).toContainText(':thumbsup:');
  await editor.press('ArrowDown');
  const selected = picker.getByRole('option', { selected: true });
  await expect(selected).toContainText(':thumbsdown:');
  await page.screenshot({ path: '/tmp/pulsete-server-note-emoji.png' });
  await editor.press('ArrowUp');
  await editor.press('Enter');
  await expect(picker).toHaveCount(0);
  await expect(editor.getByRole('heading')).toHaveText('Existing 👍');
  await editor.press('Enter');
  await editor.pressSequentially('**Bold note**');
  await expect(editor.locator('strong')).toHaveText('Bold note');
  await page.clock.fastForward(650);
  await expect(requests(page)).toContainText('network:a: "# Existing 👍');
  await expect(requests(page)).toContainText('**Bold note**');
  await page.getByRole('button', { name: 'Complete', exact: true }).click();
  await page.getByRole('button', { name: 'Toggle editor' }).click();
  await page.getByRole('button', { name: 'Toggle editor' }).click();
  await expect(editor.getByRole('heading')).toHaveText('Existing 👍');
  await expect(editor.locator('strong')).toHaveText('Bold note');
});

test('DM notes insert an emoji by click and let Escape keep the typed text', async ({ page }) => {
  await page.goto('/e2e/autosave/index.html?markdown&empty');
  const editor = notes(page);
  const picker = page.getByRole('listbox', { name: 'Emoji suggestions' });
  await editor.pressSequentially(':heart');
  await picker.getByRole('option').filter({ hasText: /:heart:$/ }).click();
  await expect(editor).toHaveText('❤️');
  await expect(editor).toBeFocused();
  await editor.pressSequentially(' :smile');
  await expect(picker.getByRole('option').first()).toContainText(':smile:');
  await editor.press('Escape');
  await expect(picker).toHaveCount(0);
  await editor.pressSequentially('y');
  await expect(picker).toHaveCount(0);
  await expect(editor).toHaveText('❤️ :smiley');
  await editor.pressSequentially(' :wave');
  await expect(picker).toBeVisible();
  await editor.press('Tab');
  await expect(picker).toHaveCount(0);
});

test('DM notes fill the remaining sidebar height with pins open or closed', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.goto('/e2e/autosave/index.html?markdown&empty');
  const editor = notes(page);
  await expect(editor).toBeVisible();
  const notesSection = page.locator('details').filter({ has: editor });
  const sidebar = page.getByRole('complementary', { name: 'Conversation context' });
  const summary = page.locator('summary').filter({ hasText: 'Pinned messages' });
  const pinsSection = page.locator('details').filter({ has: summary });
  const expectSidebarFilled = async () => {
    const bottomPadding = await sidebar.evaluate(element => parseFloat(getComputedStyle(element).paddingBottom));
    const sidebarBounds = (await sidebar.boundingBox())!;
    await expect.poll(async () => {
      const pins = (await pinsSection.boundingBox())!;
      return pins.y + pins.height;
    }).toBeCloseTo(sidebarBounds.y + sidebarBounds.height - bottomPadding);
  };

  await expect(page.getByText('A saved message')).toBeVisible();
  await expectSidebarFilled();
  const notesHeightWithPin = (await notesSection.boundingBox())!.height;
  await editor.fill('A short note');
  await page.clock.fastForward(650);
  await page.getByRole('button', { name: 'Complete', exact: true }).click();
  await page.clock.fastForward(2100);
  expect((await notesSection.boundingBox())!.height).toBe(notesHeightWithPin);

  await page.getByRole('button', { name: 'Unpin message' }).click();
  await expect(summary).toContainText('0');
  const emptyHint = page.getByText('Keep useful messages here.', { exact: false });
  await expect(emptyHint).toBeHidden();
  await expectSidebarFilled();
  const notesHeightWithoutPins = (await notesSection.boundingBox())!.height;
  expect(notesHeightWithoutPins).toBeGreaterThan(notesHeightWithPin);
  await summary.click();
  await expect(emptyHint).toBeVisible();
  await expectSidebarFilled();
  expect((await notesSection.boundingBox())!.height).toBeLessThan(notesHeightWithoutPins);
  const pinsTop = (await summary.boundingBox())!.y;
  await editor.fill('Line of notes\n'.repeat(100));
  await editor.press('Control+End');
  expect((await summary.boundingBox())!.y).toBe(pinsTop);
  await expect(emptyHint).toBeInViewport();
  await summary.click();
  await expect(emptyHint).toBeHidden();
  await expectSidebarFilled();
  expect((await notesSection.boundingBox())!.height).toBe(notesHeightWithoutPins);
  await expect(summary).toBeInViewport();
});
