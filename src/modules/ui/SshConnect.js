/**
 * SshConnect.js — the SSH button of the terminal: its menu of saved
 * connections, and the dialog that adds, edits and opens them.
 *
 * A connection runs in an ordinary terminal (TerminalManager), with the
 * system's ssh in place of a shell. `terminals` is the TerminalManager.
 */
import { invoke } from '@tauri-apps/api/core';
import { open } from '@tauri-apps/plugin-dialog';
import { t } from '../utils/I18n.js';
import {
    CLOUD_USERS, EMPTY_HOST, hostLabel, hostProblems, loadHosts, parseSshCommand, removeHost, saveHost, sshShellId,
} from '../utils/SshHosts.js';
import { showConfirm } from './Dialog.js';
import { focusModal, installModalKeys } from './ModalKeys.js';
import { Toast } from './Toast.js';

export function sshMenu(terminals) {
    const hosts = loadHosts();
    return [
        ...hosts.map((h) => ({ icon: 'server', label: hostLabel(h), action: () => connect(terminals, h) })),
        ...(hosts.length ? [{ type: 'separator' }] : []),
        { icon: 'plus', label: t('New SSH connection...'), action: () => openSshDialog(terminals) },
        ...(hosts.length ? [{ icon: 'pencil', label: t('Edit SSH connections...'), action: () => openSshDialog(terminals, hosts[0].id) }] : []),
    ];
}

async function connect(terminals, host, password = '') {
    if (!terminals.isOpen) await terminals.show();
    if (!await terminals.createSession(sshShellId(host.id), null, password)) terminals.sayFull();
}

const KEY_NOTES = {
    missing: () => t('The key file was not found.'),
    open: () => t('Other users of this PC can read this key, so ssh will refuse it.'),
    ppk: () => t('This is a PuTTY key (.ppk). Convert it to OpenSSH format with PuTTYgen first.'),
    'not-a-key': () => t('This file is not a private key ssh can use.'),
};

const el = (tag, cls, text) => {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text) e.textContent = text;
    return e;
};

/** @param {object} terminals @param {string} [editId] The saved connection to start on. */
export function openSshDialog(terminals, editId = null) {
    document.getElementById('ssh-dialog-overlay')?.remove();
    const overlay = el('div');
    overlay.id = 'ssh-dialog-overlay';
    const box = el('div', 'ssh-dialog');
    box.setAttribute('role', 'dialog');
    box.setAttribute('aria-modal', 'true');
    box.setAttribute('aria-label', t('SSH connection'));
    const list = el('div', 'ssh-list');
    const form = el('form', 'ssh-form');
    form.noValidate = true;
    form.autocomplete = 'off';

    let id = null;
    let asking = false;
    const inputs = {};
    const rows = {};
    const field = (name, label, { hint = '', note = '', input = el('input') } = {}) => {
        const row = el('label', 'ssh-row');
        row.append(el('span', 'ssh-label', label), input);
        if (hint) input.placeholder = hint;
        if (note) row.append(el('span', 'ssh-note', note));
        input.name = name;
        input.spellcheck = false;
        input.addEventListener('input', () => input.removeAttribute('aria-invalid'));
        inputs[name] = input;
        rows[name] = row;
        form.append(row);
        return input;
    };

    const via = el('select');
    for (const [value, label] of [
        ['direct', t('Directly')], ['jump', t('Through a bastion host')], ['ssm', t('AWS Session Manager (no open port)')],
    ]) via.append(new Option(label, value));

    field('host', t('Host'), {
        hint: 'ec2-192-0-2-1.compute.amazonaws.com',
        note: t('You can paste the whole ssh command from the EC2 console here.'),
    });
    const user = field('user', t('User'), { hint: 'ec2-user' });
    const users = el('datalist');
    users.id = 'ssh-cloud-users';
    for (const u of CLOUD_USERS) users.append(new Option(u));
    form.append(users);
    user.setAttribute('list', users.id);
    field('port', t('Port'), { hint: '22' }).inputMode = 'numeric';

    const key = field('key', t('Private key file (.pem)'), { hint: t('Leave empty to use a password') });
    const browse = el('button', 'ssh-browse', t('Browse…'));
    browse.type = 'button';
    const keyNote = el('div', 'ssh-key-note');
    keyNote.setAttribute('role', 'status');
    const pair = el('span', 'ssh-pair');
    key.replaceWith(pair);
    pair.append(key, browse);
    rows.key.after(keyNote);

    const password = field('password', t('Password'), { hint: t('Not saved. If empty, the terminal asks') });
    password.type = 'password';
    password.autocomplete = 'new-password';

    field('via', t('Route'), { input: via });
    field('jump', t('Bastion host'), { hint: 'ec2-user@bastion:22', note: t('The same key is used for the bastion host.') });
    field('region', t('AWS region'), { hint: 'ap-northeast-1', note: t('Needs the AWS CLI and its Session Manager plugin. Enter the instance ID (i-...) as the host.') });
    field('profile', t('AWS profile'), { hint: 'default' });
    field('name', t('Name in the list'), { hint: t('Same as the host') });

    const message = el('div', 'ssh-message');
    message.setAttribute('role', 'alert');
    const actions = el('div', 'modal-actions');
    const button = (label, action, cls = '') => {
        const b = el('button', cls, label);
        b.type = 'button';
        b.onclick = action;
        actions.append(b);
        return b;
    };
    const remove = button(t('Delete'), () => removeCurrent(), 'ssh-delete');
    button(t('Cancel'), () => close());
    button(t('Save'), () => { if (save()) select(id); });
    button(t('Connect'), () => submit(), 'primary');

    const read = () => Object.fromEntries(Object.keys(EMPTY_HOST).map((k) => [k, inputs[k].value]));
    const fill = (values) => {
        for (const [k, v] of Object.entries(values)) if (inputs[k]) { inputs[k].value = v; inputs[k].removeAttribute('aria-invalid'); }
        // With a key there is nothing to send it to.
        rows.password.hidden = !!key.value.trim();
        rows.jump.hidden = via.value !== 'jump';
        rows.region.hidden = rows.profile.hidden = via.value !== 'ssm';
        checkKey();
    };

    let asked = 0;
    async function checkKey() {
        const path = key.value.trim();
        const turn = ++asked;
        keyNote.replaceChildren();
        if (!path) return;
        let state = 'ok';
        try { state = await invoke('ssh_key_state', { path }); } catch (_) { /* ssh will say it itself */ }
        if (turn !== asked || !KEY_NOTES[state]) return;
        keyNote.append(KEY_NOTES[state]());
        if (state !== 'open') return;
        const fix = el('button', '', t('Allow only me to read it'));
        fix.type = 'button';
        fix.onclick = async () => {
            try {
                await invoke('ssh_key_protect', { path });
                Toast.info(t('Only you can read the key file now.'));
            } catch (e) {
                Toast.error(t('Could not change who can read the key: {error}', { error: String(e) }));
            }
            checkKey();
        };
        keyNote.append(fix);
    }

    function select(next) {
        const host = loadHosts().find((h) => h.id === next) || null;
        id = host?.id || null;
        message.textContent = '';
        remove.hidden = !id;
        fill({ ...EMPTY_HOST, ...host, password: '' });
        list.replaceChildren(...[null, ...loadHosts()].map((h) => {
            const b = el('button', h ? '' : 'ssh-new', h ? hostLabel(h) : t('+ New connection'));
            b.type = 'button';
            b.setAttribute('aria-current', String((h?.id || null) === id));
            b.onclick = () => select(h?.id);
            return b;
        }));
    }

    function save() {
        const bad = hostProblems(read());
        for (const k of Object.keys(inputs)) inputs[k].toggleAttribute('aria-invalid', false);
        if (bad.length) {
            bad.forEach((k) => inputs[k].setAttribute('aria-invalid', 'true'));
            message.textContent = t('Check the marked fields.');
            inputs[bad[0]].focus();
            return null;
        }
        try {
            const kept = saveHost({ ...read(), id });
            id = kept.id;
            return kept;
        } catch (_) {
            message.textContent = t('The connection could not be saved.');
            return null;
        }
    }

    function submit() {
        const host = save();
        if (!host) return;
        close();
        connect(terminals, host, host.key ? '' : password.value);
    }

    async function removeCurrent() {
        const host = loadHosts().find((h) => h.id === id);
        if (!host) return;
        asking = true;
        const yes = await showConfirm(t('Delete the connection "{name}"? The server and the key file are not touched.', { name: hostLabel(host) }));
        asking = false;
        if (!yes) return;
        removeHost(id);
        select(null);
    }

    const before = document.activeElement;
    const offKeys = installModalKeys(box, {
        onCancel: () => close(), onDefault: () => submit(),
        shouldIgnore: () => asking, // the question on top has the keys
    });
    function close() {
        offKeys?.();
        overlay.remove();
        before?.focus?.();
    }

    inputs.host.addEventListener('paste', (e) => {
        const found = parseSshCommand(e.clipboardData?.getData('text') || '');
        if (!found) return;
        e.preventDefault();
        fill(found);
    });
    key.addEventListener('input', () => { rows.password.hidden = !!key.value.trim(); });
    key.addEventListener('change', checkKey);
    via.addEventListener('change', () => fill({}));
    browse.onclick = async () => {
        const picked = await open({ multiple: false, title: t('Private key file (.pem)') });
        if (typeof picked === 'string') fill({ key: picked });
    };
    form.addEventListener('submit', (e) => { e.preventDefault(); submit(); });
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) close(); });

    form.append(message);
    const main = el('div', 'ssh-main');
    main.append(list, form);
    box.append(el('h3', '', t('SSH connection')), main, actions);
    overlay.append(box);
    document.body.append(overlay);
    select(editId);
    focusModal(box, inputs.host);
}
