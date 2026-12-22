// Google マップへのリンク（他のファイルに依存しない）
/** Google マップの共通 URL。スマートフォンでは Google マップアプリが入っていればアプリで開き、なければブラウザで開く */
export const gmapLink = (lat, lng) => `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(`${lat},${lng}`)}`;
const isMobile = () => /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) || (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
/** リンクを Google マップ用にする。PC は新しいタブ、スマートフォンは同じタブで開く（アプリに渡すため） */
export function setMapLink(a, lat, lng) {
  a.href = gmapLink(lat, lng);
  a.rel = 'noopener';
  if (isMobile()) a.removeAttribute('target'); else a.target = '_blank';
  return a;
}
