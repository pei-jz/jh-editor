// スキーマまわりの、どこでも動く (ファイルを読まない) 処理

/** 部品のデータを検証するスキーマ (caption を宣言した部品には caption を足す) */
export function partDataSchema(part) {
  const schema = structuredClone(part.schema || { type: 'object', properties: {}, additionalProperties: false });
  schema.properties = schema.properties || {};
  if (part.caption) schema.properties.caption = { type: 'string', minLength: 1, 'x-jh-edit': 'inline', 'x-jh-format': 'inline-markup' };
  if (part.children && part.children !== 'none') schema.properties.children = { type: 'array' };
  for (const slot of part.slots || []) schema.properties[slot] = { type: 'array', minItems: 1 };
  return schema;
}

/** ajv の設定 (Node での検証と、エディタ向けに前もって作る検証関数とで同じにする) */
export const AJV_OPTIONS = { allErrors: true, strict: true, strictTypes: false, allowUnionTypes: true };

/** 部品のスキーマに書く印。検証には使わず、編集・参照・画像の手がかりにする */
export const AJV_KEYWORDS = [
  { keyword: 'x-jh-edit', schemaType: 'string' },
  { keyword: 'x-jh-format', schemaType: 'string' },
  { keyword: 'x-jh-asset', schemaType: 'boolean' },
  { keyword: 'x-jh-id', schemaType: 'boolean' },
  { keyword: 'x-jh-auto', schemaType: 'boolean' },
];
