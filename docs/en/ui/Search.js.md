# Search.js — Find & Replace System

## Purpose
In-file find & replace with regex, case sensitivity, word match, and regex templates.

## File Info
- **Path**: `src/modules/ui/Search.js` (1808 lines)

## Key Features

| Feature | Description |
|---------|-------------|
| Search panel | Ctrl+F to open |
| Replace mode | Alt+P toggle |
| Regex | Alt+E toggle |
| Case sensitive | Alt+C toggle |
| Word match | Alt+W toggle |
| Replace all | Alt+A |
| Replace & next | Enter in the replace box, or Alt+Enter |
| Find box while the replace row shows | Enter / Shift+Enter only move to the next / previous hit; the dock stays open |

## Branch Logic

| Condition | Action |
|-----------|--------|
| 0 results | Show "Not found" |
| CSV grid mode | Switch to cell-level search |
| View with `findInPage` (JH Doc preview) | The view searches inside its frame and answers later. Replace works only in the source |
| Replacing while the cursor is off the current hit | Moves to the next hit from the cursor; the following press replaces |
| No file open | Disable search |