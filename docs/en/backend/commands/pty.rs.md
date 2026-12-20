# commands/pty.rs — Pseudo-terminal

PTY via portable-pty.

**Path**: `src-tauri/src/commands/pty.rs`

## Commands

| Command | Description |
|---------|-------------|
| `spawn_pty` | Start PTY; given `ssh`, connects by SSH instead of starting a local shell |
| `stop_pty` | Stop PTY |
| `write_to_pty` | Write to PTY |
| `resize_pty` | Resize PTY |

## State
`PtyState { pty_master, pty_writer }` — Thread-safe via Arc<Mutex>

## Reading

A character split across two reads is held back by `take_text` until the rest of its bytes arrive.

## SSH (`commands/ssh.rs`)

| Command | Description |
|---------|-------------|
| `ssh_key_state` | Whether ssh will accept a key file (`ok` / `missing` / `open` / `ppk` / `not-a-key`) |
| `ssh_key_protect` | Leave a private key others can read to its user alone (on Windows, SYSTEM and Administrators too) |

`ssh_command` checks a connection's values and builds the arguments of the system's `ssh`. A bastion host
and Session Manager go through `ProxyCommand`.
