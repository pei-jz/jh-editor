//! SSH connections for the terminal, through the system's OpenSSH client.
//!
//! The client asks for passwords, passphrases and unknown host keys in the
//! terminal, so nothing secret passes through here or gets stored.
//! What arrives here is only where to connect and which key FILE to use.

use serde::Deserialize;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

/// One saved connection, as the frontend sends it.
#[derive(Deserialize, Clone, Debug, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct SshTarget {
    pub host: String,
    pub user: String,
    pub port: Option<u16>,
    /// Path of the private key; empty leaves the choice to ssh.
    pub key: String,
    /// "direct", "jump" (through a bastion) or "ssm" (AWS Session Manager).
    pub via: String,
    /// `user@host:port` of the bastion; the user and the port are optional.
    pub jump: String,
    pub region: String,
    pub profile: String,
}

/// The values end up in a command line ssh hands to a shell (ProxyCommand), so
/// each is held to the characters it can need. A leading `-` would be an option.
fn plain(value: &str, extra: &str) -> bool {
    !value.is_empty()
        && !value.starts_with('-')
        && value.chars().all(|c| c.is_ascii_alphanumeric() || extra.contains(c))
}

fn check(ok: bool, what: &str) -> Result<(), String> {
    if ok { Ok(()) } else { Err(format!("invalid {}", what)) }
}

fn plain_host(v: &str) -> bool { plain(v, ".-_:") }
fn plain_user(v: &str) -> bool { plain(v, ".-_@+") }

/// `%` and `${` are expanded by ssh, and `%` and `"` mean something to cmd.exe.
fn plain_key(v: &str) -> bool {
    !v.starts_with('-') && !v.contains("${") && !v.chars().any(|c| c == '"' || c == '%' || c == '`' || c.is_control())
}

/// `user@host:port` → (user, host, port)
fn split_jump(jump: &str) -> Result<(Option<&str>, &str, Option<u16>), String> {
    let (user, rest) = match jump.rsplit_once('@') {
        Some((u, r)) => (Some(u), r),
        None => (None, jump),
    };
    let (host, port) = match rest.rsplit_once(':') {
        Some((h, p)) => (h, Some(p.parse::<u16>().map_err(|_| "invalid jump host".to_string())?)),
        None => (rest, None),
    };
    check(plain(host, ".-_") && user.map_or(true, plain_user), "jump host")?;
    Ok((user, host, port))
}

/// The arguments for one connection. `ssh` is the client itself: a bastion is
/// reached by a second ssh, which has to be told about the key as well — with
/// `-J` it would not be, and on AWS both machines usually share one key.
pub fn ssh_args(t: &SshTarget, ssh: &str) -> Result<Vec<String>, String> {
    check(plain_host(&t.host), "host")?;
    check(t.user.is_empty() || plain_user(&t.user), "user")?;
    check(plain_key(&t.key), "key path")?;

    let mut args: Vec<String> = Vec::new();
    let mut option = |v: &str| args.extend(["-o".to_string(), v.to_string()]);
    // Load balancers, NAT gateways and security groups drop idle connections
    // after a few minutes without telling either side.
    option("ServerAliveInterval=30");
    option("ServerAliveCountMax=4");
    // No ConnectTimeout: with it, Windows' ssh reports a refused connection as
    // "UNKNOWN port -1" instead of naming the host. Its own limit is about 20 s.
    // Only the chosen key: offering every key an agent holds uses up the
    // server's attempts before the right one is tried.
    if !t.key.is_empty() { option("IdentitiesOnly=yes"); }

    match t.via.as_str() {
        "" | "direct" => {}
        "jump" => {
            let (user, host, port) = split_jump(&t.jump)?;
            let mut proxy = format!("\"{}\"", ssh);
            if !t.key.is_empty() { proxy += &format!(" -o IdentitiesOnly=yes -i \"{}\"", t.key); }
            if let Some(p) = port { proxy += &format!(" -p {}", p); }
            if let Some(u) = user { proxy += &format!(" -l {}", u); }
            option(&format!("ProxyCommand={} -o ServerAliveInterval=30 -W [%h]:%p -- {}", proxy, host));
        }
        "ssm" => {
            let mut proxy = "aws ssm start-session --target %h --document-name AWS-StartSSHSession \
                             --parameters portNumber=%p".to_string();
            for (flag, value) in [("region", &t.region), ("profile", &t.profile)] {
                if value.is_empty() { continue; }
                check(plain(value, ".-_@+"), flag)?;
                proxy += &format!(" --{} {}", flag, value);
            }
            option(&format!("ProxyCommand={}", proxy));
        }
        _ => return Err("invalid route".into()),
    }

    if !t.key.is_empty() { args.extend(["-i".into(), t.key.clone()]); }
    if let Some(p) = t.port { args.extend(["-p".into(), p.to_string()]); }
    if !t.user.is_empty() { args.extend(["-l".into(), t.user.clone()]); }
    args.extend(["--".into(), t.host.clone()]);
    Ok(args)
}

fn on_path(name: &str) -> Option<PathBuf> {
    let file = if cfg!(windows) { format!("{}.exe", name) } else { name.to_string() };
    std::env::split_paths(&std::env::var_os("PATH")?).map(|d| d.join(&file)).find(|p| p.is_file())
}

/// One of OpenSSH's programs: Windows' own first, then whatever is on PATH.
fn openssh(name: &str) -> Option<PathBuf> {
    #[cfg(windows)]
    {
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        let own = Path::new(&root).join("System32\\OpenSSH").join(format!("{}.exe", name));
        if own.is_file() { return Some(own); }
    }
    on_path(name)
}

/// The program and arguments that open this connection.
pub fn ssh_command(t: &SshTarget) -> Result<(String, Vec<String>), String> {
    let ssh = openssh("ssh").ok_or("The OpenSSH client (ssh) was not found.")?;
    if t.via == "ssm" && on_path("aws").is_none() {
        return Err("The AWS CLI (aws) was not found.".into());
    }
    let ssh = ssh.to_string_lossy().into_owned();
    let args = ssh_args(t, &ssh)?;
    Ok((ssh, args))
}

fn quiet(program: &Path) -> Command {
    let mut cmd = Command::new(program);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        cmd.creation_flags(0x08000000); // CREATE_NO_WINDOW
    }
    cmd.stdin(Stdio::null());
    cmd
}

/// What is wrong with a key file, from what ssh-keygen said about it.
fn key_state(ok: bool, stderr: &str) -> &'static str {
    let said = stderr.to_lowercase();
    if ok { "ok" }
    else if said.contains("too open") || said.contains("bad permissions") { "open" }
    else if said.contains("passphrase") { "ok" } // locked; ssh will ask
    else { "not-a-key" }
}

/// Ask OpenSSH itself whether it will accept a key: "ok", "missing", "open"
/// (others can read it, so ssh ignores it), "ppk" or "not-a-key".
#[tauri::command(async)]
pub fn ssh_key_state(path: String) -> Result<String, String> {
    if !Path::new(&path).is_file() { return Ok("missing".into()); }
    let head = std::fs::read(&path).map(|b| String::from_utf8_lossy(&b[..b.len().min(64)]).into_owned());
    if head.map_or(false, |h| h.starts_with("PuTTY-User-Key-File")) { return Ok("ppk".into()); }
    let Some(keygen) = openssh("ssh-keygen") else { return Ok("ok".into()) };
    let out = quiet(&keygen).args(["-y", "-P", "", "-f", &path]).output().map_err(|e| e.to_string())?;
    Ok(key_state(out.status.success(), &String::from_utf8_lossy(&out.stderr)).into())
}

/// Leave a key file readable by its user (and, on Windows, the system) alone.
#[tauri::command(async)]
pub fn ssh_key_protect(path: String) -> Result<(), String> {
    // Never anything but a private key: this rewrites who can open the file.
    if ssh_key_state(path.clone())? != "open" { return Err("This file does not need it.".into()); }
    #[cfg(windows)]
    {
        let text = std::fs::read(&path).map_err(|e| e.to_string())?;
        if !String::from_utf8_lossy(&text).contains("PRIVATE KEY-----") { return Err("not a private key".into()); }
        let root = std::env::var("SystemRoot").unwrap_or_else(|_| "C:\\Windows".into());
        let icacls = Path::new(&root).join("System32\\icacls.exe");
        let me = format!("{}\\{}:F",
            std::env::var("USERDOMAIN").map_err(|e| e.to_string())?,
            std::env::var("USERNAME").map_err(|e| e.to_string())?);
        // Entries set on the file itself go with /reset, inherited ones with
        // /inheritance:r. SYSTEM and Administrators stay; ssh accepts them.
        let steps: [&[&str]; 2] = [
            &["/reset"],
            &["/inheritance:r", "/grant:r", &me, "*S-1-5-18:F", "*S-1-5-32-544:F"],
        ];
        for step in steps {
            let out = quiet(&icacls).arg(&path).args(step).output().map_err(|e| e.to_string())?;
            if !out.status.success() { return Err(format!("icacls failed ({})", out.status)); }
        }
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        std::fs::set_permissions(&path, std::fs::Permissions::from_mode(0o600)).map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn target() -> SshTarget {
        SshTarget { host: "ec2-192-0-2-1.compute.amazonaws.com".into(), user: "ec2-user".into(), ..Default::default() }
    }

    fn proxy(t: &SshTarget) -> Option<String> {
        ssh_args(t, "C:\\Open SSH\\ssh.exe").unwrap().into_iter()
            .find_map(|a| a.strip_prefix("ProxyCommand=").map(String::from))
    }

    #[test]
    fn connects_directly_with_the_chosen_key_only() {
        let t = SshTarget { port: Some(2222), key: "C:\\鍵\\a b.pem".into(), ..target() };
        let args = ssh_args(&t, "ssh").unwrap();
        assert!(args.contains(&"IdentitiesOnly=yes".to_string()));
        assert_eq!(args[args.len() - 8..], ["-i", "C:\\鍵\\a b.pem", "-p", "2222", "-l", "ec2-user", "--", t.host.as_str()]);
        assert_eq!(proxy(&t), None);
    }

    #[test]
    fn leaves_user_port_and_key_to_ssh_when_blank() {
        let args = ssh_args(&SshTarget { host: "web1".into(), ..Default::default() }, "ssh").unwrap();
        assert!(!args.iter().any(|a| a == "-i" || a == "-p" || a == "-l" || a.starts_with("Identities")));
        assert!(!args.iter().any(|a| a.starts_with("ConnectTimeout")));
    }

    #[test]
    fn a_bastion_gets_the_key_too() {
        let t = SshTarget { via: "jump".into(), jump: "ubuntu@bastion:2200".into(), key: "C:\\k\\a b.pem".into(), ..target() };
        assert_eq!(proxy(&t).unwrap(), "\"C:\\Open SSH\\ssh.exe\" -o IdentitiesOnly=yes -i \"C:\\k\\a b.pem\" -p 2200 -l ubuntu \
            -o ServerAliveInterval=30 -W [%h]:%p -- bastion");
        let bare = SshTarget { jump: "bastion".into(), key: String::new(), ..t };
        assert_eq!(proxy(&bare).unwrap(), "\"C:\\Open SSH\\ssh.exe\" -o ServerAliveInterval=30 -W [%h]:%p -- bastion");
    }

    #[test]
    fn session_manager_goes_through_the_aws_cli() {
        let t = SshTarget { via: "ssm".into(), host: "i-0123456789abcdef0".into(), region: "ap-northeast-1".into(), profile: "dev".into(), ..target() };
        assert_eq!(proxy(&t).unwrap(), "aws ssm start-session --target %h --document-name AWS-StartSSHSession \
            --parameters portNumber=%p --region ap-northeast-1 --profile dev");
    }

    #[test]
    fn refuses_anything_a_shell_could_read_as_more() {
        let bad = [
            SshTarget { host: "".into(), ..target() },
            SshTarget { host: "-oProxyCommand=calc".into(), ..target() },
            SshTarget { host: "a b".into(), ..target() },
            SshTarget { user: "x;y".into(), ..target() },
            SshTarget { key: "C:\\a\".pem".into(), ..target() },
            SshTarget { key: "C:\\%TEMP%\\a.pem".into(), ..target() },
            SshTarget { via: "jump".into(), ..target() },
            SshTarget { via: "jump".into(), jump: "a&calc".into(), ..target() },
            SshTarget { via: "jump".into(), jump: "a:port".into(), ..target() },
            SshTarget { via: "ssm".into(), region: "x|y".into(), ..target() },
            SshTarget { via: "other".into(), ..target() },
        ];
        for t in bad { assert!(ssh_args(&t, "ssh").is_err(), "{:?}", t); }
    }

    #[test]
    fn reads_what_ssh_keygen_says() {
        assert_eq!(key_state(true, ""), "ok");
        assert_eq!(key_state(false, "Load key \"a\": incorrect passphrase supplied to decrypt private key"), "ok");
        assert_eq!(key_state(false, "Permissions for 'a' are too open."), "open");
        assert_eq!(key_state(false, "Load key \"a\": invalid format"), "not-a-key");
    }

    /// With the real ssh-keygen and icacls, on a throwaway key.
    #[test]
    fn a_key_others_can_read_is_found_and_protected() {
        let Some(keygen) = openssh("ssh-keygen") else { return };
        let dir = std::env::temp_dir().join(format!("jh-ssh 鍵 {}", std::process::id()));
        std::fs::create_dir_all(&dir).unwrap();
        let key = dir.join("test key.pem");
        let path = key.to_string_lossy().into_owned();
        assert_eq!(ssh_key_state(path.clone()).unwrap(), "missing");
        assert!(quiet(&keygen).args(["-q", "-t", "ed25519", "-N", "", "-f", &path]).status().unwrap().success());
        assert_eq!(ssh_key_state(path.clone()).unwrap(), "ok");
        assert!(ssh_key_protect(path.clone()).is_err());
        #[cfg(windows)]
        assert!(quiet(Path::new("icacls")).arg(&path).args(["/grant", "*S-1-1-0:R"]).stdout(Stdio::null()).status().unwrap().success());
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&key, std::fs::Permissions::from_mode(0o644)).unwrap();
        }
        assert_eq!(ssh_key_state(path.clone()).unwrap(), "open");
        ssh_key_protect(path.clone()).unwrap();
        assert_eq!(ssh_key_state(path.clone()).unwrap(), "ok");
        let ppk = dir.join("a.ppk");
        std::fs::write(&ppk, "PuTTY-User-Key-File-3: ssh-ed25519").unwrap();
        assert_eq!(ssh_key_state(ppk.to_string_lossy().into_owned()).unwrap(), "ppk");
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
