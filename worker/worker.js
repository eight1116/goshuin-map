// 御朱印マップ: 写真から寺社を判別する Cloudflare Worker
//
// 使い方（コマンド操作は不要です。詳しくは README.md）
//   1. Cloudflare ダッシュボード → Workers & Pages → 作成 → Worker を作成 → デプロイ
//   2. 「コードを編集」を開き、このファイルの中身をすべて貼り付けて「デプロイ」
//   3. 設定 → 変数とシークレット に次を追加
//        ANTHROPIC_API_KEY  （種類: シークレット）Claude API のキー
//        ALLOWED_ORIGINS    （種類: テキスト）サイトのURL。例: https://yourname.github.io
//                            複数ならカンマ区切り。手元確認用に http://localhost:5173 も足せます
//        ANTHROPIC_MODEL    （任意）通常の判別に使うモデル。既定は claude-sonnet-5-5
//        ANTHROPIC_MODEL_STRONG（任意）「高精度で判別し直す」で使うモデル。既定は claude-opus-5-5
//        DAILY_LIMIT        （任意）1つのIPアドレスが1日に判別できる回数。既定は 30
//   4. （推奨）KV 名前空間を作り、Worker の「バインディング」に変数名 LIMITS で追加すると、
//      DAILY_LIMIT による回数制限が有効になります。

const PROMPT = (gps, cands, nDetails, refs) => `あなたは日本の寺院・神社と御朱印、くずし字（草書・行書・変体仮名）と篆書体の印文に精通した専門家です。
最初の画像は御朱印（御朱印帳の1ページ）の写真です。${nDetails ? `続く${nDetails}枚は、同じ御朱印を右・中央・左に縦に分けて拡大したものです（右から順）。細かい字はこちらで読んでください。` : ''}
墨書き（寺社名・山号・本尊名・「奉拝」など）、朱印の印文、日付を読み取り、どの寺院または神社の御朱印かを特定してください。

読み方のコツ:
- 寺院の御朱印は、中央の大きな墨書きが寺名ではなく本尊名やお堂の名前（例: 大悲殿、南無阿弥陀佛、薬師如来、大日如来、圓通閣）であることが多いです。寺名は左下の墨書きと、その上に押された寺印（篆書体の角印。「〇〇山〇〇寺」の山号寺号）にあります。
- 右上の印は札所番号や霊場名（例: 西国三十三所 第十番）、中央の印は本尊を表す梵字（種子）や宝印であることが多いです。札所番号と霊場名が読めれば寺院はほぼ決まります。
- 神社は中央の墨書きと中央の社印が社名であることが多いです。
- 草書・行書は字形から候補を複数考え、印の文言・札所番号・山号・地名と矛盾しないものを選んでください。墨書きより印の文言の方が確実な手がかりです。
- read_text では、自信のない字を［？］で示し、読みの候補があれば（A/B）のように併記してください。
${refs.length ? `
このあとに、運営者や利用者が登録済みの御朱印の見本画像（${refs.map((r) => `${r.id}: ${r.name}`).join('、')}）が続きます。
見本と見比べ、同じ寺社のものと判断できればその見本の id を matched_ref に入れてください。墨書きは書き手で変わるので、朱印の形・大きさ・配置・印文の一致を重視してください。どれとも違えば matched_ref は null にしてください。
` : ''}${gps ? `参考: 写真の撮影位置は 緯度${gps[0]}, 経度${gps[1]} です。寺社の近くで撮影された可能性が高いです。\n` : ''}${cands.length ? `
撮影場所の近くにある、御朱印をいただける寺社の一覧です（運営者が確認したデータ）。features は御朱印の特徴です。
この中に当てはまるものがあれば、その id を candidate_id に入れ、name などもその寺社の情報にしてください。当てはまらなければ candidate_id は null にしてください。
${cands.map((c) => `- id: ${c.id} / ${c.name}（${c.kind}）${c.address ? ' / ' + c.address : ''}${c.features ? ' / 特徴: ' + c.features : ''}`).join('\n')}
` : ''}
次の形式のJSONだけを返してください。説明文やコードブロックは付けないでください。
{
  "matched_ref": "見本と同じ寺社と判断した場合はその見本の id（例: ref1）。見本がない・違う場合は null",
  "candidate_id": "上の一覧から選んだ場合はその id。一覧がない・当てはまらない場合は null",
  "name": "正式名称（例: 伏見稲荷大社）",
  "kind": "神社 | 寺院 | その他",
  "postal_code": "郵便番号（例: 612-0882）。不明なら空文字",
  "prefecture": "都道府県（例: 京都府）",
  "city": "市区町村（例: 京都市伏見区）",
  "address": "都道府県から番地までの住所（例: 京都府京都市伏見区深草藪之内町68）",
  "lat": 境内の緯度（小数4桁、不明なら null）,
  "lng": 境内の経度（小数4桁、不明なら null）,
  "confidence": "高 | 中 | 低",
  "read_text": "読み取れた文字を改行区切りで",
  "stamp_date": "御朱印に書かれた日付を YYYY-MM-DD で。和暦は西暦に直す。不明なら null",
  "reason": "判断の根拠を一文で",
  "candidates": [{"name": "", "kind": "", "prefecture": "", "city": "", "address": "", "lat": null, "lng": null}]
}
特定できない場合は name を空文字にし、candidates に可能性のある寺社を最大3件入れてください。
特定できた場合も、紛らわしい別の寺社（同名の別社など）があれば candidates に入れてください。
住所や座標に自信がない場合は推測で埋めず、空文字または null にしてください。`;

export default {
  async fetch(request, env, ctx) {
    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim().replace(/\/$/, '')).filter(Boolean);
    const originOk = allowed.includes(origin);
    const cors = {
      'Access-Control-Allow-Origin': originOk ? origin : 'null',
      'Access-Control-Allow-Methods': 'POST, OPTIONS',
      'Access-Control-Allow-Headers': 'content-type',
      'Access-Control-Max-Age': '86400',
      Vary: 'Origin',
    };
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

    if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    if (request.method === 'GET') return json({ ok: true, service: 'goshuin-identify' });
    if (request.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);
    if (!originOk) return json({ error: 'origin_not_allowed' }, 403);
    if (!env.ANTHROPIC_API_KEY) return json({ error: 'server_not_configured' }, 500);

    // 1日あたりの回数制限（KV を LIMITS としてバインドしたときだけ有効）
    if (env.LIMITS) {
      const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
      const key = `${new Date().toISOString().slice(0, 10)}:${ip}`;
      const used = Number((await env.LIMITS.get(key)) || 0);
      if (used >= Number(env.DAILY_LIMIT || 30)) return json({ error: 'daily_limit' }, 429);
      ctx.waitUntil(env.LIMITS.put(key, String(used + 1), { expirationTtl: 60 * 60 * 48 }));
    }

    let body;
    try { body = await request.json(); } catch { return json({ error: 'bad_request' }, 400); }
    const { image, mediaType = 'image/jpeg', gps = null } = body || {};
    if (!image || typeof image !== 'string') return json({ error: 'no_image' }, 400);
    const isB64 = (v) => typeof v === 'string' && v.length > 100 && v.length < 4000000 && /^[A-Za-z0-9+/=]+$/.test(v.slice(0, 200));
    const details = (Array.isArray(body.details) ? body.details : []).filter(isB64).slice(0, 3);
    const refs = (Array.isArray(body.refs) ? body.refs : []).filter((r) => r && isB64(r.image)).slice(0, 3)
      .map((r, i) => ({ id: 'ref' + (i + 1), name: String(r.name || '').replace(/[\r\n]+/g, ' ').slice(0, 60), image: r.image }));
    const total = image.length + details.reduce((n, d) => n + d.length, 0) + refs.reduce((n, r) => n + r.image.length, 0);
    if (image.length > 6000000 || total > 15000000) return json({ error: 'image_too_large' }, 413);
    if (!['image/jpeg', 'image/png', 'image/webp'].includes(mediaType)) return json({ error: 'bad_media_type' }, 400);
    const g = Array.isArray(gps) && gps.length === 2 && gps.every((v) => typeof v === 'number' && isFinite(v)) ? gps : null;
    // サイトが渡す近くの寺社候補（最大50件、各項目は短く切る）
    const clip = (v, n) => String(v ?? '').replace(/[\r\n]+/g, ' ').slice(0, n);
    const cands = (Array.isArray(body.candidates) ? body.candidates : []).slice(0, 50)
      .map((c) => ({ id: clip(c?.id, 40), name: clip(c?.name, 60), kind: clip(c?.kind, 6), address: clip(c?.address, 80), features: clip(c?.features, 200) }))
      .filter((c) => c.id && c.name);

    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: { 'x-api-key': env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
      body: JSON.stringify({
        model: body.strong ? (env.ANTHROPIC_MODEL_STRONG || 'claude-opus-5-5') : (env.ANTHROPIC_MODEL || 'claude-sonnet-5-5'),
        max_tokens: 2000,
        messages: [{ role: 'user', content: [
          { type: 'image', source: { type: 'base64', media_type: mediaType, data: image } },
          ...details.map((d) => ({ type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: d } })),
          ...refs.flatMap((r) => [
            { type: 'text', text: `見本 ${r.id}: ${r.name}` },
            { type: 'image', source: { type: 'base64', media_type: 'image/jpeg', data: r.image } },
          ]),
          { type: 'text', text: PROMPT(g, cands, details.length, refs) },
        ] }],
      }),
    });
    if (!res.ok) {
      console.log('anthropic error', res.status, await res.text());
      return json({ error: res.status === 429 ? 'rate_limited' : 'ai_error' }, 502);
    }
    const out = await res.json();
    const text = (out.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
    const m = text.match(/\{[\s\S]*\}/);
    if (!m) return json({ error: 'parse_error' }, 502);
    try { return json(JSON.parse(m[0])); } catch { return json({ error: 'parse_error' }, 502); }
  },
};
