import { $, esc, mountChrome, CONFIG } from './common.js';

mountChrome('contact');

// お問い合わせ: Google フォームを埋め込み（URL が未設定なら準備中と表示）
const form = String(CONFIG.GOOGLE_FORM_URL || '');
if (/^https:\/\/(docs\.google\.com\/forms|forms\.gle)\//.test(form)) {
  const open = document.createElement('a');
  open.className = 'btn p'; open.href = form; open.target = '_blank'; open.rel = 'noopener';
  open.textContent = 'お問い合わせフォームを開く';
  if (form.startsWith('https://docs.google.com/forms/')) {
    const u = new URL(form);
    u.searchParams.set('embedded', 'true');
    const f = document.createElement('iframe');
    f.className = 'gform'; f.src = u.toString(); f.title = 'お問い合わせフォーム'; f.loading = 'lazy';
    $('#formBox').append(f);
    open.className = 'btn ghost s';
    open.textContent = '新しいタブでフォームを開く';
  }
  const acts = document.createElement('div'); acts.className = 'form-acts'; acts.append(open);
  $('#formBox').append(acts);
} else {
  $('#formBox').innerHTML = '<p class="mute">お問い合わせフォームは準備中です。</p>';
}

// 支援リンク（config.js で url を入れたものだけ表示）
const links = CONFIG.SUPPORT_LINKS.filter((l) => /^https:\/\//.test(l.url));
$('#links').innerHTML = links.length
  ? links.map((l) => `<a href="${esc(l.url)}" target="_blank" rel="noopener">${esc(l.label)}<span>${esc(l.note || '')}</span></a>`).join('')
  : '<p style="margin:0">支援の受付は準備中です。</p>';

// 運営者
const op = CONFIG.OPERATOR;
$('#op').innerHTML = `<h3>運営者</h3><p><strong>${esc(op.name)}</strong></p><p class="mute">${esc(op.message)}</p>`
  + (op.x ? `<p>X: <a href="https://x.com/${esc(op.x)}" target="_blank" rel="noopener">@${esc(op.x)}</a></p>` : '');
