/**
 * ViewPlugins.js
 * Registers all built-in view plugins for the JHEditor.
 */
import { pluginManager } from './PluginManager.js';
import { CodeMirrorView } from '../views/CodeMirrorView.js';
import { MarkdownView } from '../views/MarkdownView.js';
import { StructureView } from '../views/StructureView.js';
import { CsvView } from '../views/CsvView.js';
import { DeckView } from '../views/DeckView.js';
import { JhDocView } from '../views/JhDocView.js';

export function initDefaultPlugins(context) {
    // 1. Markdown
    pluginManager.register({
        id: 'markdown',
        viewClass: MarkdownView,
        extensions: ['md', 'markdown'],
        modes: ['structure'],
        priority: 10
    });

    // 2. CSV
    pluginManager.register({
        id: 'csv',
        viewClass: CsvView,
        extensions: ['csv'],
        modes: ['structure'],
        priority: 10
    });

    // 3. jh-presentation deck (HTML shown as slides). Only reached through
    //    viewMode 'deck', which Editor.js sets for files that are decks.
    pluginManager.register({
        id: 'deck',
        viewClass: DeckView,
        extensions: ['html', 'htm'],
        modes: ['deck'],
        priority: 20
    });

    // 3b. JH Doc (.jhdoc.yaml) rendered as the document it describes. Only
    //     reached through viewMode 'jhdoc', which Editor.js sets by file name,
    //     or for an HTML file written by JH Doc with its source inside.
    pluginManager.register({
        id: 'jhdoc',
        viewClass: JhDocView,
        extensions: ['yaml', 'yml', 'json', 'html', 'htm'],
        modes: ['jhdoc'],
        priority: 20
    });

    // 4. Structure (XML, JSON, HTML)
    pluginManager.register({
        id: 'structure',
        viewClass: StructureView,
        extensions: ['xml', 'json', 'html', 'xsd', 'wsdl', 'htm', 'jsp'],
        modes: ['structure'],
        priority: 10,
        // Helper to determine structure type
        getStructureType: (file) => {
            const path = (file.path || file.name || '').toLowerCase();
            if (path.endsWith('.xml') || path.endsWith('.xsd') || path.endsWith('.wsdl')) return 'xml';
            if (path.endsWith('.html') || path.endsWith('.htm') || path.endsWith('.jsp')) return 'html';
            return 'json';
        }
    });

    // 5. Plain Text (Fallback)
    pluginManager.register({
        id: 'plain',
        viewClass: CodeMirrorView,
        extensions: ['txt', 'log', 'java', 'js', 'javascript', 'ts', 'typescript', 'sql', 'css', 'json', 'xml', 'html', 'jsp', 'md', 'markdown', ''],
        modes: ['text'],
        priority: 1
    });
}
