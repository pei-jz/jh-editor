/**
 * SshPassword.js — hands a password typed in the connection dialog to ssh.
 *
 * ssh takes passwords only from its terminal, so the terminal's output is read
 * until ssh asks for this server's. The password is given once, to that
 * question alone: not to a bastion host's, and not again after a wrong one.
 */

/** Well past the time a connection can take, and time to answer the question about a new host key. */
const WATCH_MS = 120000;

const escapes = /\x1b(?:\][^\x07\x1b]*(?:\x07|\x1b\\)|\[[0-?]*[ -/]*[@-~]|[@-Z\\^_])/g;

/**
 * @param {{ user: string, host: string }} target
 * @returns {(output: string) => boolean} Feed it the output; true when it is
 *   time to send the password.
 */
export function passwordAsked({ user, host }, now = Date.now) {
    const until = now() + WATCH_MS;
    const literal = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const who = `${user ? literal(user) : '[^@()]+'}@${literal(host)}`;
    // "u@h's password:" from ssh itself, "(u@h) Password:" when the server words it.
    // Without spaces: a long host name wraps, and the terminal may break it anywhere.
    const asked = new RegExp(`(?:${who}'spassword:|\\(${who}\\)[^()]*password[^()]*:)$`, 'i');
    let tail = '';
    let done = false;
    return (output) => {
        if (done) return false;
        if (now() > until) { done = true; return false; }
        tail = (tail + output).slice(-4000);
        done = asked.test(tail.replace(escapes, '').replace(/\s+/g, ''));
        return done;
    };
}
