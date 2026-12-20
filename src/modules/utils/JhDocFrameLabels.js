/**
 * JhDocFrameLabels.js — JH Doc のプレビュー (iframe) に渡す、画面の言葉。
 *
 * 枠の中からは翻訳の関数を呼べないので、エディタの言語にしてから渡す (JhDocBridge.js の labels)。
 */
import { t } from './I18n.js';
import { partSettings } from './JhDocPartSettings.js';

/** 取っ手・メニュー・頼み・書式バーの言葉 */
export function frameLabels() {
    return {
        up: t('Move up'), down: t('Move down'), add: t('Add a block after this'), request: t('Ask AI to change this block'), delete: t('Delete this block'),
        flip: t('Switch between vertical and horizontal'), 'flip.s': t('Vertical / horizontal'), 'row-add': t('Add a row below'), 'row-del': t('Delete this row'), 'col-add': t('Add a column to the right'), 'col-del': t('Delete this column'),
        'cell-left': t('Join with the cell on the left'), 'cell-up': t('Join with the cell above'), 'cell-split': t('Split this cell'),
        'row-add.s': t('Row+'), 'row-del.s': t('Row−'), 'col-add.s': t('Col+'), 'col-del.s': t('Col−'),
        'cover-add': t('Add this to the cover'),
        'rev.add': t('+ Add a revision'), 'rev.title': t('Raise the version by one and write what changed'),
        'st.title': t('Document status'), 'st.add': t('+ Status'), 'st.draft': t('Draft (with a watermark in print)'), 'st.review': t('In review (with a watermark in print)'), 'st.none': t('No mark'),
        data: t('Edit the data of this figure in a table'), 'data.s': t('Data'),
        grip: t('Drag to move this block. Click for the menu.'), igrip: t('Drag to move within this part. Click for more.'),
        'item-add': t('Add an item below'), 'item-del': t('Delete this item'), flag: t('Turn on / off'),
        'flag.required': t('Required'), 'flag.accent': t('Accent'),
        ask: t('Ask AI about the selected words'), 'ask.s': t('Ask AI about this'),
        'req.open': t('Requests to AI (edit / done / delete)'), 'req.edit': t('Edit'), 'req.done': t('Done'), 'req.del': t('Delete'),
        'req.nav': t('{n} request(s) to AI', { n: '{n}' }),
        'm.ask-words': t('Ask AI about the selected words'), 'm.copy': t('Copy'), 'm.edit-text': t('Edit this text'), 'm.edit-mode': t('Turn on text editing'),
        'm.edit-label': t('Edit this label'), 'm.data': t('Edit the data in a table'), 'm.item-up': t('Move the item up'), 'm.item-down': t('Move the item down'),
        'm.item-add': t('Add an item below'), 'm.item-del': t('Delete the item'), 'm.toggle': t('on / off'), 'm.ask-block': t('Ask AI about this block'),
        'm.duplicate': t('Duplicate the block'), 'm.copy-block': t('Copy the block'), 'm.paste-block': t('Paste a block below'), 'm.source': t('Show in the source'),
        'm.settings': t('Part settings'), 'set.close': t('Close'),
        'meta.subtitle': t('+ Subtitle'), 'meta.docNo': t('+ Document number'), 'meta.date': t('+ Cover date'), 'meta.author': t('+ Cover author'),
        'slide.add': t('+ Add a part to this slide'), 'slide.fill': t('Choose a part'),
        'slide.title': t('+ Slide title'), 'slide.eyebrow': t('+ Small heading'), 'slide.subtitle': t('+ Subtitle'), 'slide.meta': t('+ Date and name'),
        'fmt.bar': t('Text format'), 'fmt.strong': t('Bold'), 'fmt.em': t('Italic'), 'fmt.code': t('Code'), 'fmt.strike': t('Strikethrough'), 'fmt.role': t('Text color'), 'fmt.link': t('Link'),
        'fmt.role.': t('No color'), 'fmt.role.accent': t('Accent color 1'), 'fmt.role.accent-2': t('Accent color 2'), 'fmt.role.accent-3': t('Accent color 3'),
        'fmt.role.muted': t('Muted'), 'fmt.role.danger': t('Danger'), 'fmt.role.success': t('Success'), 'fmt.role.kbd': t('Key cap'), 'fmt.role.badge': t('Badge'),
        'fmt.url': t('https://… , #id or other.html'), 'fmt.apply': t('Apply'), 'fmt.unlink': t('Remove link'),
        'fmt.bad': t('Use a web address, #id of a block, or a path to another .html document.'),
    };
}

/** 設定の名前。部品によって意味が違うものは「部品.キー」 */
const keyNames = () => ({
    variant: t('Kind'), type: t('Kind'), icon: t('Icon'), reveal: t('Reveal step by step'), interactive: t('Tick boxes'), lang: t('Language'),
    'code.numbered': t('Line numbers'), 'section.numbered': t('Chapter number'), diff: t('Show as a diff'), size: t('Size'), ratio: t('Column widths'), align: t('Alignment'),
    view: t('View'), status: t('Status'), direction: t('Direction'), fit: t('Image fit'), frame: t('Border'), ordered: t('Numbered list'), pageBreak: t('Start on a new page'),
    layout: t('Layout'), transition: t('Transition'), filter: t('Filter box'),
});

/** 値の名前。キーによって意味が違うものは「キー.値」。ここにない値 (言語の名前・列の比など) はそのまま出す */
const valueNames = () => ({
    info: t('Note (info)'), warn: t('Caution'), danger: t('Danger'), success: t('Confirmed'), accent: t('Accent'), dim: t('Dimmed'),
    'icon.check': t('Check mark'), 'icon.warn': t('Warning sign'), 'icon.idea': t('Light bulb'), 'icon.user': t('Person'), 'icon.gear': t('Gear'),
    bar: t('Bars'), hbar: t('Horizontal bars'), 'type.line': t('Lines'), stacked: t('Stacked bars'), share: t('Share (100%)'), donut: t('Donut'), scatter: t('Scatter'), heatmap: t('Heatmap'),
    waterfall: t('Waterfall'), bullet: t('Against a target'), dumbbell: t('Before/after dots'), gantt: t('Schedule (Gantt)'), funnel: t('Funnel'), radar: t('Radar'), treemap: t('Treemap'),
    'reveal.none': t('All at once'), series: t('By series'), points: t('By point'), step: t('One by one'),
    normal: t('Normal'), small: t('Small'), big: t('Big'), huge: t('Huge'),
    top: t('Top'), middle: t('Middle'), stretch: t('Same height'), left: t('Left'), center: t('Center'), right: t('Right'),
    'view.side': t('Two side by side'), slider: t('Slider'), flat: t('Flat'), '3d': t('3D'), screen: t('On a screen'), col: t('Vertical'), row: t('Horizontal'),
    proposed: t('Proposed'), accepted: t('Accepted'), rejected: t('Rejected'), replaced: t('Replaced'),
    LR: t('Left to right'), TB: t('Top to bottom'), contain: t('Show all of it'), cover: t('Fill the area'),
    'layout.title': t('Title slide'), 'layout.section': t('Section divider'), 'layout.end': t('Closing slide'),
    fade: t('Fade'), slide: t('Slide in'), zoom: t('Zoom'), 'transition.none': t('None'),
    true: t('On'), false: t('Off'),
});

/**
 * 部品の設定の枠に出す中身。
 * @returns {Array<{ key, name, items: Array<{ value, name, on }> }>} 既定 (value が null) は、必ず書く設定にはない
 */
export function settingRows(block, catalog, defaults) {
    const keys = keyNames(), values = valueNames(), def = catalog.parts.get(block.part);
    const name = (key, v) => values[`${key}.${v}`] || values[v] || String(v);
    return partSettings(block, catalog, defaults).map((s) => {
        const param = def.custom && def.params && def.params[s.key];
        const items = s.values.map((v) => ({ value: v, name: name(s.key, v), on: s.value === v }));
        if (!s.required) items.unshift({ value: null, name: s.fallback === null ? t('(default)') : t('(default: {value})', { value: name(s.key, s.fallback) }), on: s.value === null });
        return { key: s.key, name: (param && param.label) || keys[`${block.part}.${s.key}`] || keys[s.key] || s.key, items };
    });
}
