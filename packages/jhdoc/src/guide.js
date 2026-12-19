// 資料の書き方の決まり。AI に書いてもらうときに渡す (MCP の get_guide と、エディタの新規作成)
/** 重点の決め方。get_guide の一番最初に返す */
export const EMPHASIS = {
  why: '正しいことを全部、同じ重さで並べた文書は、読み手が大事な所を探すことになる。書く量ではなく、重さの差を付ける。図にするのも、要点を速く伝えるため',
  steps: [
    '読み手と goal を決める: 誰が、読んだあと何をするか。goal に要らないことは書かない',
    '要点を 1〜3 個選ぶ: 「1 つしか覚えてもらえないなら何か」を 1 番にする。言い切る文にする (「性能について」→「検索は 500ms を超えると使われない」)。create_doc の points に渡す',
    '章ごとに lead を書く: その章の結論を 1 文で。題と lead だけをつないで読んで、話が通るようにする',
    '伝えたいことに合う形を選ぶ (forms)。形にできるものを文で説明しない。図を置いたら、同じことを文でくり返さない',
    '文字を並べ替えただけで終わらせない: 文を表・箇条書き・カードに分けても、読む量は減らない。書き始める前に、章ごとに「この章は何の図で見せるか」を 1 つ決める。図にできない章だけを文で書く',
    '言い切っても、事実を強めない: 元の資料にない「必ず」「だけ」「すべて」を足さない。確かめていないことは「未確認」のまま短くする',
    '細かい話を more に畳む: 経緯・例外・全部の一覧・計算の内訳。全員に要る注意は畳まない',
    'skim_doc で、拾い読みだけで goal に届くかを確かめる。足りなければ本文を増やさず、要点・lead・図を直す',
  ],
  levels: {
    '1 要点': 'keypoints (meta.focus.points)。3 つまで。文書の一番上',
    '2 拾い読み': '章の題と lead・図の caption・callout。callout は読み飛ばすと困るものだけ (章の数まで)',
    '3 本文': '根拠。太字は 1 段落に 1 か所まで',
    '4 細かい話': 'more に畳む',
  },
  forms: {
    'システムの構成・つながり': 'diagram (groups で囲み)',
    '画面や状態の移り変わり': 'diagram (kind: screen / start / end)',
    '処理の順番': 'diagram の steps。1 往復ずつのやり取りは seq-diagram。担当が分かれるなら swimlane',
    '上下の構成': 'layers',
    '1 つの操作がどの層を通るか': 'layers の view: 3d (flows)',
    'どこで動き、どの線が外へ出るか': 'diagram の view: 3d',
    '画面の重なりの順': 'layers の view: screen',
    '数の増え方': 'chart の line',
    '大きさの比べ・順位': 'chart の hbar・bar',
    '増減の理由': 'chart の waterfall',
    '内訳': 'chart の stacked・share',
    '目標に届いたか': 'chart の bullet',
    '良くなった度合い': 'chart の dumbbell。画面なら compare',
    '1〜4 個の数字': 'stats',
    '選ぶための比べ': 'table (勧める行を accentRows)',
    '実行すること': 'procedure',
    '決めたことと理由': 'decision (1 件ずつ)。件数が多い一覧は table を 1 件 1 行',
    '動き・やり取りの不思議 (なぜ二重にならないか、なぜ待つか)': 'scene。物が場所の間を動く様子を 3〜7 場面で',
    '条件で結果が変わる話 (費用・時間・どちらが得か)': 'calc (読む人が値を動かす)。値が決まっているなら chart か stats',
    '画面の見方・押す所': 'tour (画像の上を順に囲む)',
    '似た図を続けて見比べる・段階を追う': 'pages',
    'フォルダの構成・分類': 'tree',
    '変える前と後': 'compare。コードの変更は code (diff: true)',
    '条件・設定値・前提': '2 列の table。多ければ filter: true',
    '点検・レビューの結果': 'ひな形 review。件数と重さは stats か chart の hbar (diagram の枝に件数を書かない)、一番重い指摘がどこを通って起きるかは diagram か seq-diagram、指摘は 1 件 1 行の短い table (重さ・何が・直し方)、根拠のファイルと行は more',
    '誰が・いつまでに': 'checklist (owner・due)。進み具合は table に [済み]{.ok} の印',
  },
  limits: '文だけを 400 文字より長く続けない。図 (diagram・chart・stats・compare など) がないまま 1200 文字より長く続けない (表の中の文も数える)。3 列以上の表のセルは 30 文字まで。1 つの文章に `code` は 3 つまで (ファイル名と行番号の一覧は 2 列の table か more へ)。要点の根拠でない章を、全体の 3 割より大きくしない',
};

/**
 * create_doc が返す、最小の書き方。get_guide を読まずに (道具を絞るクライアントでは、読めずに) 書き始めた AI が、
 * 部品の名前を当てずっぽうで試さないようにする
 */
export function quickGuide(catalog, type) {
  const forbid = catalog.types[type]?.forbid || [];
  return {
    read: 'get_guide をまだ読んでいなければ、書く前に読む。部品の見本は get_guide の parts に名前を渡す。get_guide が使えないときは、ここにある部品だけで書く',
    forms: EMPHASIS.forms,
    parts: Object.fromEntries([...catalog.parts.values()].filter((p) => !p.custom && !forbid.includes(p.name) && p.guide?.keys).map((p) => [p.name, p.guide.keys])),
    others: [...catalog.parts.values()].filter((p) => !p.custom && !forbid.includes(p.name) && !p.guide?.keys).map((p) => p.name),
  };
}

export const GUIDE_RULES = [
  'データ (YAML) だけを書く。HTML・CSS・JS は書けない (文字に書いた <b> などは文字のまま出る)',
  '決まった部品で書けない内容だけ、自由なブロックを使う。まとまった文章は markdown (テーマに合う)、それでも表せない見た目だけ html (HTML と CSS。スクリプトは動かず、外へ通信しない)。自由なブロックは細かく直す・比べる・検証することができないので、決まった部品で書けるならそちらを使う',
  '資料の種類に合うひな形があれば、create_doc の blueprint で作り、ひな形の規則 (rules) に従って placeholder を埋める',
  'すべてのブロックに id (英小文字・数字・-、1〜40 文字、文書全体で一意) を付ける。一度付けた id は変えない',
  'ブロックは { id, part, ...部品のデータ }。図もグラフも、データは包まずにブロックへ直接書く。共通のキーは caption / variant / step / hidden / note (描かない覚え書き) / children',
  'キーの名前は、どの部品でも同じ: 題は title、並べる項目の名前は label、説明は text。迷ったら get_guide の parts で見本を見る (知らないキーは誤りになる)',
  '文字の装飾はインライン記法だけ: **太字** *斜体* `code` [文字](https://...) [文字](#id) [](#id) (番号に置き換わる) [文字](02-other.html) (同じフォルダの別の資料) [文字]{.accent} [Ctrl]{.kbd} [NEW]{.badge} {{name}} (vars の変数) ~~取り消し~~ [x^2]{.math} (数式) 文^[注か出典] (番号が付き、文が終わりに並ぶ。同じ文は同じ番号になる)。状態の印は [済み]{.ok} [対応中]{.doing} [注意]{.warn} [未達]{.ng} [未着手]{.todo}',
  'コマンドもコードも code に書く (手順の中なら procedure の run)。実行して出る結果は expect に書く。手順書の procedure は interactive: true にすると、読む人が手順ごとに「完了」を付けられる。手順の間に code を挟まない',
  '版番号・環境名など読む人が決める値は vars で宣言し、本文・コマンド・expect では {{name}} と書く (読む人が入れた値に置き換わる)',
  '読む人が選ぶ分かれ道 (公開の方法・OS など) は tabs にする。並べて両方を読ませない。同じ選択の tabs には同じ group を付ける',
  '数や事実の出どころは、文の直後に ^[出典] で書く (リンクも書ける)。出典が分からないものに付けない',
  '動く部品 (scene・tour・pages・calc) は、止まった図や文では伝わりにくい所にだけ使う。1 つの文書に 2 つくらいまで。飾りのために使わない',
  '図とグラフの caption には、題ではなく「何が分かるか」を言い切って書く (「注文の流れ」より「注文は在庫を確かめてから保存される」)。グラフは、それを示す所の名前を highlight に書く',
  '図の箱には必ず label (箱に出る短い名前) を書く。text は押したときに出る説明で、書いただけでは見えない。章の番号は自動で付くので、題に「1.」と書かない',
  '図の箱の並びは自動に任せる。screenshot_doc で見て、線が混み合うときだけ at か、children での入れ子にする',
  '画像は assets に名前で登録し、部品からは名前で参照する (URL を直接書かない)',
  'テーマと見た目は、ユーザーに頼まれたときだけ変える (同じフォルダの資料とそろう)。変えるのは theme (base・style・tokens) だけ。tokens は色・フォント・長さだけ。組織の見た目は create_theme で自作テーマにする',
  '数値・実行結果は与えられた事実だけを書く。作らない',
  '直すときは patch_doc で id を指定する (文書全体を書き直さない)。書いたら validate_doc → render_doc → audit_doc で確かめる',
  '正式な文書の版を上げるときは patch_doc の bump を使う (改訂履歴の summary は差分から下書きされるので、人に確かめてもらう)',
  '組織の決まった形 (リスク・変更の申請など) は、ワークスペースの parts/ に自作部品 (x-名前) があればそれを使う。get_guide の customParts を見る',
  '部品の見た目の既定 (いつも accent のカードなど) は theme.parts か自作テーマの parts で決める。ブロックごとに同じ variant を書き並べない',
  '文書の requests は人が残した頼み。read_doc で読み、target のブロックを直したら resolve-request で済みにし、reply に何をしたかを書く。field と quote があれば、そのブロックの欄の中のその文言についての頼み。頼みを消すのは人に任せる',
];
