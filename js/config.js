// ==== サイトの設定 ====
export const CONFIG = {
  SITE_NAME: '御朱印マップ',

  // AI判別に使う Cloudflare Worker の URL（例: https://goshuin-identify.yourname.workers.dev）
  // 空のままなら AI 判別は使わず、寺社名は手入力・地図から選ぶ形になります。
  AI_ENDPOINT: 'https://goshuin-map.eight0184.workers.dev/',

  // お問い合わせ用 Google フォームの URL（「送信」→ リンクのアイコン で出る URL）
  // 例: https://docs.google.com/forms/d/e/XXXXXXXX/viewform
  GOOGLE_FORM_URL: 'https://forms.gle/MhyQ4SmKf5bYytCW7',

  // お問い合わせページに表示する運営者情報
  OPERATOR: {
    name: 'ライチョウ',
    message: '寺社をめぐる楽しみを、記録と地図でもっと身近にしたいと思って作りました。ご意見・不具合のご報告をお待ちしています。',
    x: '',                // X(Twitter) のユーザー名（@なし。空なら非表示）
  },

  // 支援の受付先（url が空のものは表示されません）
  SUPPORT_LINKS: [
    { label: 'Ko-fi で支援する', note: 'コーヒー1杯分から', url: '' },
    { label: 'OFUSE で応援する', note: 'ファンレターと一緒に', url: '' },
    { label: 'GitHub Sponsors', note: '毎月の継続支援や開発費は', url: 'https://github.com/sponsors/eight1116' },
    { label: 'Amazon ほしい物リスト', note: '開発に使う物品', url: '' },
  ],
};
