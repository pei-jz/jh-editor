/**
 * SshHosts.js — the saved SSH connections, and what a connection is made of.
 *
 * Only where to connect and which key file to use is kept (localStorage).
 * A password typed in the dialog is never part of it (SshPassword.js).
 * src-tauri/src/commands/ssh.rs checks every value again before it runs ssh.
 */
const KEY = 'ssh_hosts';

/** The login names of the usual cloud images, offered as suggestions. */
export const CLOUD_USERS = ['ec2-user', 'ubuntu', 'admin', 'azureuser', 'opc', 'root'];

export const EMPTY_HOST = {
    name: '', host: '', user: '', port: '', key: '', via: 'direct', jump: '', region: '', profile: '',
};

const HOST = /^[a-z0-9._:][a-z0-9._:-]*$/i;
const USER = /^[a-z0-9._@+][a-z0-9._@+-]*$/i;
const JUMP = /^(?:[a-z0-9._@+][a-z0-9._@+-]*@)?[a-z0-9._][a-z0-9._-]*(?::(\d{1,5}))?$/i;
const isPort = (v) => /^\d{1,5}$/.test(v) && +v > 0 && +v < 65536;

export function loadHosts() {
    try {
        const list = JSON.parse(localStorage.getItem(KEY));
        return Array.isArray(list) ? list.filter((h) => h && h.id).map((h) => ({ ...EMPTY_HOST, ...h })) : [];
    } catch (_) {
        return [];
    }
}

function store(list) {
    localStorage.setItem(KEY, JSON.stringify(list));
}

/** Add or replace a connection; returns it as kept, with its id. */
export function saveHost(host) {
    const list = loadHosts();
    const kept = { ...tidy(host), id: host.id || `h${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}` };
    const at = list.findIndex((h) => h.id === kept.id);
    if (at >= 0) list[at] = kept; else list.push(kept);
    store(list);
    return kept;
}

export function removeHost(id) {
    store(loadHosts().filter((h) => h.id !== id));
}

function tidy(host) {
    const out = {};
    for (const k of Object.keys(EMPTY_HOST)) out[k] = String(host[k] ?? EMPTY_HOST[k]).trim();
    return out;
}

/** The fields that cannot be used as they are, e.g. ['host', 'port']. */
export function hostProblems(host) {
    const h = tidy(host);
    const jump = JUMP.exec(h.jump);
    return [
        !HOST.test(h.host) && 'host',
        h.user && !USER.test(h.user) && 'user',
        h.port && !isPort(h.port) && 'port',
        (/^-|["%`]|\$\{/.test(h.key)) && 'key',
        h.via === 'jump' && (!jump || (jump[1] && !isPort(jump[1]))) && 'jump',
        h.via === 'ssm' && h.region && !USER.test(h.region) && 'region',
        h.via === 'ssm' && h.profile && !USER.test(h.profile) && 'profile',
    ].filter(Boolean);
}

export function hostLabel(host) {
    return host.name || (host.user ? `${host.user}@${host.host}` : host.host);
}

/** What spawn_pty is given. */
export function sshTarget(host) {
    const { name, port, ...rest } = tidy(host);
    return { ...rest, port: port ? Number(port) : null };
}

// ---- A terminal's shell id says which connection it runs. ----

export const sshShellId = (id) => `ssh:${id}`;

/** The connection behind a shell id, or null for a local shell. */
export function hostOfShell(shellId) {
    const id = /^ssh:(.+)$/.exec(shellId || '')?.[1];
    return (id && loadHosts().find((h) => h.id === id)) || null;
}

/**
 * Read an `ssh ...` command, such as the one the EC2 console shows under
 * Connect, into the fields it sets. Null when the text is not one.
 */
export function parseSshCommand(text) {
    const words = [...String(text).trim().matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]);
    if (!/^ssh(\.exe)?$/i.test(words.shift() || '')) return null;
    const out = {};
    while (words.length) {
        const w = words.shift();
        if (w === '-i') {
            // The console names the file alone, which says nothing about where it is.
            const key = words.shift() || '';
            if (/^([a-z]:[\\/]|[\\/~])/i.test(key)) out.key = key;
        } else if (w === '-p') out.port = words.shift() || '';
        else if (w === '-l') out.user = words.shift() || '';
        else if (w === '-J') { out.via = 'jump'; out.jump = words.shift() || ''; }
        else if (/^-[BbcDEeFIkLmOoQRSWw]$/.test(w)) words.shift();
        else if (!w.startsWith('-')) {
            const at = w.lastIndexOf('@');
            if (at > 0) out.user = w.slice(0, at);
            out.host = w.slice(at + 1);
            break;
        }
    }
    return out.host ? out : null;
}
