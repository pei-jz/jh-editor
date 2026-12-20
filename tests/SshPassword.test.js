import { describe, expect, it } from 'vitest';
import { passwordAsked } from '../src/modules/utils/SshPassword.js';

const web = { user: 'root', host: 'web.local' };
const WHO = `${web.user}@${web.host}`;

describe('when ssh asks for the password', () => {
    it('recognises both ways it is asked', () => {
        expect(passwordAsked(web)(`${WHO}'s password: `)).toBe(true);
        expect(passwordAsked(web)(`(${WHO}) Password: `)).toBe(true);
        expect(passwordAsked(web)(`(${WHO}) Password for root@web: `)).toBe(true);
        expect(passwordAsked({ user: '', host: 'web.local' })(`me@${web.host}'s password: `)).toBe(true);
    });

    it('sees it in pieces, coloured, titled and wrapped', () => {
        const asked = passwordAsked(web);
        const parts = ['\x1b]0;C:\\ssh.exe\x07\x1b[?25hWarning: added.\r\n', 'root@we', '\x1b[K\r\nb.local\'s pass', 'word: \x1b[m'];
        expect(parts.map(asked)).toEqual([false, false, false, true]);
    });

    it('answers once, so a wrong password is not sent again', () => {
        const asked = passwordAsked(web);
        expect(asked(`${WHO}'s password: `)).toBe(true);
        expect(asked(`\r\nPermission denied, please try again.\r\n${WHO}'s password: `)).toBe(false);
    });

    it('does not answer anyone else', () => {
        for (const other of [
            "root@bastion's password: ", `${WHO}.evil's password: `, "root@webxlocal's password: ",
            `${WHO}'s password: no\r\n$ `, 'Enter passphrase for key \'a\': ', '[sudo] password for root: ',
        ]) expect(passwordAsked(web)(other), other).toBe(false);
    });

    it('stops looking after a while', () => {
        let at = 0;
        const asked = passwordAsked(web, () => at);
        at = 120001;
        expect(asked(`${WHO}'s password: `)).toBe(false);
        at = 0;
        expect(asked(`${WHO}'s password: `)).toBe(false);
    });
});
