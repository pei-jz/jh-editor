// スタイルの選択肢 (仕様 6.1)。値は決まった選択肢だけで、出力の <html> に data-style-* として付ける。
// 見た目は runtime/styles.css が属性ごとに持つ (色はトークンだけ)。
//
// テーマは自分の既定の選択肢を持ち、文書の theme.style がそれを上書きする。

export const STYLE_KEYS = ['heading', 'card', 'table', 'density', 'radius', 'cover', 'numbering', 'width'];

const BASE = { heading: 'underline', card: 'flat', table: 'lined', density: 'normal', radius: 'large', cover: 'classic', numbering: 'decimal', width: 'normal' };

/** 同梱テーマの既定 (今のテーマの見た目に近いものを選んである) */
export const THEME_STYLE_DEFAULTS = {
  default: { ...BASE },
  dark: { ...BASE },
  corporate: { ...BASE, heading: 'bar', card: 'outline', radius: 'none', cover: 'band' },
  pop: { ...BASE, heading: 'plain', card: 'shadow', table: 'striped', cover: 'split' },
  mono: { ...BASE, heading: 'underline', card: 'outline', table: 'minimal', radius: 'none', cover: 'minimal' },
  // J.H のアプリと同じ色のテーマ (jh-*)
  'jh-light': { ...BASE, heading: 'bar', card: 'outline' },
  'jh-dark': { ...BASE, heading: 'bar', card: 'outline' },
  'jh-paper': { ...BASE, heading: 'underline', card: 'outline', table: 'grid', radius: 'none', cover: 'minimal' },
  'jh-old-paper': { ...BASE, heading: 'underline', card: 'outline', radius: 'small', cover: 'minimal' },
  'jh-washi': { ...BASE, heading: 'plain', card: 'flat', table: 'minimal', radius: 'small', cover: 'minimal' },
  'jh-bamboo': { ...BASE, heading: 'bar', card: 'outline', radius: 'small' },
  'jh-kakejiku': { ...BASE, heading: 'bar', card: 'outline', radius: 'none', cover: 'band' },
};

/**
 * 文書に効くスタイルの選択肢 (同梱テーマの既定 → 自作テーマの style → 文書の指定 の順に重ねる)
 * @param {object} doc
 * @param {object|null} [custom] 自作テーマ (theme.js の loadCustomTheme の結果)
 */
export function resolveStyle(doc, custom = null) {
  const theme = custom ? custom.base : doc?.theme?.base || 'default';
  const base = THEME_STYLE_DEFAULTS[theme] || BASE;
  const own = doc?.theme?.style && typeof doc.theme.style === 'object' ? doc.theme.style : {};
  const out = { ...base };
  for (const k of STYLE_KEYS) if (custom?.style && typeof custom.style[k] === 'string') out[k] = custom.style[k];
  for (const k of STYLE_KEYS) if (typeof own[k] === 'string') out[k] = own[k];
  if (typeof own.coverImage === 'string') out.coverImage = own.coverImage;
  return out;
}
