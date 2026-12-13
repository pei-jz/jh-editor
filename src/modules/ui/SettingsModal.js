import { invoke } from '@tauri-apps/api/core';
import { shortcuts } from '../core/ShortcutManager.js';
import { icon as svgIcon, iconEl } from './Icons.js';
import * as Layout from '../core/Layout.js';
import { EL } from '../core/Constants.js';
import { State } from '../core/Store.js';
import { Toast } from './Toast.js';
import { initFolderJumpSettings } from './FolderJumpSettings.js';
import { terminalManager } from './TerminalManager.js';
import { MarkdownTemplates } from '../utils/MarkdownTemplates.js';
import { Snippets, DEFAULT_CATEGORY } from './Snippets.js';
import { RegexPresets, DEFAULT_CATEGORY as REGEX_DEFAULT_CATEGORY } from './RegexPresets.js';
import { showConfirm } from './Dialog.js';
import { SCOPES, getScope, setScope } from '../ai/ContextScope.js';
import { isLocalSuggestEnabled, setLocalSuggestEnabled } from './InlineCompletion.js';
import { aiEnabled, setAiEnabled } from '../utils/AiPrefs.js';
import { renderJhDocMcpSettings } from './JhDocMcpSettings.js';
import { explorerListsFolders, explorerOpensOn, folderTabOpensPinned, setExplorerListsFolders, setExplorerOpensOn, setFolderTabOpensPinned } from '../utils/ExplorerPrefs.js';
import {
    getLargeFileThresholdMB, setLargeFileThresholdMB,
    MIN_THRESHOLD_MB, MAX_THRESHOLD_MB,
} from '../utils/LargeFileSetting.js';
import {
    getGrepMaxMatches, setGrepMaxMatches, MIN_GREP_MAX_MATCHES, MAX_GREP_MAX_MATCHES,
} from '../utils/GrepSetting.js';
import { getLanguage, setLanguage, t } from '../utils/I18n.js';
import { initSettingsSections } from '../views/SettingsView.js';
import { showWelcomeScreen, hideWelcomeScreen } from './WelcomeScreen.js';
import { FAMILIES, themeClasses, isKnownTheme } from '../utils/Themes.js';
import { syncNativeBackground } from '../utils/NativeBackground.js';
import { getProseFont, setProseFont, getProseSize, setProseSize } from '../utils/ProseFont.js';
import {
    globalFamily, setGlobalFamily, themeMode, setThemeMode,
    workspaceTheme, setWorkspaceTheme, workspaceMode, setWorkspaceMode, effectiveTheme, noteAppliedTheme,
} from '../utils/WorkspaceTheme.js';
import {
    terminalScrollback, setTerminalScrollback, SCROLLBACK_MIN, SCROLLBACK_MAX,
} from '../utils/TerminalPrefs.js';

/**
 * Fill in the About block at the bottom of the General tab.
 *
 * There was previously nowhere in the running app to find out which build you
 * were using, which made every bug report start with a round trip asking. The
 * Copy button exists for the same reason: the point is that the version reaches
 * the report, not that the user reads it off the screen and retypes it.
 *
 * Values are read at runtime from the Tauri APIs rather than baked in, so they
 * cannot drift from the binary the user is actually running. Everything here is
 * best-effort: outside a Tauri shell (unit tests, a plain browser) the fields
 * stay at their placeholder instead of throwing.
 */
async function initAboutSection() {
    const versionEl = document.getElementById('about-version');
    const platformEl = document.getElementById('about-platform');
    const tauriEl = document.getElementById('about-tauri');
    const copyBtn = document.getElementById('about-copy-btn');
    if (!versionEl) return;

    let version = '';
    let tauriVersion = '';
    let platform = '';

    try {
        const app = await import('@tauri-apps/api/app');
        version = await app.getVersion();
        tauriVersion = await app.getTauriVersion();
    } catch (_) { /* not running inside Tauri */ }

    try {
        const os = await import('@tauri-apps/plugin-os');
        const [name, arch] = await Promise.all([os.platform(), os.arch()]);
        platform = `${name} ${arch}`;
    } catch (_) {
        platform = (typeof navigator !== 'undefined' && navigator.platform) || '';
    }

    if (version) versionEl.textContent = `v${version}`;
    if (platformEl && platform) platformEl.textContent = platform;
    if (tauriEl && tauriVersion) tauriEl.textContent = tauriVersion;

    initUpdateCheck();

    if (copyBtn) {
        copyBtn.onclick = async () => {
            const lines = [
                `J.H Editor v${version || 'unknown'}`,
                `Platform: ${platform || 'unknown'}`,
                `Tauri: ${tauriVersion || 'unknown'}`,
            ].join('\n');
            try {
                const clip = await import('@tauri-apps/plugin-clipboard-manager');
                await clip.writeText(lines);
                Toast.show(t('Version info copied'));
            } catch (_) {
                try {
                    await navigator.clipboard.writeText(lines);
                    Toast.show(t('Version info copied'));
                } catch (e) {
                    Toast.show(t('Could not copy — select the text above instead'), 'error');
                }
            }
        };
    }
}

/**
 * 「更新を確認」ボタン。
 *
 * 起動時に黙って確認して再起動する作りにはしていない。入力中に勝手に
 * 再起動するエディタは、1 バージョン古いエディタより悪い。押したときだけ
 * 動き、見つかっても適用するかどうかは本人が決める。
 *
 * 更新の完全性はプラグイン側が担保する。配信された更新にプロジェクトの
 * 秘密鍵による署名がなければインストールされないので、配布物にコード署名が
 * ないこととは無関係に、偽の更新を掴まされることはない。
 *
 * Tauri の外（単体テスト、素のブラウザ）ではボタン自体を隠す。押しても
 * 何も起きないボタンを置くより、無いほうがましだから。
 *
 * 判定は import の成否ではなく IPC の有無で行う。プラグインは Vite が
 * バンドルするので import は素のブラウザでも「成功」し、失敗するのは
 * 実際に呼んだときの IPC —— つまり import の try/catch では検出できない。
 */
function inTauri() {
    return typeof window !== 'undefined' && !!window.__TAURI_INTERNALS__;
}

async function initUpdateCheck() {
    const btn = document.getElementById('about-update-btn');
    if (!btn) return;

    if (!inTauri()) {
        btn.style.display = 'none';
        return;
    }
    // 明示的に戻す。隠すだけで戻さないと、この関数は一度でも Tauri の外で
    // 走った後は二度とボタンを出せなくなる —— 起動が一度きりの本番では
    // 起きないが、状態の片道通行はいずれ誰かを困らせる。
    btn.style.display = '';

    // インストールされた実体でなければ、更新は成功したように見えて何も
    // 変わらない。更新はインストーラを登録済みの場所へ展開するので、いま
    // 動いているポータブルな exe はそのまま残り、次に起動するのも同じ古い
    // ビルドになる。エラーも出ないので、更新できたと思い込むことになる。
    // 押せば黙って外れる導線は置かない。
    try {
        const installed = await invoke('is_installed');
        // どちらとして動いているかを出す。名前を分けても、起動してしまえば
        // 見分けは付かない。更新ボタンの有無から推測させるより、書く。
        const kind = document.getElementById('about-install-kind');
        if (kind) kind.textContent = installed ? t('Installed') : t('Portable');

        if (!installed) {
            btn.style.display = 'none';
            const note = document.getElementById('about-portable-note');
            if (note) note.style.display = '';
            return;
        }
    } catch (e) {
        // 判定できないときは更新させない。誤って古いままにするほうが、
        // 更新したつもりで別の場所へ展開させるより害が小さい。
        console.warn('Could not tell whether this is an installed build', e);
        btn.style.display = 'none';
        return;
    }

    let check = null;
    try {
        ({ check } = await import('@tauri-apps/plugin-updater'));
    } catch (e) {
        console.warn('Updater plugin unavailable', e);
        btn.style.display = 'none';
        return;
    }

    let busy = false;
    btn.onclick = async () => {
        if (busy) return;
        busy = true;
        const label = btn.textContent;
        btn.disabled = true;
        btn.textContent = t('Checking…');
        try {
            const update = await check();
            if (!update) {
                Toast.show(t('You are on the latest version.'));
                return;
            }
            const ok = await showConfirm(
                t('Version {v} is available. Download and install it now?', { v: update.version }),
                { title: t('Update Available') },
            );
            if (!ok) return;

            btn.textContent = t('Downloading…');
            await update.downloadAndInstall();

            // 再起動しないと更新は反映されない。未保存の作業を巻き込まない
            // よう、閉じる前に本人に確認する —— onCloseRequested は
            // relaunch() では走らないため、ここで聞くしかない。
            const restart = await showConfirm(
                t('The update is installed. Restart now to use it?'),
                { title: t('Update Available') },
            );
            if (restart) {
                const { relaunch } = await import('@tauri-apps/plugin-process');
                await relaunch();
            }
        } catch (e) {
            console.error('Update check failed', e);
            Toast.show(t('Could not check for updates: {msg}', { msg: (e && e.message) || String(e) }), 'error');
        } finally {
            busy = false;
            btn.disabled = false;
            btn.textContent = label;
        }
    };
}

export function initSettingsModal() {
    const modal = EL.settingsModal.overlay;
    const openBtn = EL.settingsBtn;
    const themeSelector = EL.settingsModal.themeSelector;
    const { tabs, panes, agent } = EL.settingsModal;


    if (!modal) return;

    // Inject Styles for Layout
    const styleId = 'settings-layout-style';
    if (!document.getElementById(styleId)) {
        const style = document.createElement('style');
        style.id = styleId;
        style.innerHTML = `
            .settings-content.sidebar-layout {
                display: flex;
                width: 100% !important;
                height: 100% !important;
                max-width: 100% !important;
                padding: 0 !important; /* Sidebar handles padding */
                overflow: hidden;
                background: var(--bg-color);
                border: 0;
                border-radius: 0;
                box-shadow: none;
            }

            /* Sidebar */
            .settings-sidebar {
                width: 220px;
                background: var(--bg-color-secondary);
                border-right: 1px solid var(--border-color);
                display: flex;
                flex-direction: column;
                flex-shrink: 0;
            }
            .sidebar-header {
                padding: 12px 20px; /* Reduced from 20px */
                border-bottom: 1px solid var(--border-color);
            }
            .sidebar-header h3 {
                margin: 0;
                font-size: 1.1em;
            }
            .settings-tabs {
                display: flex;
                flex-direction: column;
                padding: 5px 0;
            }
            .settings-tab {
                padding: 10px 20px;
                cursor: pointer;
                transition: all 0.2s;
                font-size: 0.9em;
                border-left: 3px solid transparent;
                opacity: 0.7;
            }
            .settings-tab:hover {
                background: rgba(255,255,255,0.05);
                opacity: 1;
            }
            .settings-tab.active {
                background: rgba(var(--primary-color-rgb), 0.1);
                border-left-color: var(--primary-color);
                color: var(--primary-color);
                font-weight: bold;
                opacity: 1;
            }

            /* Main Content Area */
            .settings-main {
                flex: 1;
                display: flex;
                flex-direction: column;
                min-width: 0;
                background: var(--bg-color);
            }
            .settings-main-header {
                padding: 10px 20px; /* Reduced from 15px 25px */
                border-bottom: 1px solid var(--border-color);
                display: flex;
                justify-content: space-between;
                align-items: center;
                background: var(--bg-color-secondary);
            }
            .settings-main-header h4 {
                margin: 0;
                font-size: 1.0em;
            }
            .close-btn {
                background: none;
                border: none;
                font-size: 20px;
                color: var(--text-color);
                opacity: 0.5;
                cursor: pointer;
                line-height: 1;
            }
            .close-btn:hover {
                opacity: 1;
            }

            .settings-panes {
                flex: 1;
                overflow-y: auto;
                padding: 16px 24px;
            }
            /* The tab can be very wide, and a label and its control drifting
               apart across the whole of it stop reading as one row. */
            .settings-pane { max-width: 1000px; }

            /* A folding group of settings. */
            .settings-section { border-bottom: 1px solid var(--border-color); }
            .settings-section > summary {
                display: flex;
                align-items: center;
                gap: 8px;
                padding: 12px 4px;
                cursor: pointer;
                list-style: none;
                user-select: none;
                color: var(--primary-color);
                font-size: 0.9em;
                font-weight: 600;
            }
            .settings-section > summary::-webkit-details-marker { display: none; }
            .settings-section > summary::after {
                content: '';
                margin-left: auto;
                width: 6px;
                height: 6px;
                border-right: 1.5px solid currentColor;
                border-bottom: 1.5px solid currentColor;
                transform: rotate(-45deg);
                transition: transform .12s;
                opacity: .7;
            }
            .settings-section[open] > summary::after { transform: rotate(45deg); }
            .settings-section > summary:hover { background: var(--hover-color); }
            .settings-section-body { padding: 10px 4px 14px; }
            

            .settings-option {
                display: flex;
                justify-content: space-between;
                align-items: center;
                margin-bottom: 20px;
            }
            .settings-option label {
                flex: 1;
                margin-right: 20px;
                font-size: 0.95em;
            }
            .settings-option input:not([type="checkbox"]), 
            .settings-option select {
                width: 400px !important;
                box-sizing: border-box;
                padding: 8px;
                background: var(--bg-tertiary);
                color: var(--text-color);
                border: 1px solid var(--border-color);
                border-radius: 4px;
            }
            .settings-description {
                font-size: 0.85em;
                opacity: 0.7;
                margin-top: -15px;
                margin-bottom: 20px;
            }
        `;
        document.head.appendChild(style);
    }

    // Build the picker from the registry rather than from markup: a family
    // added to Themes.js appears here without anyone remembering to add an
    // <option>, and the label goes through t() like every other string.
    const addFamilyOptions = (select) => {
        for (const fam of FAMILIES) {
            const opt = document.createElement('option');
            opt.value = fam.id;
            opt.textContent = t(fam.label);
            opt.setAttribute('data-i18n', fam.label);
            select.appendChild(opt);
        }
    };
    if (themeSelector && !themeSelector.options.length) addFamilyOptions(themeSelector);

    // Mode is three buttons in a row rather than a select: the three choices
    // are short and seen side by side, the way a mode is usually picked.
    const modeSwitch = document.getElementById('theme-mode-switch');
    const showMode = (group, mode) => {
        if (!group) return;
        for (const btn of group.querySelectorAll('button[data-mode]')) {
            const on = btn.dataset.mode === mode;
            btn.classList.toggle('is-on', on);
            btn.setAttribute('aria-checked', String(on));
        }
    };
    const syncThemeSelectors = () => {
        if (themeSelector) themeSelector.value = globalFamily();
        showMode(modeSwitch, themeMode());
    };

    applyTheme(effectiveTheme(State.currentDir));
    syncThemeSelectors();

    // This workspace's own theme and mode, behind a checkbox. Unticked, the
    // workspace stores nothing and simply follows the rows above; ticking it
    // copies them in, so nothing changes on screen until one is changed.
    const wsOverride = document.getElementById('workspace-theme-override');
    const wsRows = document.getElementById('workspace-theme-rows');
    const wsThemeSelector = document.getElementById('workspace-theme-selector');
    if (wsThemeSelector && !wsThemeSelector.options.length) addFamilyOptions(wsThemeSelector);
    const wsModeSwitch = document.getElementById('workspace-mode-switch');
    const syncWorkspaceThemeSelector = () => {
        const dir = State.currentDir;
        const own = !!dir && !!(workspaceTheme(dir) || workspaceMode(dir));
        if (wsOverride) {
            wsOverride.disabled = !dir;
            wsOverride.checked = own;
        }
        if (wsRows) wsRows.hidden = !own;
        if (wsThemeSelector) wsThemeSelector.value = (dir && workspaceTheme(dir)) || globalFamily();
        showMode(wsModeSwitch, (dir && workspaceMode(dir)) || themeMode());
    };
    syncWorkspaceThemeSelector();
    if (wsOverride) {
        wsOverride.onchange = (e) => {
            const dir = State.currentDir;
            if (!dir) return;
            setWorkspaceTheme(dir, e.target.checked ? globalFamily() : null);
            setWorkspaceMode(dir, e.target.checked ? themeMode() : null);
            syncWorkspaceThemeSelector();
            applyTheme(effectiveTheme(dir));
        };
    }
    if (wsThemeSelector) {
        wsThemeSelector.onchange = (e) => {
            if (!State.currentDir) return;
            setWorkspaceTheme(State.currentDir, e.target.value);
            applyTheme(effectiveTheme(State.currentDir));
        };
    }
    if (wsModeSwitch) {
        wsModeSwitch.onclick = (e) => {
            const btn = e.target.closest('button[data-mode]');
            if (!btn || !State.currentDir) return;
            setWorkspaceMode(State.currentDir, btn.dataset.mode);
            showMode(wsModeSwitch, btn.dataset.mode);
            applyTheme(effectiveTheme(State.currentDir));
        };
    }

    const scrollbackInput = document.getElementById('terminal-scrollback-input');
    if (scrollbackInput) {
        scrollbackInput.min = String(SCROLLBACK_MIN);
        scrollbackInput.max = String(SCROLLBACK_MAX);
        scrollbackInput.value = String(terminalScrollback());
        scrollbackInput.addEventListener('change', () => {
            const lines = setTerminalScrollback(scrollbackInput.value);
            scrollbackInput.value = String(lines);
            terminalManager.applyScrollback(lines);
        });
    }

    initFolderJumpSettings();

    // View Mode Selector
    const viewModeSelector = document.getElementById('view-mode-selector');
    const fontSizeInput = document.getElementById('font-size-input');
    const fontFamilySelector = document.getElementById('font-family-selector');
    const languageSelector = document.getElementById('language-selector');

    // Load saved font family
    const savedFont = localStorage.getItem('settings_fontFamily') || 'consolas';
    applyFontFamily(savedFont);
    // The three legacy values are keys, not font names. Showing "consolas" in a
    // field that otherwise holds real family names reads as a mistake, so leave
    // it empty and let the placeholder describe the default.
    if (fontFamilySelector) {
        fontFamilySelector.value = LEGACY_FONTS[savedFont] ? '' : savedFont;
    }

    // Language
    if (languageSelector) {
        languageSelector.value = getLanguage();
        languageSelector.onchange = (e) => {
            setLanguage(e.target.value);
            // This tab's own name is in the language just left.
            if (window.app && window.app.renderTabs) window.app.renderTabs();
        };
    }

    initAboutSection();

    // Font Size Logic
    if (fontSizeInput) {
        const currentSize = localStorage.getItem('settings_fontSize') || '11.5';
        fontSizeInput.value = currentSize;

        fontSizeInput.addEventListener('change', (e) => {
            const newSize = e.target.value;
            Layout.saveFontSize(newSize);
        });
    }

    // Document (Markdown) font
    const proseFontSelector = document.getElementById('prose-font-selector');
    if (proseFontSelector) {
        proseFontSelector.value = getProseFont();
        proseFontSelector.addEventListener('change', (e) => {
            proseFontSelector.value = setProseFont(e.target.value);
        });
    }
    // Blank = automatic (follows the editor size, never below 15px).
    const proseSizeInput = document.getElementById('prose-size-input');
    if (proseSizeInput) {
        const size = getProseSize();
        proseSizeInput.value = size === null ? '' : String(size);
        proseSizeInput.addEventListener('change', (e) => {
            const stored = setProseSize(e.target.value);
            proseSizeInput.value = stored === null ? '' : String(stored);
            // Book mode repaginates on this, as it does for the editor size.
            window.dispatchEvent(new CustomEvent('fontSettingsChanged', { detail: { proseSize: stored } }));
        });
    }

    // Large-file threshold
    const largeFileInput = EL.largeFileThresholdInput;
    if (largeFileInput) {
        largeFileInput.min = String(MIN_THRESHOLD_MB);
        largeFileInput.max = String(MAX_THRESHOLD_MB);
        largeFileInput.value = String(getLargeFileThresholdMB());
        largeFileInput.addEventListener('change', () => {
            // Write back what was actually stored, so a value out of range
            // corrects itself in the box instead of lying about what is set.
            largeFileInput.value = String(setLargeFileThresholdMB(largeFileInput.value));
        });
    }

    // Search result limit
    const grepLimitInput = document.getElementById('grep-max-matches');
    if (grepLimitInput) {
        grepLimitInput.min = String(MIN_GREP_MAX_MATCHES);
        grepLimitInput.max = String(MAX_GREP_MAX_MATCHES);
        grepLimitInput.value = String(getGrepMaxMatches());
        grepLimitInput.addEventListener('change', () => {
            grepLimitInput.value = String(setGrepMaxMatches(grepLimitInput.value));
        });
    }

    // Tab Switching
    if (tabs) {
        tabs.forEach(tab => {
            tab.onclick = () => {
                const target = tab.dataset.tab;
                
                // Update Pane Title
                const titleEl = document.getElementById('settings-pane-title');
                if (titleEl) titleEl.textContent = tab.textContent;

                // Update UI state
                tabs.forEach(other => other.classList.remove('active'));
                tab.classList.add('active');

                // Hide all panes
                Object.values(panes).forEach(p => {
                    if (p) p.style.display = 'none';
                });

                // Show target pane
                if (panes[target]) {
                    panes[target].style.display = 'block';

                    // Specific logic when tab opens
                    // Only load if not already initialized to prevent wiping unsaved changes
                    if (target === 'agent' && !agent.container.innerHTML) loadAgentSettings();
                    if (target === 'keybindings' && !document.getElementById('shortcut-list-container').innerHTML) loadKeybindingSettings();
                    if (target === 'templates') renderTemplateSettings();
                    if (target === 'snippets') renderSnippetSettings();
                    if (target === 'regex') renderRegexSettings();
                }
            };
        });
    }



    // --- Agent Settings ---
    const loadAgentSettings = () => {
        renderAgentSettings();
    };

    const renderAgentSettings = () => {
        const container = agent.container;
        if (!container) return;

        // AI is off until it is turned on here (utils/AiPrefs.js). Off, this tab
        // shows the switch and the local suggestions only: no connection status,
        // because showing one means probing for the agent, which is exactly
        // what off promises not to do.
        const aiOn = aiEnabled();
        container.innerHTML = `
            <div class="settings-section-title">${t('AI Features')}</div>
            <div class="settings-option">
                <label for="ai-enabled">${t('Use AI features (J.H AI Agent)')}</label>
                <input type="checkbox" id="ai-enabled"${aiOn ? ' checked' : ''}>
            </div>
            <div class="settings-description" style="margin-bottom:20px;">
                ${t('While this is off, J.H Editor does not look for or connect to J.H AI Agent, and the AI commands and buttons are hidden. Turn it on only if you use J.H AI Agent.')}
            </div>
            ${aiOn ? `
            <div class="settings-section-title">Agent Integration</div>

            <div id="agent-conn-status" style="margin-bottom:15px; padding:10px 12px; border-radius:6px; background:rgba(0,180,255,0.07); border:1px solid rgba(0,180,255,0.25); font-size:12px;">
                <strong class="jh-icon-row">${svgIcon('search', { size: 13 })}Discovering connection…</strong>
            </div>

            <div class="settings-description" style="margin-bottom:15px; padding:8px; background:rgba(0,200,150,0.05); border-left:3px solid rgba(0,200,150,0.5); font-size:12px;">
                <strong>Nothing to set up.</strong> This editor asks J.H AI Agent for permission the first time it needs it; approve the request there.
                The setting below is a <em>manual override</em> for a dev build or a second instance on another port.
            </div>

            <div class="settings-option">
                <label>Agent URL (override)</label>
                <input type="text" id="ai-agent-url" value="${localStorage.getItem('settings_aiAgentUrl') || localStorage.getItem('settings_aiExternalAgentUrl') || ''}" placeholder="http://localhost:14300" style="width:300px !important;">
            </div>
            <div class="settings-description" style="margin-bottom:20px;">
                Only the PORT is read from this. Leave it blank to discover the running agent.
                <br>There is no token to enter any more: this editor asks the agent for
                permission and holds what it is given in memory, so nothing is stored here
                that could be copied out of a settings file.
            </div>

            <div class="settings-section-title">Context Scope</div>

            <div class="settings-description" style="margin-bottom:12px; padding:8px; background:rgba(255,180,0,0.06); border-left:3px solid rgba(255,180,0,0.55); font-size:12px;">
                How much of the editor the AI may read. The agent PULLS this itself while a task
                runs — it is not sent unless a tool asks for it, and nothing here is sent when no
                task is running. Personal notes are excluded at every level.
            </div>

            <div id="ai-scope-list" style="display:flex; flex-direction:column; gap:2px; margin-bottom:20px;"></div>
            ` : ''}

            <div class="settings-section-title">Inline Suggestions</div>
            <div class="settings-description" style="margin-bottom:12px;">
                Ghost text after the cursor. <strong>Tab</strong> accepts, <strong>Esc</strong> dismisses.
            </div>

            <div class="settings-option">
                <label for="local-inline-suggest">Complete from this file</label>
                <input type="checkbox" id="local-inline-suggest">
            </div>
            <div class="settings-description" style="margin-bottom:18px;">
                Completes the line from a matching line elsewhere in the file, or the word from a
                word already used in it. Answers in well under a frame and sends nothing anywhere.
            </div>

            <div class="settings-description" style="margin-bottom:20px;">
                There is no AI behind this: a model round trip takes seconds, and a suggestion that
                arrives after the cursor has moved is thrown away. For AI help on a specific piece of
                text, select it and use <strong>Inline AI</strong>, where you ask and it is worth the wait.
            </div>

            <div id="jhdoc-mcp-settings"></div>
        `;
        // Not tied to the AI switch above: this is for Claude, not J.H AI Agent.
        // Drawing it only looks at local files and runs `node --version`; the
        // config is written only when the user presses Register.
        renderJhDocMcpSettings(container.querySelector('#jhdoc-mcp-settings'));

        // Every other setting takes effect as it is changed, and this one now does
        // too. It was what the dialog's whole "Save & Apply" button came down to.
        const aiToggle = container.querySelector('#ai-enabled');
        if (aiToggle) {
            aiToggle.onchange = () => {
                setAiEnabled(aiToggle.checked);
                renderAgentSettings();
            };
        }

        const agentUrlInput = container.querySelector('#ai-agent-url');
        if (agentUrlInput) agentUrlInput.onchange = saveAgentSettings;

        const localToggle = container.querySelector('#local-inline-suggest');
        if (localToggle) {
            localToggle.checked = isLocalSuggestEnabled();
            localToggle.onchange = () => setLocalSuggestEnabled(localToggle.checked);
        }

        // Radios rather than a <select>: each level needs its consequence spelled
        // out next to it, and a dropdown hides four of the five while you choose.
        const scopeList = container.querySelector('#ai-scope-list');
        if (scopeList) {
            const current = getScope();
            for (const s of SCOPES) {
                const row = document.createElement('label');
                row.style.cssText = 'display:flex; gap:8px; align-items:flex-start; padding:7px 8px;'
                    + ' border:1px solid var(--border-color); border-radius:5px; cursor:pointer;'
                    + (s.id === current ? ' background:var(--bg-active);' : '');
                const radio = document.createElement('input');
                radio.type = 'radio';
                radio.name = 'ai-context-scope';
                radio.value = s.id;
                radio.checked = s.id === current;
                radio.style.marginTop = '2px';
                radio.onchange = () => {
                    setScope(s.id);
                    // Repaint so the highlight follows the choice.
                    for (const el of scopeList.children) {
                        el.style.background = el.querySelector('input').checked
                            ? 'var(--bg-active)' : 'transparent';
                    }
                };
                const text = document.createElement('div');
                const name = document.createElement('div');
                name.textContent = `${s.rank}. ${s.label}`;
                name.style.cssText = 'font-size:12px; font-weight:600;';
                const hint = document.createElement('div');
                hint.textContent = s.hint;
                hint.style.cssText = 'font-size:11px; opacity:0.7; margin-top:2px; line-height:1.45;';
                text.append(name, hint);
                row.append(radio, text);
                scopeList.appendChild(row);
            }
        }

        // Run discovery probe + display result so the user can tell at a glance
        // whether the agent is reachable and which config source is active.
        // Only with AI on: off means not looking for the agent at all.
        if (aiOn) (async () => {
            try {
                const { getConnectionConfig, isAgentReachable } = await import('../ai/ConnectionConfig.js');
                const cfg = await getConnectionConfig({ force: true });
                const reachable = await isAgentReachable(2000);
                const status = container.querySelector('#agent-conn-status');
                if (!status) return;
                const sourceLabel = cfg.source === 'localStorage'
                    ? 'localStorage override'
                    : cfg.source === 'fallback'
                        ? 'fallback (no config found)'
                        : `auto-discovered (${cfg.source})`;
                const dotColor = reachable ? '#3cb371' : '#d9534f';
                const stateLabel = reachable
            ? svgIcon('check-circle', { size: 12 }) + ' Reachable'
            : svgIcon('x-circle', { size: 12 }) + ' Not responding';
                status.innerHTML = `
                    <div style="display:flex; align-items:center; gap:8px;">
                        <span style="width:10px;height:10px;border-radius:50%;background:${dotColor};display:inline-block;"></span>
                        <strong>${stateLabel}</strong>
                        <span style="opacity:0.7; font-size:11px;">— ${sourceLabel}</span>
                    </div>
                    <div style="margin-top:4px; font-family:monospace; font-size:11px; opacity:0.75; word-break:break-all;">
                        ${cfg.hostUrl}
                    </div>
                `;
            } catch (e) {
                const status = container.querySelector('#agent-conn-status');
                if (status) {
                    status.innerHTML = `<span class="jh-icon-row" style="color:#d9534f;">${svgIcon('warning', { size: 12 })}Discovery failed: ${e.message || e}</span>`;
                }
            }
        })();
    };

    const saveAgentSettings = () => {
        // Persist Agent Settings to localStorage
        const agentUrl = document.getElementById('ai-agent-url');
        if (agentUrl) {
            const urlVal = agentUrl.value.trim();
            localStorage.setItem('settings_aiAgentUrl', urlVal);
            localStorage.setItem('settings_aiExternalAgentUrl', urlVal); // Compatibility
        }
        // The token override is gone along with the field. Clear anything an
        // older build stored: a stale credential in localStorage is read by
        // nothing now, which makes it pure exposure.
        try {
            localStorage.removeItem('settings_aiAgentToken');
            localStorage.removeItem('settings_aiExternalAgentToken');
        } catch (_) { /* private mode */ }

        // Invalidate the AI Agent connection cache so the next call re-discovers
        // settings (picks up the new override / cleared override immediately).
        (async () => {
            try {
                const { refreshConnectionConfig } = await import('../ai/ConnectionConfig.js');
                refreshConnectionConfig();
                const aiAgentModule = await import('../ai/AIAgent.js');
                aiAgentModule.default?.refreshClient?.();
            } catch (e) {
                console.warn('Failed to refresh AI agent client cache:', e);
            }
        })();

        // Notify other modules that Settings updated
        window.dispatchEvent(new CustomEvent('aiSettingsChanged'));
        Toast.success(`Agent Settings Saved!`);
    };

    // Modal Actions
    let openedOverWelcomeIn = null;
    if (openBtn) {
        openBtn.onclick = () => {
            if (viewModeSelector) {
                const isCompact = document.body.classList.contains('display-mode-compact');
                viewModeSelector.value = isCompact ? 'compact' : 'normal';
            }
            syncThemeSelectors();
            syncWorkspaceThemeSelector();
            if (scrollbackInput) scrollbackInput.value = String(terminalScrollback());
            const explorerOpen = document.getElementById('explorer-open-selector');
            if (explorerOpen) explorerOpen.value = explorerOpensOn();
            const folderList = document.getElementById('explorer-folder-list');
            if (folderList) folderList.checked = explorerListsFolders();
            const folderPinned = document.getElementById('folder-tab-pinned');
            if (folderPinned) folderPinned.checked = folderTabOpensPinned();

            // From the welcome screen there is no editor on screen to hold a tab.
            const welcome = document.getElementById('welcome-screen');
            if (welcome && getComputedStyle(welcome).display !== 'none') {
                openedOverWelcomeIn = State.currentDir;
                hideWelcomeScreen();
                const mainLayout = document.getElementById('main-layout');
                if (mainLayout) mainLayout.style.display = 'flex';
            }

            // Already open: just bring it forward, as it was left.
            if (window.app.openSettings()) return;

            // Reset to General Tab
            if (tabs && tabs[0]) tabs[0].click();

            // Force reload for first open? Or just leave it?
            // Let's clear to ensure fresh load when modal opens
            if (agent && agent.container) agent.container.innerHTML = '';
            const shortcutList = document.getElementById('shortcut-list-container');
            if (shortcutList) shortcutList.innerHTML = '';
        };
    }

    initSettingsSections();

    // Opened over the welcome screen and closed with nothing having happened since,
    // there is nothing to go back to but that. Opening a folder or a file in the
    // meantime means the editor is what there is now.
    window.addEventListener('settings-tab-closed', () => {
        const back = openedOverWelcomeIn !== null && openedOverWelcomeIn === State.currentDir
            && !State.openFiles.length && !State.rightOpenFiles.length;
        openedOverWelcomeIn = null;
        if (!back) return;
        const mainLayout = document.getElementById('main-layout');
        if (mainLayout) mainLayout.style.display = 'none';
        showWelcomeScreen();
    });

    if (themeSelector) {
        themeSelector.onchange = (e) => {
            setGlobalFamily(e.target.value);
            // A workspace with a theme of its own keeps it; the global one
            // shows wherever there is none.
            applyTheme(effectiveTheme(State.currentDir));
        };
    }

    if (modeSwitch) {
        modeSwitch.onclick = (e) => {
            const btn = e.target.closest('button[data-mode]');
            if (!btn) return;
            setThemeMode(btn.dataset.mode);
            showMode(modeSwitch, btn.dataset.mode);
            applyTheme(effectiveTheme(State.currentDir));
        };
    }

    // With the mode on "Match the system", the OS switching to dark at dusk
    // repaints the window then and there, not at the next launch. Either the
    // global mode or this workspace's own can be the one following it, so
    // the check is on what this window resolves to.
    try {
        window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', () => {
            if ((workspaceMode(State.currentDir) || themeMode()) === 'system') {
                applyTheme(effectiveTheme(State.currentDir));
            }
        });
    } catch (_) { /* no matchMedia: the mode is read at startup only */ }

    if (viewModeSelector) {
        viewModeSelector.onchange = (e) => {
            const mode = e.target.value;
            setCompactMode(mode === 'compact');
        };
    }

    const explorerOpenSelector = document.getElementById('explorer-open-selector');
    if (explorerOpenSelector) {
        explorerOpenSelector.onchange = (e) => setExplorerOpensOn(e.target.value);
    }
    const folderListToggle = document.getElementById('explorer-folder-list');
    if (folderListToggle) {
        folderListToggle.checked = explorerListsFolders();
        folderListToggle.onchange = (e) => setExplorerListsFolders(e.target.checked);
    }
    const folderPinnedToggle = document.getElementById('folder-tab-pinned');
    if (folderPinnedToggle) {
        folderPinnedToggle.checked = folderTabOpensPinned();
        folderPinnedToggle.onchange = (e) => setFolderTabOpensPinned(e.target.checked);
    }

    if (fontFamilySelector) {
        // Typed and left as-is, without picking from the list.
        fontFamilySelector.onchange = (e) => {
            const font = e.target.value;
            applyFontFamily(font);
            localStorage.setItem('settings_fontFamily', font);
        };
        populateFontList(fontFamilySelector);
    }

    // --- Keybindings ---
    let recordingSession = null;

    const stopRecording = () => {
        if (!recordingSession) return;
        window.removeEventListener('keydown', recordingSession.onKey, true);
        window.removeEventListener('mousedown', recordingSession.onClickOutside, true);
        window._isRecordingShortcut = false;
        recordingSession = null;
    };

    const startRecording = (shortcut, rowEl) => {
        if (recordingSession) stopRecording();

        const targetCell = rowEl.children[2];
        const originalContent = targetCell.innerHTML;
        targetCell.innerHTML = '<span style="background:var(--accent-color); color:white; padding:2px 6px; border-radius:3px;">Press keys...</span>';

        window._isRecordingShortcut = true;

        const onKey = (e) => {
            e.preventDefault();
            e.stopPropagation();

            // Ignore single modifier presses
            if (['Control', 'Shift', 'Alt', 'Meta'].includes(e.key)) return;

            const newMapping = {
                key: e.key,
                ctrl: e.ctrlKey || e.metaKey,
                shift: e.shiftKey,
                alt: e.altKey
            };

            shortcuts.updateShortcut(shortcut.id, newMapping);
            stopRecording();
            renderKeybindings(document.getElementById('shortcut-search')?.value);
        };

        const onClickOutside = (e) => {
            if (!rowEl.contains(e.target)) {
                targetCell.innerHTML = originalContent;
                stopRecording();
            }
        };

        recordingSession = { onKey, onClickOutside, targetCell, originalContent };

        window.addEventListener('keydown', onKey, true);
        window.addEventListener('mousedown', onClickOutside, true);
    };

    const renderKeybindings = (filter = '') => {
        const container = document.getElementById('shortcut-list-container');
        if (!container) return;

        container.innerHTML = '';

        const list = shortcuts.shortcuts.filter(s => {
            const term = filter.toLowerCase();
            return (
                (s.description || '').toLowerCase().includes(term) ||
                (s.cmd || '').toLowerCase().includes(term) ||
                (s.key || '').toLowerCase().includes(term) ||
                (s.scope || '').toLowerCase().includes(term)
            );
        });

        if (list.length === 0) {
            container.innerHTML = '<div style="padding:20px; text-align:center; opacity:0.5;">No shortcuts found.</div>';
            return;
        }

        const table = document.createElement('table');
        table.style.width = '100%';
        table.style.borderCollapse = 'collapse';
        table.innerHTML = `
            <thead style="position:sticky; top:0; background:var(--bg-color-secondary); z-index:1;">
                <tr>
                    <th style="padding:10px; border-bottom:1px solid var(--border-color); text-align:left;">Action</th>
                    <th style="padding:10px; border-bottom:1px solid var(--border-color); text-align:left;">Scope</th>
                    <th style="padding:10px; border-bottom:1px solid var(--border-color); text-align:left;">Shortcut</th>
                </tr>
            </thead>
            <tbody id="shortcut-table-body"></tbody>
        `;

        const tbody = table.querySelector('tbody');

        list.forEach(s => {
            const tr = document.createElement('tr');
            tr.style.cursor = 'pointer';
            tr.onmouseover = () => tr.style.background = 'rgba(255,255,255,0.05)';
            tr.onmouseout = () => tr.style.background = 'none';

            const keyText = [
                s.ctrl ? 'Ctrl' : '',
                s.alt ? 'Alt' : '',
                s.shift ? 'Shift' : '',
                s.key
            ].filter(Boolean).join(' + ');

            tr.innerHTML = `
                <td style="padding:8px; border-bottom:1px solid var(--border-color);">${s.description || s.cmd}</td>
                <td style="padding:8px; border-bottom:1px solid var(--border-color); font-size:0.8em; opacity:0.7;">${s.scope}</td>
                <td style="padding:8px; border-bottom:1px solid var(--border-color); font-family:monospace; color:var(--accent-color);">${keyText}</td>
            `;

            tr.onclick = () => startRecording(s, tr);
            tbody.appendChild(tr);
        });

        container.appendChild(table);
    };

    // --- Markdown Templates ---
    const renderTemplateSettings = () => {
        const container = document.getElementById('md-template-settings-container');
        if (!container) return;

        container.innerHTML = `
            <div class="settings-section-title">Markdown Templates</div>
            <div class="settings-description" style="margin-bottom:14px;">
                Templates are offered when creating a new Markdown file (Ctrl+N → Markdown).
                Every template except Blank can be deleted; deleted built-ins can be restored below.
                Your own templates are stored in this browser/profile.
            </div>
            <div style="margin-bottom:16px;">
                <button id="md-tpl-toggle-btn" class="primary-btn" style="padding:6px 18px;">+ Add Template</button>
            </div>
            <div id="md-tpl-form" style="display:none; margin-bottom:16px;">
                <div style="font-weight:bold; margin-bottom:6px; font-size:0.95em;">Register a new template</div>
                <div style="margin-bottom:10px;">
                    <label for="md-tpl-name" style="display:block; font-size:12px; margin-bottom:4px; opacity:0.8;">Name</label>
                    <input type="text" id="md-tpl-name" maxlength="60" placeholder="e.g. Weekly Report" style="width:100%; max-width:520px; box-sizing:border-box; padding:8px; background:var(--bg-color); color:var(--text-color); border:1px solid var(--border-color); border-radius:4px;">
                </div>
                <div style="margin-bottom:10px;">
                    <label for="md-tpl-content" style="display:block; font-size:12px; margin-bottom:4px; opacity:0.8;">Content</label>
                    <textarea id="md-tpl-content" placeholder="# Title\n\n…" style="width:100%; max-width:520px; min-height:160px; font-family:var(--font-mono, monospace); font-size:12px; padding:8px; background:var(--bg-color); color:var(--text-color); border:1px solid var(--border-color); border-radius:4px; resize:vertical; box-sizing:border-box;"></textarea>
                </div>
                <div style="display:flex; gap:8px;">
                    <button id="md-tpl-add-btn" class="primary-btn" style="padding:6px 18px;">Register</button>
                    <button id="md-tpl-cancel-btn" class="primary-btn" style="padding:6px 18px; background:none; color:var(--text-color); border:1px solid var(--border-color);">Cancel</button>
                </div>
            </div>
            <div style="font-weight:bold; margin-bottom:6px; font-size:0.95em;">Templates</div>
            <div id="md-tpl-list" style="display:flex; flex-direction:column; gap:6px; margin-bottom:12px;"></div>
            <div id="md-tpl-hidden-wrap" style="display:none;">
                <div style="font-weight:bold; margin-bottom:6px; font-size:0.9em; opacity:0.8;">Deleted built-in templates</div>
                <div id="md-tpl-hidden-list" style="display:flex; flex-direction:column; gap:6px;"></div>
            </div>
        `;

        const listEl = container.querySelector('#md-tpl-list');
        const renderList = () => {
            const all = MarkdownTemplates.getAll();
            listEl.innerHTML = '';
            all.forEach(tpl => {
                const row = document.createElement('div');
                row.style.cssText = 'display:flex; align-items:center; gap:10px; padding:8px 10px; border:1px solid var(--border-color); border-radius:6px; background:var(--bg-color-secondary, var(--bg-color));';
                const firstLine = (tpl.content.split('\n').find(l => l.trim()) || '(blank)').slice(0, 60);
                row.innerHTML = `
                    <span style="font-weight:600; font-size:12px;">${tpl.name}</span>
                    <span style="font-size:10px; opacity:0.6; border:1px solid currentColor; border-radius:3px; padding:0 5px;">${tpl.builtin ? 'built-in' : 'user'}</span>
                    <span style="flex:1; font-size:11px; opacity:0.6; font-family:var(--font-mono, monospace); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;">${firstLine.replace(/</g, '&lt;')}</span>
                `;
                if (MarkdownTemplates.isDeletable(tpl.id)) {
                    const del = document.createElement('button');
                    del.textContent = t('Delete');
                    del.style.cssText = 'padding:3px 10px; font-size:11px; cursor:pointer; background:none; color:#d9534f; border:1px solid #d9534f; border-radius:4px;';
                    del.onclick = () => {
                        MarkdownTemplates.remove(tpl.id);
                        renderList();
                        Toast.info(`Template "${tpl.name}" deleted.`);
                    };
                    row.appendChild(del);
                }
                listEl.appendChild(row);
            });
            renderHiddenList();
        };

        // Built-in templates the user deleted can be brought back here.
        const hiddenWrap = container.querySelector('#md-tpl-hidden-wrap');
        const hiddenListEl = container.querySelector('#md-tpl-hidden-list');
        const renderHiddenList = () => {
            const hidden = MarkdownTemplates.getHiddenBuiltinTemplates();
            hiddenWrap.style.display = hidden.length ? '' : 'none';
            hiddenListEl.innerHTML = '';
            hidden.forEach(tpl => {
                const row = document.createElement('div');
                row.style.cssText = 'display:flex; align-items:center; gap:10px; padding:6px 10px; border:1px dashed var(--border-color); border-radius:6px; opacity:0.8;';
                row.innerHTML = `
                    <span style="font-weight:600; font-size:12px;">${tpl.name}</span>
                    <span style="font-size:10px; opacity:0.6; border:1px solid currentColor; border-radius:3px; padding:0 5px;">built-in</span>
                    <span style="flex:1;"></span>
                `;
                const restore = document.createElement('button');
                restore.textContent = t('Restore');
                restore.style.cssText = 'padding:3px 10px; font-size:11px; cursor:pointer; background:none; color:var(--primary-color); border:1px solid var(--primary-color); border-radius:4px;';
                restore.onclick = () => {
                    MarkdownTemplates.restoreBuiltin(tpl.id);
                    renderList();
                    Toast.success(`Template "${t.name}" restored.`);
                };
                row.appendChild(restore);
                hiddenListEl.appendChild(row);
            });
        };
        renderList();

        const nameInput = container.querySelector('#md-tpl-name');
        const contentInput = container.querySelector('#md-tpl-content');
        const formWrap = container.querySelector('#md-tpl-form');
        const toggleBtn = container.querySelector('#md-tpl-toggle-btn');

        // The register form is collapsed by default; the "+ Add Template"
        // button reveals it (and hides itself), Cancel collapses it again.
        toggleBtn.onclick = () => {
            formWrap.style.display = '';
            toggleBtn.style.display = 'none';
            nameInput.focus();
        };
        container.querySelector('#md-tpl-cancel-btn').onclick = () => {
            nameInput.value = '';
            contentInput.value = '';
            formWrap.style.display = 'none';
            toggleBtn.style.display = '';
        };
        container.querySelector('#md-tpl-add-btn').onclick = () => {
            try {
                const saved = MarkdownTemplates.add(nameInput.value, contentInput.value);
                nameInput.value = '';
                contentInput.value = '';
                formWrap.style.display = 'none';
                toggleBtn.style.display = '';
                renderList();
                Toast.success(`Template "${saved.name}" registered.`);
            } catch (err) {
                Toast.error(err.message || String(err));
            }
        };
    };

    const loadKeybindingSettings = () => {
        renderKeybindings();

        const searchInput = document.getElementById('shortcut-search');
        if (searchInput) {
            searchInput.oninput = (e) => renderKeybindings(e.target.value);
        }

        const resetBtn = document.getElementById('reset-shortcuts-btn');
        if (resetBtn) {
            resetBtn.onclick = async () => {
                if (await showConfirm(t('Reset all shortcuts to default?'), { title: 'Shortcuts' })) {
                    shortcuts.resetToDefaults();
                    renderKeybindings();
                }
            };
        }
    };

    // --- Snippets ---
    const renderSnippetSettings = () => {
        const container = document.getElementById('snippet-settings-container');
        if (!container) return;

        container.innerHTML = `
            <div class="settings-section-title">Snippets</div>
            <div class="settings-description" style="margin-bottom:14px;">
                Register a snippet, then type its prefix in the editor and press Tab to expand it.
                A prefix is optional: snippets without one can still be kept here as reusable text.
                Group related snippets with a category; categories collapse.
            </div>
            <div style="margin-bottom:16px;">
                <button id="snip-toggle-btn" class="primary-btn" style="padding:6px 18px;">+ Add Snippet</button>
            </div>
            <div id="snip-form" style="display:none; margin-bottom:16px;">
                <div style="font-weight:bold; margin-bottom:6px; font-size:0.95em;">Register a new snippet</div>
                <div style="margin-bottom:10px;">
                    <label for="snip-name" style="display:block; font-size:12px; margin-bottom:4px; opacity:0.8;">Name</label>
                    <input type="text" id="snip-name" maxlength="60" placeholder="e.g. Log statement" style="width:100%; max-width:520px; box-sizing:border-box; padding:8px; background:var(--bg-color); color:var(--text-color); border:1px solid var(--border-color); border-radius:4px;">
                </div>
                <div style="margin-bottom:10px;">
                    <label for="snip-prefix" style="display:block; font-size:12px; margin-bottom:4px; opacity:0.8;">Prefix (optional)</label>
                    <input type="text" id="snip-prefix" maxlength="40" placeholder="e.g. lg" style="width:100%; max-width:520px; box-sizing:border-box; padding:8px; background:var(--bg-color); color:var(--text-color); border:1px solid var(--border-color); border-radius:4px;">
                </div>
                <div style="margin-bottom:10px;">
                    <label for="snip-category" style="display:block; font-size:12px; margin-bottom:4px; opacity:0.8;">Category</label>
                    <input type="text" id="snip-category" maxlength="40" list="snip-category-list" placeholder="${DEFAULT_CATEGORY}" style="width:100%; max-width:520px; box-sizing:border-box; padding:8px; background:var(--bg-color); color:var(--text-color); border:1px solid var(--border-color); border-radius:4px;">
                    <datalist id="snip-category-list"></datalist>
                </div>
                <div style="margin-bottom:10px;">
                    <label for="snip-body" style="display:block; font-size:12px; margin-bottom:4px; opacity:0.8;">Body</label>
                    <textarea id="snip-body" placeholder="console.log('hello');" style="width:100%; max-width:520px; min-height:140px; font-family:var(--font-mono, monospace); font-size:12px; padding:8px; background:var(--bg-color); color:var(--text-color); border:1px solid var(--border-color); border-radius:4px; resize:vertical; box-sizing:border-box;"></textarea>
                </div>
                <div style="display:flex; gap:8px;">
                    <button id="snip-add-btn" class="primary-btn" style="padding:6px 18px;">Register</button>
                    <button id="snip-cancel-btn" class="primary-btn" style="padding:6px 18px; background:none; color:var(--text-color); border:1px solid var(--border-color);">Cancel</button>
                </div>
            </div>
            <div style="font-weight:bold; margin-bottom:8px; font-size:0.95em;">Registered</div>
            <div id="snip-list" style="display:flex; flex-direction:column; gap:8px;"></div>
        `;

        const listEl = container.querySelector('#snip-list');
        const catList = container.querySelector('#snip-category-list');

        // Which categories are folded, remembered between visits — a list you
        // have to re-collapse every time you open Settings is not organised.
        const COLLAPSE_KEY = 'settings_snippetCollapsed';
        const readCollapsed = () => {
            try { return new Set(JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '[]')); }
            catch (_) { return new Set(); }
        };
        const writeCollapsed = (set) => {
            try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...set])); }
            catch (_) { /* ignore */ }
        };

        const renderList = () => {
            const groups = Snippets.grouped();
            listEl.innerHTML = '';

            // Keep the form's suggestions in step with what exists.
            if (catList) {
                catList.innerHTML = '';
                for (const c of Snippets.categories()) {
                    const opt = document.createElement('option');
                    opt.value = c;
                    catList.appendChild(opt);
                }
            }

            if (groups.length === 0) {
                listEl.innerHTML = '<div style="padding:16px; text-align:center; opacity:0.5;">No snippets yet.</div>';
                return;
            }

            const collapsed = readCollapsed();
            const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');

            for (const { category, items } of groups) {
                const group = document.createElement('div');
                group.className = 'snippet-group';

                const head = document.createElement('button');
                head.type = 'button';
                head.className = 'snippet-group-head';
                head.setAttribute('aria-expanded', String(!collapsed.has(category)));

                const arrow = document.createElement('span');
                arrow.className = 'snippet-group-arrow';
                arrow.replaceChildren(iconEl('chevron-right', { size: 11 }));
            arrow.classList.add('jh-icon-rotate');
            arrow.classList.toggle('is-open', !collapsed.has(category));

                const label = document.createElement('span');
                label.className = 'snippet-group-name';
                label.textContent = category;

                const count = document.createElement('span');
                count.className = 'snippet-group-count';
                count.textContent = items.length;

                head.append(arrow, label, count);

                const groupBody = document.createElement('div');
                groupBody.className = 'snippet-group-body';
                groupBody.style.display = collapsed.has(category) ? 'none' : '';

                head.onclick = () => {
                    const now = readCollapsed();
                    if (now.has(category)) now.delete(category);
                    else now.add(category);
                    writeCollapsed(now);
                    const open = !now.has(category);
                    groupBody.style.display = open ? '' : 'none';
                    arrow.replaceChildren(iconEl('chevron-right', { size: 11 }));
                arrow.classList.add('jh-icon-rotate');
                arrow.classList.toggle('is-open', !!open);
                    head.setAttribute('aria-expanded', String(open));
                };

                for (const s of items) {
                    const row = document.createElement('div');
                    row.className = 'snippet-settings-row';
                    row.innerHTML = `
                        <span class="snippet-name">${esc(s.name)}</span>
                        <span class="snippet-prefix">${s.prefix ? esc(s.prefix) : '(no prefix)'}</span>
                        <span class="snippet-body">${esc((s.body.split('\n')[0] || '').slice(0, 50))}</span>
                    `;

                    // Re-filing a snippet without deleting and retyping it.
                    const move = document.createElement('select');
                    move.className = 'snippet-move';
                    move.title = t('Move to another category');
                    for (const c of [...new Set([...Snippets.categories(), category])]) {
                        const o = document.createElement('option');
                        o.value = c;
                        o.textContent = c;
                        o.selected = c === category;
                        move.appendChild(o);
                    }
                    move.onchange = () => {
                        Snippets.setCategory(s.id, move.value);
                        renderList();
                    };
                    row.appendChild(move);

                    const del = document.createElement('button');
                    del.className = 'snippet-del';
                    del.textContent = '×';
                    del.title = t('Delete snippet');
                    del.onclick = () => {
                        Snippets.remove(s.id);
                        renderList();
                        Toast.info(`Snippet "${s.name}" deleted.`);
                    };
                    row.appendChild(del);
                    groupBody.appendChild(row);
                }

                group.append(head, groupBody);
                listEl.appendChild(group);
            }
        };
        renderList();

        const nameInput = container.querySelector('#snip-name');
        const prefixInput = container.querySelector('#snip-prefix');
        const bodyInput = container.querySelector('#snip-body');
        const categoryInput = container.querySelector('#snip-category');
        const formWrap = container.querySelector('#snip-form');
        const toggleBtn = container.querySelector('#snip-toggle-btn');

        toggleBtn.onclick = () => {
            formWrap.style.display = '';
            toggleBtn.style.display = 'none';
            nameInput.focus();
        };
        container.querySelector('#snip-cancel-btn').onclick = () => {
            nameInput.value = '';
            prefixInput.value = '';
            bodyInput.value = '';
            if (categoryInput) categoryInput.value = '';
            formWrap.style.display = 'none';
            toggleBtn.style.display = '';
        };
        container.querySelector('#snip-add-btn').onclick = () => {
            try {
                const saved = Snippets.add(
                    nameInput.value, prefixInput.value, bodyInput.value,
                    categoryInput ? categoryInput.value : '',
                );
                nameInput.value = '';
                prefixInput.value = '';
                bodyInput.value = '';
                // The category is NOT cleared: adding three snippets to the same
                // category in a row is the normal case, and retyping it each
                // time is the annoying one.
                formWrap.style.display = 'none';
                toggleBtn.style.display = '';
                renderList();
                Toast.success(`Snippet "${saved.name}" registered.`);
            } catch (err) {
                Toast.error(err.message || String(err));
            }
        };
    };

    // --- Regex samples ---
    const renderRegexSettings = () => {
        const container = document.getElementById('regex-settings-container');
        if (!container) return;

        container.innerHTML = `
            <div class="settings-section-title">Regex Samples</div>
            <div class="settings-description" style="margin-bottom:14px;">
                The library behind the <strong>.*</strong> button in Find &amp; Replace (Alt+T).
                Add the patterns you keep re-typing, and group them so the list stays short.
                Built-in samples can be removed and brought back later.
            </div>
            <div style="margin-bottom:16px;">
                <button id="rx-toggle-btn" class="primary-btn" style="padding:6px 18px;">+ Add Sample</button>
            </div>
            <div id="rx-form" style="display:none; margin-bottom:16px;">
                <div style="font-weight:bold; margin-bottom:6px; font-size:0.95em;">Register a new sample</div>
                <div style="margin-bottom:10px;">
                    <label for="rx-name" style="display:block; font-size:12px; margin-bottom:4px; opacity:0.8;">Name</label>
                    <input type="text" id="rx-name" maxlength="80" placeholder="e.g. Order number" style="width:100%; max-width:520px; box-sizing:border-box; padding:8px; background:var(--bg-color); color:var(--text-color); border:1px solid var(--border-color); border-radius:4px;">
                </div>
                <div style="margin-bottom:10px;">
                    <label for="rx-category" style="display:block; font-size:12px; margin-bottom:4px; opacity:0.8;">Category</label>
                    <input type="text" id="rx-category" maxlength="40" list="rx-category-list" placeholder="${REGEX_DEFAULT_CATEGORY}" style="width:100%; max-width:520px; box-sizing:border-box; padding:8px; background:var(--bg-color); color:var(--text-color); border:1px solid var(--border-color); border-radius:4px;">
                    <datalist id="rx-category-list"></datalist>
                </div>
                <div style="margin-bottom:6px;">
                    <label for="rx-pattern" style="display:block; font-size:12px; margin-bottom:4px; opacity:0.8;">Pattern</label>
                    <input type="text" id="rx-pattern" spellcheck="false" placeholder="\\bORD-\\d{6}\\b" style="width:100%; max-width:520px; box-sizing:border-box; padding:8px; font-family:var(--editor-font-family, monospace); font-size:12px; background:var(--bg-color); color:var(--text-color); border:1px solid var(--border-color); border-radius:4px;">
                </div>
                <div id="rx-check" style="min-height:18px; margin-bottom:10px; font-size:11.5px; font-family:var(--editor-font-family, monospace);"></div>
                <div style="display:flex; gap:8px;">
                    <button id="rx-add-btn" class="primary-btn" style="padding:6px 18px;">Register</button>
                    <button id="rx-cancel-btn" class="primary-btn" style="padding:6px 18px; background:none; color:var(--text-color); border:1px solid var(--border-color);">Cancel</button>
                </div>
            </div>
            <div style="font-weight:bold; margin-bottom:8px; font-size:0.95em;">Library</div>
            <div id="rx-list" style="display:flex; flex-direction:column; gap:8px;"></div>
            <div id="rx-removed" style="margin-top:22px;"></div>
        `;

        const listEl = container.querySelector('#rx-list');
        const removedEl = container.querySelector('#rx-removed');
        const catList = container.querySelector('#rx-category-list');

        const COLLAPSE_KEY = 'settings_regexSettingsCollapsed';
        const readCollapsed = () => {
            try { return new Set(JSON.parse(localStorage.getItem(COLLAPSE_KEY) || '[]')); }
            catch (_) { return new Set(); }
        };
        const writeCollapsed = (set) => {
            try { localStorage.setItem(COLLAPSE_KEY, JSON.stringify([...set])); }
            catch (_) { /* ignore */ }
        };

        const esc = (t) => String(t).replace(/&/g, '&amp;').replace(/</g, '&lt;');

        const renderList = () => {
            const groups = RegexPresets.grouped();
            listEl.innerHTML = '';

            if (catList) {
                catList.innerHTML = '';
                for (const c of RegexPresets.categories()) {
                    const opt = document.createElement('option');
                    opt.value = c;
                    catList.appendChild(opt);
                }
            }

            if (groups.length === 0) {
                listEl.innerHTML = '<div style="padding:16px; text-align:center; opacity:0.5;">Every sample has been removed.</div>';
            }

            const collapsed = readCollapsed();

            for (const { category, items } of groups) {
                const group = document.createElement('div');
                group.className = 'snippet-group';

                const head = document.createElement('button');
                head.type = 'button';
                head.className = 'snippet-group-head';
                head.setAttribute('aria-expanded', String(!collapsed.has(category)));

                const arrow = document.createElement('span');
                arrow.className = 'snippet-group-arrow';
                arrow.replaceChildren(iconEl('chevron-right', { size: 11 }));
            arrow.classList.add('jh-icon-rotate');
            arrow.classList.toggle('is-open', !collapsed.has(category));
                const name = document.createElement('span');
                name.className = 'snippet-group-name';
                name.textContent = category;
                const count = document.createElement('span');
                count.className = 'snippet-group-count';
                count.textContent = items.length;
                head.append(arrow, name, count);

                const body = document.createElement('div');
                body.className = 'snippet-group-body';
                body.style.display = collapsed.has(category) ? 'none' : '';

                head.onclick = () => {
                    const now = readCollapsed();
                    if (now.has(category)) now.delete(category);
                    else now.add(category);
                    writeCollapsed(now);
                    renderList();
                };

                for (const preset of items) {
                    const row = document.createElement('div');
                    row.className = 'regex-settings-row';
                    row.innerHTML = `
                        <span class="regex-name">${esc(preset.label)}</span>
                        <span class="regex-pattern" title="${esc(preset.pattern)}">${esc(preset.pattern)}</span>
                    `;
                    if (preset.builtin) {
                        const tag = document.createElement('span');
                        tag.className = 'regex-builtin';
                        tag.textContent = 'built-in';
                        row.appendChild(tag);
                    }

                    const move = document.createElement('select');
                    move.className = 'snippet-move';
                    move.title = t('Move to another category');
                    for (const c of [...new Set([...RegexPresets.categories(), category])]) {
                        const o = document.createElement('option');
                        o.value = c;
                        o.textContent = c;
                        o.selected = c === category;
                        move.appendChild(o);
                    }
                    move.onchange = () => {
                        RegexPresets.setCategory(preset.id, move.value);
                        renderList();
                    };
                    row.appendChild(move);

                    const del = document.createElement('button');
                    del.className = 'regex-del';
                    del.textContent = '×';
                    del.title = preset.builtin
                        ? 'Remove from the picker (can be restored below)'
                        : 'Delete this sample';
                    del.onclick = () => {
                        RegexPresets.remove(preset.id);
                        renderList();
                        Toast.info(`"${preset.label}" removed.`);
                    };
                    row.appendChild(del);

                    body.appendChild(row);
                }

                group.append(head, body);
                listEl.appendChild(group);
            }

            // Removed built-ins are listed rather than lost, so there is a way
            // back that does not involve retyping a pattern from memory.
            const hidden = RegexPresets.hiddenBuiltins();
            removedEl.innerHTML = '';
            if (hidden.length) {
                const title = document.createElement('div');
                title.style.cssText = 'font-weight:bold; margin-bottom:6px; font-size:0.95em;';
                title.textContent = `Removed built-ins (${hidden.length})`;
                removedEl.appendChild(title);

                for (const preset of hidden) {
                    const row = document.createElement('div');
                    row.className = 'regex-restore';
                    const label = document.createElement('span');
                    label.textContent = preset.label;
                    const pat = document.createElement('code');
                    pat.className = 'regex-pattern';
                    pat.textContent = preset.pattern;
                    const btn = document.createElement('button');
                    btn.className = 'primary-btn push';
                    btn.style.cssText = 'padding:3px 12px; font-size:11px;';
                    btn.textContent = t('Restore');
                    btn.onclick = () => {
                        RegexPresets.restore(preset.id);
                        renderList();
                    };
                    row.append(label, pat, btn);
                    removedEl.appendChild(row);
                }
            }
        };
        renderList();

        const nameInput = container.querySelector('#rx-name');
        const catInput = container.querySelector('#rx-category');
        const patInput = container.querySelector('#rx-pattern');
        const checkEl = container.querySelector('#rx-check');
        const formWrap = container.querySelector('#rx-form');
        const toggleBtn = container.querySelector('#rx-toggle-btn');

        // Tell the user the pattern is broken HERE, not later in the search box
        // where the sample looks fine and the search simply finds nothing.
        const check = () => {
            const src = patInput.value;
            if (!src) { checkEl.textContent = ''; return; }
            try {
                new RegExp(src);
                checkEl.style.color = 'var(--git-staged-color, #4a7a4a)';
                checkEl.classList.add('jh-icon-row');
                checkEl.replaceChildren(iconEl('check', { size: 12 }), document.createTextNode('valid'));
            } catch (e) {
                checkEl.style.color = 'var(--error-color, #d9534f)';
                checkEl.classList.add('jh-icon-row');
                checkEl.replaceChildren(iconEl('x', { size: 12 }), document.createTextNode(e.message));
            }
        };
        patInput.addEventListener('input', check);

        toggleBtn.onclick = () => {
            formWrap.style.display = '';
            toggleBtn.style.display = 'none';
            nameInput.focus();
        };
        container.querySelector('#rx-cancel-btn').onclick = () => {
            nameInput.value = '';
            patInput.value = '';
            catInput.value = '';
            checkEl.textContent = '';
            formWrap.style.display = 'none';
            toggleBtn.style.display = '';
        };
        container.querySelector('#rx-add-btn').onclick = () => {
            try {
                const saved = RegexPresets.add(nameInput.value, patInput.value, catInput.value);
                nameInput.value = '';
                patInput.value = '';
                checkEl.textContent = '';
                // The category is kept: adding several samples to one category
                // in a row is the normal case.
                formWrap.style.display = 'none';
                toggleBtn.style.display = '';
                renderList();
                Toast.success(`"${saved.label}" added to ${saved.category}.`);
            } catch (err) {
                Toast.error(err.message || String(err));
            }
        };
    };

}

export function applyTheme(theme) {
    // Derived from the registry, not repeated here. A theme missing from this
    // list used to leave TWO theme classes on <body> at once, after which the
    // palette depended on stylesheet order rather than on the setting.
    noteAppliedTheme(theme);
    document.body.classList.remove(...themeClasses());
    if (theme && theme !== 'light' && isKnownTheme(theme)) {
        document.body.classList.add(`theme-${theme}`);
    }

    // CodeMirror resolves its syntax palette when the view is BUILT, so without
    // this the open editors keep the previous theme's token colours until the
    // tab is reopened. CodeMirrorView listens and reconfigures in place.
    window.dispatchEvent(new CustomEvent('themeChanged', { detail: { theme } }));

    // The native window shows through wherever the page has no frame yet (for
    // example on returning to the app after another window covered it). Keep
    // that the theme's colour instead of WebView2's default white.
    syncNativeBackground();
    
    // Update terminal theme if initialized (with a small delay to ensure CSS classes are applied)
    setTimeout(() => {
        try {
            terminalManager.applyTheme();
        } catch (e) {
            console.warn('Failed to update terminal theme:', e);
        }
    }, 10);
}

function setCompactMode(isCompact) {
    document.body.classList.toggle('display-mode-compact', isCompact);
}

/**
 * Monospace families people reach for first, in the order they are offered.
 *
 * Only the ones actually installed survive into the list, so this is a
 * preference rather than a promise.
 */
const PREFERRED_FONTS = [
    'JetBrains Mono', 'Cascadia Code', 'Cascadia Mono', 'Consolas',
    'Fira Code', 'Source Code Pro', 'IBM Plex Mono', 'Hack', 'Inconsolata',
    'Roboto Mono', 'Menlo', 'Monaco', 'HackGen', 'HackGen Console',
    'BIZ UDGothic', 'MS Gothic', 'Migu 1M', 'Ricty Diminished',
];

/**
 * Is this family monospaced?
 *
 * Windows records the file behind each family, not its metrics, so the registry
 * cannot answer this. The webview can: render a narrow glyph and a wide one and
 * see whether they measure the same. Cheap enough for a few hundred families.
 */
function isMonospace(family, ctx) {
    const probe = (ch) => {
        ctx.font = `16px '${family.replace(/'/g, '')}', monospace`;
        return ctx.measureText(ch.repeat(8)).width;
    };
    const narrow = probe('i');
    const wide = probe('W');
    return narrow > 0 && Math.abs(narrow - wide) < 0.5;
}

/**
 * Fill the picker with what is installed.
 *
 * Several hundred families is a list nobody reads, so the order does the work:
 * the monospace faces people actually set an editor to come first, then every
 * other monospace family, then the rest. Typing narrows it.
 *
 * The list is drawn here rather than handed to a `<datalist>`, whose popup the
 * platform draws — it ignores the theme, so a light balloon opened over a dark
 * settings panel and nothing about it could be styled.
 *
 * Outside Tauri (tests, a plain browser) there is nothing to enumerate; the
 * field still accepts a typed name.
 */
async function populateFontList(input) {
    const list = document.getElementById('font-family-list');
    if (!list || !inTauri()) return;

    let fonts = [];
    try {
        fonts = await invoke('list_fonts');
    } catch (e) {
        console.warn('Could not list installed fonts', e);
        return;
    }
    if (!Array.isArray(fonts) || fonts.length === 0) return;

    const ctx = document.createElement('canvas').getContext('2d');
    const installed = new Set(fonts);

    const preferred = PREFERRED_FONTS.filter((f) => installed.has(f));
    const seen = new Set(preferred);
    const mono = [];
    const rest = [];
    for (const f of fonts) {
        if (seen.has(f)) continue;
        (ctx && isMonospace(f, ctx) ? mono : rest).push(f);
    }
    const ordered = [...preferred, ...mono, ...rest];
    const lastPreferred = preferred.length ? preferred[preferred.length - 1] : null;

    let cursor = -1;
    let shown = [];

    const close = () => {
        list.classList.remove('open');
        input.setAttribute('aria-expanded', 'false');
        cursor = -1;
    };

    const choose = (name) => {
        input.value = name;
        applyFontFamily(name);
        try { localStorage.setItem('settings_fontFamily', name); } catch (_) { /* ignore */ }
        close();
    };

    const render = (filter) => {
        const q = (filter || '').trim().toLowerCase();
        shown = q ? ordered.filter((f) => f.toLowerCase().includes(q)) : ordered;

        list.innerHTML = '';
        // Enough to scroll through; the rest is reached by typing.
        for (const f of shown.slice(0, 300)) {
            const li = document.createElement('li');
            li.textContent = f;
            li.setAttribute('role', 'option');
            // Show each name in its own face — the quickest way to judge one.
            li.style.fontFamily = `'${f.replace(/'/g, '')}', monospace`;
            if (!q && f === lastPreferred) li.classList.add('group-end');
            li.onmousedown = (e) => { e.preventDefault(); choose(f); };
            list.appendChild(li);
        }
        cursor = -1;
        list.classList.toggle('open', shown.length > 0);
        input.setAttribute('aria-expanded', shown.length > 0 ? 'true' : 'false');
    };

    const moveCursor = (delta) => {
        const items = list.children;
        if (!items.length) return;
        cursor = Math.max(0, Math.min(items.length - 1, cursor + delta));
        for (let i = 0; i < items.length; i += 1) {
            items[i].classList.toggle('cursor', i === cursor);
        }
        items[cursor].scrollIntoView({ block: 'nearest' });
    };

    input.onfocus = () => render(input.value);
    input.oninput = () => render(input.value);
    input.onblur = () => close();

    input.onkeydown = (e) => {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            if (!list.classList.contains('open')) render(input.value);
            moveCursor(e.key === 'ArrowDown' ? 1 : -1);
            e.preventDefault();
        } else if (e.key === 'Enter') {
            if (cursor >= 0 && list.children[cursor]) {
                choose(list.children[cursor].textContent);
                e.preventDefault();
            }
        } else if (e.key === 'Escape' && list.classList.contains('open')) {
            // Close the list without closing the settings dialog behind it.
            close();
            e.stopPropagation();
        }
    };

    input.title = t('{n} fonts installed. Type to filter.', { n: fonts.length });
}


/** Whatever is chosen still needs something behind it for missing glyphs. */
const FONT_FALLBACK = "'Consolas', 'Monaco', 'Courier New', 'BIZ UDGothic', "
    + "'BIZ UDゴシック', 'Meiryo', 'メイリオ', 'MS Gothic', 'ＭＳ ゴシック', monospace";

/**
 * The three names the picker used to offer.
 *
 * Settings saved before the picker listed real fonts still hold these, so they
 * keep resolving to what they always did rather than being read as the name of
 * a font called "consolas".
 */
const LEGACY_FONTS = {
    consolas: "'JetBrains Mono', 'Consolas', 'Monaco', 'Courier New', 'Meiryo', "
        + "'メイリオ', 'MS Gothic', 'ＭＳ ゴシック', monospace",
    hackgen: "'HackGen', 'HackGen Console', 'Consolas', 'Meiryo', monospace",
    biz: FONT_FALLBACK,
};

export function applyFontFamily(font) {
    const name = (font || '').trim();
    let fontString = LEGACY_FONTS[name];

    if (!fontString) {
        // A family name from the list — or typed in, which is allowed: an
        // unknown name simply falls through to the stack behind it.
        fontString = name
            ? `'${name.replace(/'/g, '')}', ${FONT_FALLBACK}`
            : FONT_FALLBACK;
    }

    document.documentElement.style.setProperty('--editor-font-family', fontString);
}
