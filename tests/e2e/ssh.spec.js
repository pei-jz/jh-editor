import { test, expect } from '@playwright/test';

/* SSH connections and the list's size, on tests/e2e/terminal.html: the real dialog and terminals, with a stand-in backend. */
const spawned = (page) => page.evaluate(() => window.calls.filter((c) => c[0] === 'spawn_pty').map((c) => c[1]));
const menu = (page, label) => page.locator('#context-menu .context-menu-item', { hasText: label });
const field = (page, name) => page.locator(`.ssh-form [name="${name}"]`);
const press = (page, name) => page.locator('.ssh-dialog .modal-actions button', { hasText: new RegExp(`^${name}$`) }).click();
const dialog = async (page) => {
    await page.locator('#ssh-terminal-btn').click();
    await menu(page, 'New SSH connection').click();
    await expect(field(page, 'host')).toBeFocused();
};
const listWidth = async (page) => (await page.locator('#terminal-session-list').boundingBox()).width;

test.beforeEach(async ({ page }) => {
    page.on('pageerror', (e) => { throw e; });
    await page.goto('/tests/e2e/terminal.html');
    await page.waitForFunction(() => window.ready);
});

test('a pasted EC2 command and a key make a connection, kept for the menu', async ({ page }) => {
    await dialog(page);
    await page.evaluate(() => {
        const data = new DataTransfer();
        data.setData('text', 'ssh -i "my.pem" ec2-user@web-server-1');
        document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
    });
    await expect(field(page, 'user')).toHaveValue('ec2-user');
    await page.locator('.ssh-browse').click();
    await expect(field(page, 'key')).toHaveValue('C:\\keys\\web.pem');
    await field(page, 'name').fill('Web');
    await page.keyboard.press('Enter');
    await expect(page.locator('#ssh-dialog-overlay')).toHaveCount(0);
    await expect(page.locator('.terminal-list-name')).toHaveText('Web');
    await expect(page.locator('.terminal-list-detail')).toContainText('ec2-user@web-server-1');
    await expect.poll(() => spawned(page)).toEqual([{ id: '1', ssh: {
        host: 'web-server-1', user: 'ec2-user', port: null, key: 'C:\\keys\\web.pem',
        via: 'direct', jump: '', region: '', profile: '',
    } }]);
    await page.locator('#ssh-terminal-btn').click();
    await menu(page, 'Web').click();
    await expect(page.locator('.terminal-list-item')).toHaveCount(2);
});

test('a lost connection keeps its output, and Enter connects again', async ({ page }) => {
    await dialog(page);
    await field(page, 'host').fill('web');
    await press(page, 'Connect');
    await expect.poll(async () => (await spawned(page)).length).toBe(1);
    await page.evaluate(() => { window.say(1, 'Permission denied (publickey).\r\n'); window.exit(1); });
    const rows = page.locator('.terminal-instance .xterm-rows');
    await expect(rows).toContainText('Permission denied');
    await expect(rows).toContainText('Disconnected.');
    await page.evaluate(() => window.terms.hide());
    await page.evaluate(() => window.terms.show());
    await page.waitForTimeout(150); // longer than show() waits to start shells
    await expect(rows).toContainText('Permission denied');
    expect(await spawned(page)).toHaveLength(1);
    await page.evaluate(() => window.terms.restart()); // another folder was opened
    expect(await spawned(page)).toHaveLength(1);
    await page.locator('.terminal-instance').click();
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await spawned(page)).length).toBe(2);
});

test('a key others can read is pointed out and fixed', async ({ page }) => {
    await page.evaluate(() => { window.keyState = 'open'; });
    await dialog(page);
    await page.locator('.ssh-browse').click();
    const note = page.locator('.ssh-key-note');
    await expect(note).toContainText('ssh will refuse it');
    await note.locator('button').click();
    await expect(note).toBeEmpty();
    expect(await page.evaluate(() => window.calls.filter((c) => c[0] === 'ssh_key_protect').map((c) => c[1].path))).toEqual(['C:\\keys\\web.pem']);
});

test('the route decides the fields, and wrong ones are marked', async ({ page }) => {
    await dialog(page);
    await expect(field(page, 'jump')).toBeHidden();
    await field(page, 'via').selectOption('ssm');
    await expect(field(page, 'region')).toBeVisible();
    await field(page, 'via').selectOption('jump');
    await expect(field(page, 'region')).toBeHidden();
    await field(page, 'host').fill('10.0.1.5');
    await press(page, 'Connect');
    await expect(field(page, 'jump')).toHaveAttribute('aria-invalid', 'true');
    await expect(field(page, 'jump')).toBeFocused();
    await field(page, 'jump').fill('ec2-user@bastion');
    await press(page, 'Connect');
    await expect.poll(async () => (await spawned(page))[0]?.ssh.jump).toBe('ec2-user@bastion');
});

test('connections can be edited and deleted', async ({ page }) => {
    await dialog(page);
    await field(page, 'host').fill('web');
    await press(page, 'Save');
    await expect(page.locator('.ssh-list button[aria-current="true"]')).toHaveText('web');
    await field(page, 'name').fill('Renamed');
    await press(page, 'Save');
    await page.keyboard.press('Escape');
    await page.locator('#ssh-terminal-btn').click();
    await menu(page, 'Edit SSH connections').click();
    await expect(field(page, 'name')).toHaveValue('Renamed');
    await press(page, 'Delete');
    await page.keyboard.press('Escape'); // the question, not the dialog
    await expect(page.locator('.ssh-list button')).toHaveCount(2);
    await press(page, 'Delete');
    await page.locator('.app-dialog-actions button.primary, .app-dialog-actions button.danger').first().click();
    await expect(page.locator('.ssh-list button')).toHaveCount(1);
    expect(await spawned(page)).toEqual([]);
});

test('the list can be widened, reset, and hidden with the terminal taking its room', async ({ page }) => {
    await page.locator('#new-terminal-btn').click();
    const host = page.locator('.terminal-instance');
    const before = await listWidth(page);
    const edge = await page.locator('.terminal-list-edge').boundingBox();
    await page.mouse.move(edge.x + 3, edge.y + 50);
    await page.mouse.down();
    await page.mouse.move(edge.x - 97, edge.y + 50, { steps: 4 });
    await page.mouse.up();
    expect(Math.abs(await listWidth(page) - before - 100)).toBeLessThan(2);
    const narrow = (await host.boundingBox()).width;
    await page.locator('.terminal-list-btn.is-hide').click();
    await expect(page.locator('#terminal-session-list')).toBeHidden();
    expect((await host.boundingBox()).width).toBeGreaterThan(narrow + before);
    await page.reload();
    await page.waitForFunction(() => window.ready);
    await expect(page.locator('#terminal-session-list')).toBeHidden(); // kept
    await page.locator('#terminal-list-btn').click();
    expect(Math.abs(await listWidth(page) - before - 100)).toBeLessThan(2);
    await page.locator('.terminal-list-edge').dblclick();
    expect(await listWidth(page)).toBe(before);
});

test('docked on the right, the same edge sets the height', async ({ page }) => {
    await page.evaluate(() => document.getElementById('terminal-panel').classList.add('dock-right'));
    const list = page.locator('#terminal-session-list');
    const before = (await list.boundingBox()).height;
    const edge = await page.locator('.terminal-list-edge').boundingBox();
    await page.mouse.move(edge.x + 50, edge.y + 3);
    await page.mouse.down();
    await page.mouse.move(edge.x + 50, edge.y - 97, { steps: 4 });
    await page.mouse.up();
    expect((await list.boundingBox()).height).toBeGreaterThan(before + 50);
});

test('a password typed in the dialog answers ssh once, and is not kept', async ({ page }) => {
    const typed = () => page.evaluate(() => window.calls.filter((c) => c[0] === 'write_to_pty').map((c) => c[1].data));
    await dialog(page);
    await page.locator('.ssh-browse').click();
    await expect(field(page, 'password')).toBeHidden();
    await field(page, 'key').fill('');
    await field(page, 'host').fill('web');
    await field(page, 'user').fill('root');
    await expect(field(page, 'password')).toHaveAttribute('type', 'password');
    await field(page, 'password').fill('test-pass');
    await press(page, 'Connect');
    await expect.poll(async () => (await spawned(page)).length).toBe(1);
    expect(await typed()).toEqual([]);
    await page.evaluate(() => window.say(1, "root@web's password: "));
    await expect.poll(typed).toEqual(['test-pass\r']);
    await page.evaluate(() => window.say(1, "\r\nPermission denied, please try again.\r\nroot@web's password: "));
    await page.waitForTimeout(100);
    expect(await typed()).toHaveLength(1);
    await page.evaluate(() => window.exit(1)); // connecting again answers again
    await page.locator('.terminal-instance').click();
    await page.keyboard.press('Enter');
    await expect.poll(async () => (await spawned(page)).length).toBe(2);
    await page.evaluate(() => window.say(1, "root@web's password: "));
    await expect.poll(typed).toHaveLength(2);
    expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain('test-pass');
    expect(JSON.stringify(await spawned(page))).not.toContain('test-pass');
});
