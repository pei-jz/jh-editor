# TerminalManager.js — Terminal Emulator

## Purpose
Integrated terminal using xterm.js connected to Rust backend PTY.

## File Info
- **Path**: `src/modules/ui/TerminalManager.js`
- **Dependencies**: `@xterm/xterm`, `@xterm/addon-fit`, `@tauri-apps/api/core` (invoke)

## Class: `TerminalManager`

## Key Methods

| Method | Description |
|--------|-------------|
| `init()` | Initialize xterm, start PTY |
| `toggle()` | Toggle terminal panel |
| `clear()` | Clear terminal |
| `write(data)` | Write to PTY |
| `resize(cols, rows)` | Resize terminal |
| `splitActive(dir)` | Open a terminal to the right of (`row`) or under (`col`) the active one |
| `showBeside(id, dir)` / `unsplit(id)` | Put a running terminal beside the active one / take it out |
| `showAll(together)` | Tile every running terminal; `false` goes back to one at a time |
| `applyTheme()` | Hand over the app theme's colors; a terminal with its own background gets a palette to match it |
| `fitShown()` | Fit every terminal on screen and tell its shell the size |
| `destroy()` | Stop PTY, destroy xterm |

## Split panes

Every terminal belongs to exactly one group; picking one in the list shows its whole group.
`src/modules/utils/TerminalGrid.js` computes the arrangement (a tree, no DOM), and
`src/modules/ui/TerminalPanes.js` places the terminals and handles the dividers. The terminals'
elements are never moved, only given a new place, so their output is not interrupted.

## A background per terminal

The color belongs to that terminal (`session.background`) and goes when it is closed. Ticking
"Also for new … terminals" keeps it per shell in `localStorage` (`terminal_backgrounds`).
`src/modules/utils/TerminalTheme.js` picks the text colors from the background's brightness, and
`src/modules/ui/TerminalBackground.js` is the picker.

## SSH connections

`src/modules/utils/SshHosts.js` keeps the connections in `localStorage` (`ssh_hosts`, no passwords);
`src/modules/ui/SshConnect.js` has the menu and the dialog. A connection's terminal has the `shellId`
`ssh:<id>` and passes `ssh` to `spawn_pty`. A password typed in the dialog is handed over once by
`src/modules/utils/SshPassword.js`, when ssh asks for that server's. `src-tauri/src/commands/ssh.rs` checks and builds the
arguments and looks at the key file.

## Size of the list

`src/modules/ui/TerminalListPane.js` hides and resizes it, kept in `localStorage` (`terminal_list`).

## Branch Logic

| Condition | Action |
|-----------|--------|
| PTY not running | Auto-start |
| A terminal in a split exits | The others share its room and a neighbour becomes active |
| An SSH connection is lost | The screen stays; `Enter` connects again. Switching folders does not cut it |
| Split at the cap (5) | Says so and does nothing |
| Panel hidden | Toggle to visible |
| Window resize | Auto-resize via fit addon |