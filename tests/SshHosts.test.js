import { beforeEach, describe, expect, it } from 'vitest';
import {
    EMPTY_HOST, hostLabel, hostOfShell, hostProblems, loadHosts, parseSshCommand, removeHost, saveHost, sshShellId, sshTarget,
} from '../src/modules/utils/SshHosts.js';

beforeEach(() => localStorage.clear());
const web = { host: 'web1', user: 'ec2-user' };

describe('saved connections', () => {
    it('are added, changed and removed', () => {
        const a = saveHost({ ...web, host: ' web1 ' });
        const b = saveHost({ host: 'db' });
        expect(a.host).toBe('web1');
        expect(a.id).not.toBe(b.id);
        saveHost({ ...a, name: 'Web' });
        expect(loadHosts().map(hostLabel)).toEqual(['Web', 'db']);
        removeHost(a.id);
        expect(loadHosts()).toEqual([{ ...EMPTY_HOST, host: 'db', id: b.id }]);
    });

    it('keep no field beyond the known ones', () => {
        expect(saveHost({ ...web, password: 'x' })).not.toHaveProperty('password');
    });

    it('survive broken storage', () => {
        for (const bad of ['{', 'null', '{}', '[null, {"host":"a"}]']) {
            localStorage.setItem('ssh_hosts', bad);
            expect(loadHosts()).toEqual([]);
        }
    });

    it('are found from a terminal\'s shell id', () => {
        const a = saveHost(web);
        expect(hostOfShell(sshShellId(a.id))).toEqual(a);
        for (const none of ['powershell', '', undefined, 'ssh:gone']) expect(hostOfShell(none)).toBeNull();
    });

    it('become what spawn_pty takes', () => {
        expect(sshTarget({ ...web, name: 'Web', port: '2222', id: 'h1' })).toEqual({
            host: 'web1', user: 'ec2-user', port: 2222, key: '', via: 'direct', jump: '', region: '', profile: '',
        });
        expect(sshTarget(web).port).toBeNull();
        expect(hostLabel(web)).toBe('ec2-user@web1');
    });
});

describe('checking a connection', () => {
    it('accepts the usual ones', () => {
        for (const ok of [
            web, { host: '2001:db8::1' }, { ...web, port: '22', key: 'C:\\Users\\利用者\\my key.pem' },
            { ...web, via: 'jump', jump: 'ubuntu@bastion:2200' }, { ...web, via: 'jump', jump: 'bastion' },
            { host: 'i-0123456789abcdef0', via: 'ssm', region: 'ap-northeast-1', profile: 'dev' },
        ]) expect(hostProblems(ok), JSON.stringify(ok)).toEqual([]);
    });

    it('names the fields that are wrong', () => {
        expect(hostProblems({})).toEqual(['host']);
        expect(hostProblems({ host: '-oProxyCommand=x', user: 'a b', port: '70000', key: 'a"b' })).toEqual(['host', 'user', 'port', 'key']);
        expect(hostProblems({ ...web, key: 'C:\\%TEMP%\\a' })).toEqual(['key']);
        for (const jump of ['', 'a&b', 'b:0', 'b:port']) expect(hostProblems({ ...web, via: 'jump', jump })).toEqual(['jump']);
        expect(hostProblems({ ...web, via: 'ssm', region: 'x|y', profile: 'a b' })).toEqual(['region', 'profile']);
    });

    it('ignores fields the route does not use', () => {
        expect(hostProblems({ ...web, jump: 'a&b', region: 'x|y' })).toEqual([]);
    });
});

describe('reading an ssh command', () => {
    it('takes the one the EC2 console shows', () => {
        expect(parseSshCommand('ssh -i "my-key.pem" ec2-user@web-server-1'))
            .toEqual({ user: 'ec2-user', host: 'web-server-1' });
    });

    it('takes the options it knows and steps over the rest', () => {
        expect(parseSshCommand("ssh.exe -v -o ServerAliveInterval=5 -i 'C:/k/a b.pem' -p 2222 -J ubuntu@bastion -l admin web uptime"))
            .toEqual({ key: 'C:/k/a b.pem', port: '2222', via: 'jump', jump: 'ubuntu@bastion', user: 'admin', host: 'web' });
    });

    it('is null for anything else', () => {
        for (const text of ['', 'web.example.com', 'ssh', 'ssh -i', 'scp a b']) expect(parseSshCommand(text)).toBeNull();
    });
});
