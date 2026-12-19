import { test, expect } from '@playwright/test';

// Real-behaviour E2E tests. These drive the actual DOM through the same event
// handlers the app wires up in App.js, rather than injecting fake DOM or a
// (nonexistent) window.__TEST_MODE__ flag. Anything that needs the Tauri
// backend (folder pickers, filesystem, terminal PTY) is out of scope here and
// covered at the unit level; these tests verify the UI wiring that runs in a
// plain browser.

test.describe('JHEditor E2E', () => {
  test('welcome screen is shown on startup', async ({ page }) => {
    await page.goto('/');

    const welcomeScreen = page.locator('#welcome-screen');
    await expect(welcomeScreen).toBeVisible();
    await expect(page.locator('#welcome-screen h1')).toHaveText('J.H Editor');
    await expect(page.locator('#welcome-open-folder-btn')).toBeVisible();
  });

  test('settings tab opens and switching theme applies it to the document', async ({ page }) => {
    await page.goto('/');

    await page.locator('#settings-btn').click();
    await expect(page.locator('.settings-content')).toBeVisible();

    const themeSelector = page.locator('#theme-selector');
    await expect(themeSelector).toBeVisible();

    // Apply a non-default theme through the real handlers: the family, then
    // the mode, which is a row of buttons.
    const modeButton = (mode) => page.locator(`#theme-mode-switch button[data-mode="${mode}"]`);
    await modeButton('dark').click();
    await expect(modeButton('dark')).toHaveAttribute('aria-checked', 'true');
    await themeSelector.selectOption('nord');
    await expect(page.locator('body')).toHaveClass(/theme-nord(\s|$)/);
    await modeButton('light').click();
    await expect(page.locator('body')).toHaveClass(/theme-nord-light/);

    // Back to the standard light: applyTheme removes every theme-* class.
    await themeSelector.selectOption('standard');
    await expect(page.locator('body')).not.toHaveClass(/theme-(nord|dark|latte|sumi-e)/);
  });

  test('language selector switches the UI chrome to Japanese', async ({ page }) => {
    await page.goto('/');

    await page.locator('#settings-btn').click();
    await expect(page.locator('.settings-content')).toBeVisible();

    const langSelector = page.locator('#language-selector');
    await expect(langSelector).toBeVisible();
    await langSelector.selectOption('ja');

    // Static chrome is localised through data-i18n.
    await expect(page.locator('[data-i18n="Settings"]').first()).toHaveText('設定');
    await expect(page.locator('#welcome-open-folder-btn')).toHaveText('フォルダーを開く');

    // Back to English for a clean state.
    await langSelector.selectOption('en');
    await expect(page.locator('#welcome-open-folder-btn')).toHaveText('Open Folder');
  });

  test('new-file button opens the New File modal', async ({ page }) => {
    await page.goto('/');

    // The New File button only exists inside the (initially hidden) main
    // layout, but the handler is wired regardless; force the layout visible the
    // same way selecting a workspace does.
    await page.evaluate(() => {
      document.getElementById('welcome-screen').style.display = 'none';
      document.getElementById('main-layout').style.display = 'flex';
    });

    const newTabBtn = page.locator('#new-tab-btn');
    await expect(newTabBtn).toBeVisible();
    await newTabBtn.click();

    // createNewFileAction → NewFileModal.show renders the #new-file-overlay.
    await expect(page.locator('#new-file-overlay')).toBeVisible();
  });

  test('commands button opens the command palette, which runs what it lists', async ({ page }) => {
    await page.goto('/');

    // The Commands button lives in the status bar of the hidden main layout;
    // make it visible before interacting.
    await page.evaluate(() => {
      document.getElementById('welcome-screen').style.display = 'none';
      document.getElementById('main-layout').style.display = 'flex';
    });

    const commandsBtn = page.locator('#status-commands');
    await expect(commandsBtn).toBeVisible();
    await commandsBtn.click();

    const palette = page.locator('.cmdp-overlay.is-open');
    await expect(palette).toBeVisible();
    await expect(page.locator('.cmdp-item').first()).toBeVisible();

    // Typing initials is how a palette is actually driven.
    await page.locator('.cmdp-input').fill('>tgp'); // without > it looks for files
    await expect(page.locator('.cmdp-item').first().locator('.cmdp-item-label'))
      .toHaveText('Toggle Git Panel');

    // Enter runs the highlighted row. The shortcut guide is a command like any
    // other now, which is how it stays reachable from here.
    await page.locator('.cmdp-input').fill('>shortcut guide');
    await page.keyboard.press('Enter');
    await expect(palette).toBeHidden();
    await expect(page.locator('#shortcut-guide-overlay')).toBeVisible();
    await expect(page.locator('#shortcut-list li').first()).toBeVisible();
  });

  test('the palette closes on Escape without running anything', async ({ page }) => {
    await page.goto('/');
    await page.evaluate(() => {
      document.getElementById('welcome-screen').style.display = 'none';
      document.getElementById('main-layout').style.display = 'flex';
    });

    await page.locator('#status-commands').click();
    await expect(page.locator('.cmdp-overlay.is-open')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('.cmdp-overlay.is-open')).toBeHidden();
    await expect(page.locator('#shortcut-guide-overlay')).toBeHidden();
  });
});
