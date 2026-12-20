/**
 * ShortcutDefinitions.js
 * Single source of truth for all keyboard shortcuts in JHEditor.
 * 
 * Logic to map these to actual functions is handled in the respective modules
 * or in a central dispatcher if preferred.
 */

export const SHORTCUTS = {
    GLOBAL: [
        { key: 's', ctrl: true, cmd: 'app:save', description: 'Save' },
        // F12 is Go to Definition in the editor, and a matched shortcut calls
        // preventDefault() — which also kills WebView2's own DevTools hotkey.
        // This is the way back in, and it works in every scope.
        { key: 'i', ctrl: true, shift: true, cmd: 'app:devtools', description: 'Open DevTools' },
        { key: 's', ctrl: true, shift: true, cmd: 'app:save-as', description: 'Save As' },
        { key: 'f', ctrl: true, cmd: 'app:search', description: 'Search' },
        { key: 'f', shift: true, alt: true, cmd: 'app:format', description: 'Format' },
        { key: 'o', ctrl: true, cmd: 'app:outline-modal', description: 'Outline Navigation' },
        // Ctrl+O stays the outline; Alt added for the workspace history, the
        // explorer folder button's list.
        { key: 'o', ctrl: true, alt: true, cmd: 'app:workspace-menu', description: 'Recent Workspaces' },
        { key: 'j', ctrl: true, alt: true, cmd: 'app:folder-jump', description: 'Folder Jump' },
        { key: 'e', ctrl: true, alt: true, cmd: 'app:show-folder-list', description: 'Show in Folder List' },
        // Back and forward through the tabs shown, as a browser does. A page
        // turned in Book mode keeps these keys (Editor.js goTabHistory).
        { key: 'ArrowLeft', alt: true, cmd: 'app:tab-back', description: 'Back to Previous Tab' },
        { key: 'ArrowRight', alt: true, cmd: 'app:tab-forward', description: 'Forward to Next Tab' },
        // Ctrl+P prints, as it does in every other Windows program. File search
        // keeps Ctrl+Shift+R, which it already had.
        { key: 'p', ctrl: true, cmd: 'app:print', description: 'Print' },
        { key: 'r', ctrl: true, shift: true, cmd: 'app:file-search', description: 'File Search' },
        // Ctrl+Shift+P: the verb picker, next to Ctrl+Shift+R's noun picker.
        { key: 'p', ctrl: true, shift: true, cmd: 'app:command-palette', description: 'Command Palette' },
        { key: 'g', ctrl: true, cmd: 'app:grep', description: 'Workspace Grep' },
        { key: 'l', ctrl: true, cmd: 'app:goto-line', description: 'Go to Line' },
        { key: 'v', ctrl: true, alt: true, cmd: 'app:toggle-vim', description: 'Toggle Vim (vi) Mode' },
        { key: 'b', ctrl: true, alt: true, cmd: 'app:toggle-book-mode', description: 'Toggle Book Mode' },
        { key: 'n', ctrl: true, cmd: 'app:new-file', description: 'New File' },
        { key: 'w', ctrl: true, cmd: 'app:close-tab', description: 'Close Tab' },
        // Documentation-only: ui/EditorFullScreen.js listens for it itself,
        // after the Markdown and Mermaid editors have had their own F11.
        { key: 'F11', description: 'Editor full screen (and back)' },
        { key: 'F3', cmd: 'app:find-next', description: 'Find Next' },
        { key: 'k', ctrl: true, cmd: 'app:find-next', description: 'Find Next' },
        { key: 'F3', shift: true, cmd: 'app:find-prev', description: 'Find Previous' },
        { key: 'k', ctrl: true, shift: true, cmd: 'app:find-prev', description: 'Find Previous' },
        { key: 'Enter', alt: true, cmd: 'app:replace-next', description: 'Replace & Find Next' },
        { key: 'F5', cmd: 'app:refresh-explorer', description: 'Refresh Explorer' },
        { key: 'F1', cmd: 'app:shortcut-guide', description: 'Shortcut Guide' },
        { key: '?', ctrl: true, cmd: 'app:shortcut-guide', description: 'Shortcut Guide' },
        { key: '?', ctrl: true, shift: true, cmd: 'app:shortcut-guide', description: 'Shortcut Guide' },
        { key: '/', ctrl: true, cmd: 'app:shortcut-guide', description: 'Shortcut Guide' },
        { key: 't', ctrl: true, cmd: 'app:tab-search', description: 'Tab Search' },
        { key: 'e', ctrl: true, shift: true, cmd: 'app:toggle-view-mode', description: 'Toggle View Mode' },
        { key: 'p', ctrl: true, alt: true, cmd: 'app:toggle-preview', description: 'Toggle Preview' },
        { key: 'p', ctrl: true, alt: true, shift: true, cmd: 'app:toggle-preview-full', description: 'Toggle Full Screen Preview' },
        // F2 anywhere opens the edit modal for the selected markdown block
        // (MarkdownView guards itself, so this is a no-op in other views).
        { key: 'F2', cmd: 'md-block:edit', description: 'Edit Block (Markdown)' },
        // Clipboard (Global)
        { key: 'c', ctrl: true, cmd: 'app:copy', description: 'Copy' },
        { key: 'x', ctrl: true, cmd: 'app:cut', description: 'Cut' },
        { key: 'v', ctrl: true, cmd: 'app:paste', description: 'Paste' },
        { key: 'z', ctrl: true, cmd: 'app:undo', description: 'Undo' },
        { key: 'y', ctrl: true, cmd: 'app:redo', description: 'Redo' },
        { key: 'z', ctrl: true, shift: true, cmd: 'app:redo', description: 'Redo' },
        // Vim-inspired global focus jumps
        { key: '1', ctrl: true, cmd: 'app:focus-explorer', description: 'Focus Explorer' },
        { key: '2', ctrl: true, cmd: 'app:focus-editor', description: 'Focus Editor' },
        { key: ' ', ctrl: true, cmd: 'app:inline-ai', description: 'Inline AI Edit' },
        { key: 'm', ctrl: true, alt: true, cmd: 'app:new-note', description: 'New Quick Note' },
        { key: 'c', ctrl: true, alt: true, cmd: 'app:toggle-ai-chat', description: 'Toggle AI Chat' },
        { key: 'd', ctrl: true, shift: true, cmd: 'app:diff', description: 'Compare with File' },
        { key: 'd', ctrl: true, alt: true, cmd: 'app:open-compare', description: 'Compare Text (empty diff)' },
        { key: 'w', ctrl: true, alt: true, cmd: 'app:toggle-whitespace', description: 'Toggle Whitespace Markers' },
        // Cycle tabs from ANYWHERE (markdown block view, explorer, editor…).
        // These used to live only in the EDITOR scope, so while a markdown
        // block had focus (MARKDOWN_BLOCK scope) or the explorer was focused
        // they silently did nothing. GLOBAL makes them always available.
        { key: 'Tab', ctrl: true, cmd: 'editor:next-tab', description: 'Next Tab' },
        { key: 'Tab', ctrl: true, shift: true, cmd: 'editor:prev-tab', description: 'Previous Tab' },
        // Splitting is GLOBAL for the same reason tab cycling is: these used to
        // sit in the EDITOR scope, so Ctrl+\ did nothing whenever focus was on
        // a markdown block, the CSV grid or the explorer — which is most of the
        // time in a document-oriented editor.
        { key: '\\', ctrl: true, cmd: 'editor:split-right', description: 'Split Editor Right' },
        { key: '\\', ctrl: true, alt: true, cmd: 'editor:split-down', description: 'Split Editor Down' },
        { key: 'w', ctrl: true, shift: true, cmd: 'editor:close-split', description: 'Close Split Pane' },
        { key: '\\', ctrl: true, shift: true, cmd: 'editor:focus-other-pane', description: 'Focus Other Pane' },
        // Added at the END of this list on purpose: a saved rebinding is keyed by
        // the entry's position (ShortcutManager.loadShortcuts), so inserting
        // above would hand other commands' overrides to the wrong keys.
        //
        // A JIS keyboard has no unshifted backtick. '@' is the key in that spot,
        // and Ctrl+Shift+@ is what someone gets taking the "Ctrl+`" in the tooltip
        // literally — so both work, and only the first two are listed in the guide.
        { key: '`', ctrl: true, cmd: 'app:toggle-terminal', description: 'Toggle Terminal' },
        { key: '@', ctrl: true, cmd: 'app:toggle-terminal', description: 'Toggle Terminal' },
        { key: '`', ctrl: true, shift: true, cmd: 'app:toggle-terminal' }
    ],

    EXPLORER: [
        { key: 'ArrowDown', cmd: 'explorer:nav', description: 'Select Next' },
        { key: 'ArrowUp', cmd: 'explorer:nav', description: 'Select Previous' },
        { key: 'ArrowRight', cmd: 'explorer:nav', description: 'Expand/Open' },
        { key: 'ArrowLeft', cmd: 'explorer:nav', description: 'Collapse' },
        { key: 'Enter', cmd: 'explorer:nav', description: 'Open Selected' },
        { key: 'ArrowDown', shift: true, cmd: 'explorer:nav', description: 'Extend Selection Down' },
        { key: 'ArrowUp', shift: true, cmd: 'explorer:nav', description: 'Extend Selection Up' },
        { key: 'ArrowDown', ctrl: true, cmd: 'explorer:nav', description: 'Move Cursor Without Selecting' },
        { key: 'ArrowUp', ctrl: true, cmd: 'explorer:nav', description: 'Move Cursor Without Selecting' },
        { key: ' ', ctrl: true, cmd: 'explorer:nav', description: 'Toggle Selection' },
        { key: 'Home', cmd: 'explorer:nav', description: 'First Item' },
        { key: 'End', cmd: 'explorer:nav', description: 'Last Item' },
        { key: 'Home', shift: true, cmd: 'explorer:nav', description: 'Select to First Item' },
        { key: 'End', shift: true, cmd: 'explorer:nav', description: 'Select to Last Item' },
        { key: 'PageDown', cmd: 'explorer:nav', description: 'Page Down' },
        { key: 'PageUp', cmd: 'explorer:nav', description: 'Page Up' },
        { key: 'a', ctrl: true, cmd: 'explorer:nav', description: 'Select All' },
        { key: 'Escape', cmd: 'explorer:nav', description: 'Clear Multi-Selection' },
        { key: 'Delete', cmd: 'explorer:nav', description: 'Move Selected to Recycle Bin' },
        { key: 'Delete', shift: true, cmd: 'explorer:nav', description: 'Delete Selected Permanently' },
        { key: 'c', ctrl: true, cmd: 'explorer:nav', description: 'Copy Path' },
        { key: 'x', ctrl: true, cmd: 'explorer:nav', description: 'Cut Path' },
        { key: 'v', ctrl: true, cmd: 'explorer:nav', description: 'Paste into Folder' },
        { key: 'Tab', cmd: 'explorer:nav', description: 'Focus Next' },
        { key: 'Tab', shift: true, cmd: 'explorer:nav', description: 'Focus Previous' },
        { key: 'ArrowUp', alt: true, cmd: 'explorer:nav', description: 'Show Parent Folder' },
        { key: 'F2', cmd: 'explorer:rename', description: 'Rename Item' },
        { key: 'n', ctrl: true, cmd: 'explorer:new-file', description: 'New File in Folder' }
    ],

    EDITOR: [
        { key: 'F12', cmd: 'editor:go-to-definition', description: 'Go to Definition' },
        { key: 'F12', shift: true, cmd: 'editor:find-references', description: 'Find References' },

        // ── Documentation-only ──────────────────────────────────────────────
        // No `cmd` on purpose: these keys are handled by CodeMirror's own keymap
        // (or a view's capture handler). Giving them a cmd would make
        // ShortcutManager preventDefault them and the real handler would never
        // run. They are listed here so they show up in the shortcut guide.
        { key: 'a', alt: true, description: 'Sort Selected Lines' },
        { key: 'm', alt: true, description: 'Remove Duplicate Lines' },
        { key: 'u', ctrl: true, alt: true, description: 'Toggle Word Wrap' },
        { key: 'Tab', description: 'Insert Tab / Indent Selection' },
        { key: 'Tab', shift: true, description: 'Outdent Selection' },

        { key: 'ArrowLeft', ctrl: true, description: 'Book Mode: Previous Page' },
        { key: 'ArrowRight', ctrl: true, description: 'Book Mode: Next Page' },

        // Not documentation: an entry here wins over GLOBAL's, so a
        // documentation-only Alt+← left the key to CodeMirror's syntax jump and
        // the tab history never ran in a code editor. The comparison editors
        // keep Alt+arrows for themselves (data-shortcut-keys="alt-arrows").
        { key: 'ArrowLeft', alt: true, cmd: 'app:tab-back', description: 'Back to Previous Tab' },
        { key: 'ArrowRight', alt: true, cmd: 'app:tab-forward', description: 'Forward to Next Tab' }
    ],

    CSV: [
        { key: 'e', ctrl: true, shift: true, cmd: 'app:toggle-view-mode', description: 'Toggle View Mode' },
        { key: ' ', shift: true, cmd: 'csv:select-row', description: 'Select Row' },
        // Excel-style column select. Without this CSV-scoped entry the key fell
        // through to the GLOBAL Ctrl+Space (Inline AI) and the column-select
        // branch in CsvEditor.onKeyDown was unreachable.
        { key: ' ', ctrl: true, cmd: 'csv:select-col', description: 'Select Column' },
        { key: 'j', cmd: 'csv:nav', description: 'Jump Mode' },
        { key: 'ArrowUp', cmd: 'csv:nav', description: 'Move Up' },
        { key: 'ArrowDown', cmd: 'csv:nav', description: 'Move Down' },
        { key: 'ArrowLeft', cmd: 'csv:nav', description: 'Move Left' },
        { key: 'ArrowRight', cmd: 'csv:nav', description: 'Move Right' },
        { key: 'ArrowUp', ctrl: true, cmd: 'csv:nav', description: 'Jump to Data Edge' },
        { key: 'ArrowDown', ctrl: true, cmd: 'csv:nav', description: 'Jump to Data Edge' },
        { key: 'ArrowLeft', ctrl: true, cmd: 'csv:nav', description: 'Jump to Data Edge' },
        { key: 'ArrowRight', ctrl: true, cmd: 'csv:nav', description: 'Jump to Data Edge' },
        // Ctrl+Shift+Arrow extends the selection all the way to the data edge —
        // the same cell a plain Ctrl+Arrow would land on. Without these entries
        // the combo matched nothing (the matcher compares ctrl AND shift), so
        // Excel-style range-to-edge selection silently did nothing.
        { key: 'ArrowUp', ctrl: true, shift: true, cmd: 'csv:nav', description: 'Select to Data Edge' },
        { key: 'ArrowDown', ctrl: true, shift: true, cmd: 'csv:nav' },
        { key: 'ArrowLeft', ctrl: true, shift: true, cmd: 'csv:nav' },
        { key: 'ArrowRight', ctrl: true, shift: true, cmd: 'csv:nav' },
        { key: 'ArrowUp', shift: true, cmd: 'csv:nav', description: 'Select Up' },
        { key: 'ArrowDown', shift: true, cmd: 'csv:nav', description: 'Select Down' },
        { key: 'ArrowLeft', shift: true, cmd: 'csv:nav', description: 'Select Left' },
        { key: 'ArrowRight', shift: true, cmd: 'csv:nav', description: 'Select Right' },
        { key: 'Enter', cmd: 'csv:nav', description: 'Move Down' },
        { key: 'Enter', shift: true, cmd: 'csv:nav', description: 'Move Up' },
        { key: 'Tab', cmd: 'csv:nav', description: 'Move Right' },
        { key: 'Tab', shift: true, cmd: 'csv:nav', description: 'Move Left' },
        { key: 'PageUp', cmd: 'csv:nav', description: 'Page Up' },
        { key: 'PageDown', cmd: 'csv:nav', description: 'Page Down' },
        { key: 'Delete', cmd: 'csv:nav', description: 'Clear Selected Cells' },
        { key: 'Backspace', cmd: 'csv:nav', description: 'Clear Selected Cells' },
        { key: 'F2', cmd: 'csv:nav', description: 'Edit Cell' },
        // Row/Col Operations — one pair of keys for every table in the app
        // (Markdown, JH Doc, CSV): ; adds and - removes, rows as they are and
        // columns with Shift. Rows go in below, columns to the right. With
        // whole columns selected (Ctrl+Space) the plain keys mean columns too.
        //
        // The keys arrive under several names. Shift+; is '+' on a JIS layout
        // and ':' on a US one, where '=' / '+' is a key of its own. Shift+- is
        // '_' on US and '=' on JIS, so Ctrl+Shift+= is settled by the physical
        // key (CsvController.handleShortcut). The keypad sends a bare '+' and '-'.
        { key: ';', ctrl: true, cmd: 'csv:insert', description: 'Insert Row Below (columns when whole columns are selected)' },
        { key: '=', ctrl: true, cmd: 'csv:insert' },
        { key: '+', ctrl: true, cmd: 'csv:insert' },              // keypad +
        { key: '-', ctrl: true, cmd: 'csv:delete', description: 'Delete Row (or whole columns)' },
        { key: ';', ctrl: true, shift: true, cmd: 'csv:insert-cols', description: 'Insert Column Right' },
        { key: '+', ctrl: true, shift: true, cmd: 'csv:insert-cols' },
        { key: ':', ctrl: true, shift: true, cmd: 'csv:insert-cols' },
        { key: '=', ctrl: true, shift: true, cmd: 'csv:insert-cols' },
        { key: '-', ctrl: true, shift: true, cmd: 'csv:delete-cols', description: 'Delete Column' },
        { key: '_', ctrl: true, shift: true, cmd: 'csv:delete-cols' },
        // Insert copied columns to the left of the selection.
        { key: 'v', ctrl: true, alt: true, cmd: 'csv:insert-copied-cols', description: 'Insert Copied Columns' }
    ],

    CSV_EDIT: [
        { key: 'e', ctrl: true, shift: true, cmd: 'app:toggle-view-mode', description: 'Toggle View Mode' },
        { key: 'Enter', cmd: 'csv:nav' },
        { key: 'Enter', shift: true, cmd: 'csv:nav' },
        { key: 'Tab', cmd: 'csv:nav' },
        { key: 'Tab', shift: true, cmd: 'csv:nav' },
        { key: 'Escape', cmd: 'csv:cancel' }
    ],

    SEARCH: [
        { key: 'e', alt: true, cmd: 'search:regex', description: 'Toggle Regex' },
        { key: 'c', alt: true, cmd: 'search:case', description: 'Toggle Case Sensitivity' },
        { key: 'w', alt: true, cmd: 'search:word', description: 'Toggle Word Match' },
        { key: 'p', alt: true, cmd: 'search:toggle-replace', description: 'Toggle Replace Mode' },
        { key: 'a', alt: true, cmd: 'search:replace-all', description: 'Replace All' },
        { key: 'Enter', cmd: 'search:execute', description: 'Search & Close' },
        { key: 'Enter', shift: true, cmd: 'search:prev', description: 'Find Previous' },
        { key: 'Escape', cmd: 'search:close', description: 'Close Search' }
    ],

    MARKDOWN: [
        { key: 'Enter', ctrl: true, cmd: 'md:save', description: 'Save & Close' },
        { key: 's', ctrl: true, cmd: 'md:save-progress', description: 'Save (keep editing)' },
        { key: 'Escape', cmd: 'md:cancel', description: 'Cancel & Close' },
        { key: '?', ctrl: true, cmd: 'md:shortcut-guide', description: 'Shortcut Guide' },
        { key: '/', ctrl: true, shift: true, cmd: 'md:shortcut-guide' },
        // Formatting — these map to the toolbar tools by key+shift
        // (see the `tools` array in MarkdownView.applyFormat).
        { key: 'b', ctrl: true, cmd: 'md:format', description: 'Bold' },
        { key: 'i', ctrl: true, cmd: 'md:format', description: 'Italic' },
        { key: 'k', ctrl: true, cmd: 'md:format', description: 'Link' },
        { key: 'u', ctrl: true, shift: true, cmd: 'md:format', description: 'List' },
        { key: 'o', ctrl: true, shift: true, cmd: 'md:format', description: 'Numbered List' },
        { key: 't', ctrl: true, shift: true, cmd: 'md:format', description: 'Task List' },
        { key: 'q', ctrl: true, shift: true, cmd: 'md:format', description: 'Quote' },
        { key: 'j', ctrl: true, shift: true, cmd: 'md:format', description: 'Code Block' },
        { key: '-', ctrl: true, shift: true, cmd: 'md:format', description: 'Horizontal Rule' },
        { key: 'e', ctrl: true, shift: true, cmd: 'app:toggle-view-mode', description: 'Toggle View Mode' },
        // Documentation-only (no cmd): the edit modal handles these itself, on
        // its own overlay, so they work whichever pane has the focus.
        { key: 'F11', description: 'Full screen (and back)' },
        { key: 'f', ctrl: true, alt: true, description: 'Full screen (and back)' },
        { key: 'l', ctrl: true, alt: true, description: 'Side by side / Stacked' },
        // Tapping Alt — pressed and released on its own — reveals a letter or
        // number on every toolbar button; pressing it applies that format.
        { key: 'Alt', description: 'Show toolbar format hints (tap Alt)' }
    ],

    // Documentation only (no cmd): the table in the Markdown view edits its
    // cells in place, and MarkdownTableEdit reads these keys itself.
    MARKDOWN_TABLE: [
        { key: 'Enter', description: 'Commit and move to the cell below' },
        { key: 'Tab', description: 'Commit and move to the next cell (adds a row after the last)' },
        { key: 'Enter', shift: true, description: 'Line break in the cell' },
        { key: 'Escape', description: 'Cancel the cell / end the selection' },
        { key: 'Arrows', shift: true, description: 'Select cells (from the edge of the cell)' },
        { key: 'Space', shift: true, description: 'Select the whole rows' },
        { key: 'a', ctrl: true, description: 'Select the whole table' },
        { key: 'Delete', description: 'Clear the selected cells' },
        // Rows without Shift, columns with it.
        { key: ';', ctrl: true, description: 'Insert rows below (columns when whole columns are selected)' },
        { key: '-', ctrl: true, description: 'Delete the selected rows (or whole columns)' },
        { key: ';', ctrl: true, shift: true, description: 'Insert columns to the right' },
        { key: '-', ctrl: true, shift: true, description: 'Delete the selected columns' },
        { key: 'Arrows', ctrl: true, description: 'Move to the cell in that direction' },
        { key: 'c', ctrl: true, description: 'Copy the selected cells (pastes into Excel)' },
        { key: 'x', ctrl: true, description: 'Cut the selected cells' },
        { key: 'v', ctrl: true, description: 'Paste cells from Excel' },
        { key: 'F2', description: 'Edit the block as text' }
    ],

    // Documentation only (no cmd): the terminal keeps the keyboard, so
    // TerminalPanes.js (splitKey) reads these itself.
    TERMINAL: [
        { key: '+', alt: true, shift: true, description: 'Split to the right' },
        { key: '-', alt: true, shift: true, description: 'Split downward' },
        { key: 'Arrows', ctrl: true, alt: true, description: 'Move to the pane in that direction' }
    ],

    MARKDOWN_BLOCK: [
        { key: 'ArrowUp', cmd: 'md-block:nav', description: 'Previous Block' },
        { key: 'ArrowDown', cmd: 'md-block:nav', description: 'Next Block' },
        { key: 'ArrowUp', shift: true, cmd: 'md-block:extend', description: 'Extend Selection Up' },
        { key: 'ArrowDown', shift: true, cmd: 'md-block:extend', description: 'Extend Selection Down' },
        { key: 'ArrowUp', alt: true, cmd: 'md-block:move', description: 'Move Block Up' },
        { key: 'ArrowDown', alt: true, cmd: 'md-block:move', description: 'Move Block Down' },
        // Enter edits the block where it stands; F2 opens the modal.
        { key: 'Enter', cmd: 'md-block:edit-inline', description: 'Edit Block in Place' },
        { key: 'F2', cmd: 'md-block:edit', description: 'Edit Block' },
        // Deleting a block used to mean opening it, clearing the text and
        // saving. Ctrl+click or Shift+arrow first to remove several at once.
        { key: 'Delete', cmd: 'md-block:delete', description: 'Delete Block(s)' },
        { key: 'Backspace', cmd: 'md-block:delete', description: 'Delete Block(s)' }
    ],
    AI_REVIEW: [
        { key: 'a', alt: true, cmd: 'ai-review:accept', description: 'Accept Change' },
        { key: 'r', alt: true, cmd: 'ai-review:reject', description: 'Reject Change' },
        { key: 'p', alt: true, cmd: 'ai-review:prev', description: 'Previous Change' },
        { key: 'n', alt: true, cmd: 'ai-review:next', description: 'Next Change' },
        { key: 'Escape', cmd: 'ai-review:cancel', description: 'Cancel Review' }
    ],

    STRUCTURE_EDIT: [
        { key: 's', ctrl: true, cmd: 'structure:save', description: 'Apply and Save' }
    ]
};
