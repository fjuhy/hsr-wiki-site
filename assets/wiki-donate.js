// Donation page: QR codes, copy buttons and a client-side LNURL-pay invoice generator.
// No trackers and no third-party services except the donor-initiated LNURL-pay request to the
// wallet provider that owns the Lightning address (fetched live, nothing hardcoded here).
import qrcode from './wiki-qrcode.js';

const root = document.querySelector('[data-donate]');
if (root) init(root);

function init(root) {
  const lnurlpUrl = root.dataset.lnurlpUrl;
  const lnurl = root.dataset.lnurl;
  const onchain = root.dataset.onchain;

  function qrSvg(text) {
    const qr = qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    return qr.createSvgTag({ cellSize: 4, margin: 4, scalable: true });
  }

  function showQr(el, text) {
    try {
      el.innerHTML = qrSvg(text);
    } catch (error) {
      el.textContent = 'QR을 만들 수 없어요. 아래 텍스트를 복사해 주세요.';
    }
  }

  async function copyText(text) {
    try {
      await navigator.clipboard.writeText(text);
      return true;
    } catch (error) {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.position = 'fixed';
      area.style.opacity = '0';
      document.body.appendChild(area);
      area.select();
      let ok = false;
      try { ok = document.execCommand('copy'); } catch (err) { ok = false; }
      area.remove();
      return ok;
    }
  }

  function bindCopy(button, getText) {
    const label = button.textContent;
    let timer = 0;
    button.addEventListener('click', async () => {
      const text = getText();
      if (!text) return;
      const ok = await copyText(text);
      button.textContent = ok ? '복사됨' : '복사 실패 — 직접 선택해 주세요';
      clearTimeout(timer);
      timer = setTimeout(() => { button.textContent = label; }, 1800);
    });
  }

  for (const button of root.querySelectorAll('[data-copy]')) {
    bindCopy(button, () => button.dataset.copy);
  }

  for (const el of root.querySelectorAll('[data-qr]')) {
    showQr(el, el.dataset.qr);
  }

  // ---- amount -> invoice ----
  const form = root.querySelector('[data-invoice-form]');
  const amountInput = root.querySelector('[data-amount]');
  const commentInput = root.querySelector('[data-comment]');
  const status = root.querySelector('[data-invoice-status]');
  const result = root.querySelector('[data-invoice-result]');
  const submit = root.querySelector('[data-invoice-submit]');
  const invoiceText = root.querySelector('[data-invoice-text]');
  const invoiceQr = root.querySelector('[data-invoice-qr]');
  const openLink = root.querySelector('[data-invoice-open]');
  const modeButtons = root.querySelectorAll('[data-qr-mode]');
  let invoice = '';
  let mode = 'lightning';

  function unifiedUri() {
    return 'bitcoin:' + onchain + '?lightning=' + invoice;
  }

  function renderInvoiceQr() {
    if (!invoice) return;
    const text = mode === 'unified' ? unifiedUri() : 'lightning:' + invoice;
    showQr(invoiceQr, text);
    for (const button of modeButtons) {
      button.setAttribute('aria-pressed', button.dataset.qrMode === mode ? 'true' : 'false');
    }
  }

  for (const button of modeButtons) {
    button.addEventListener('click', () => {
      mode = button.dataset.qrMode;
      renderInvoiceQr();
    });
  }
  for (const button of root.querySelectorAll('[data-preset]')) {
    button.addEventListener('click', () => {
      amountInput.value = button.dataset.preset;
      amountInput.focus();
    });
  }
  const copyInvoice = root.querySelector('[data-copy-invoice]');
  const copyUnified = root.querySelector('[data-copy-unified]');
  if (copyInvoice) bindCopy(copyInvoice, () => invoice);
  if (copyUnified) bindCopy(copyUnified, () => (invoice ? unifiedUri() : ''));

  function setStatus(message, isError) {
    status.textContent = message;
    status.dataset.state = isError ? 'error' : 'info';
  }

  async function getJson(url) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12000);
    try {
      const response = await fetch(url, { headers: { Accept: 'application/json' }, signal: controller.signal });
      if (!response.ok) throw new Error('HTTP ' + response.status);
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  if (form) {
    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      result.hidden = true;
      invoice = '';
      const sats = Number(amountInput.value);
      if (!Number.isInteger(sats) || sats <= 0) {
        setStatus('금액(sats)을 1 이상의 정수로 입력해 주세요.', true);
        return;
      }
      submit.disabled = true;
      setStatus('인보이스를 만드는 중…', false);
      try {
        const params = await getJson(lnurlpUrl);
        if (params.tag !== 'payRequest' || typeof params.callback !== 'string') throw new Error('unexpected response');
        const callback = new URL(params.callback);
        if (callback.protocol !== 'https:') throw new Error('insecure callback');
        const msat = sats * 1000;
        const min = Number(params.minSendable);
        const max = Number(params.maxSendable);
        if (msat < min || msat > max) {
          setStatus('이 주소는 ' + Math.ceil(min / 1000).toLocaleString('ko-KR') + ' ~ ' + Math.floor(max / 1000).toLocaleString('ko-KR') + ' sats 사이만 받을 수 있어요.', true);
          return;
        }
        callback.searchParams.set('amount', String(msat));
        const comment = commentInput.value.trim();
        const allowed = Number(params.commentAllowed) || 0;
        if (comment && allowed > 0) callback.searchParams.set('comment', comment.slice(0, allowed));
        const data = await getJson(callback.toString());
        if (data.status === 'ERROR') {
          setStatus('지갑 서비스가 요청을 거절했어요: ' + String(data.reason || '알 수 없는 이유').slice(0, 120), true);
          return;
        }
        if (typeof data.pr !== 'string' || !/^ln(bc|tb|bcrt)/i.test(data.pr)) throw new Error('no invoice');
        invoice = data.pr.trim();
        invoiceText.value = invoice;
        openLink.href = 'lightning:' + invoice;
        mode = 'lightning';
        renderInvoiceQr();
        result.hidden = false;
        setStatus(sats.toLocaleString('ko-KR') + ' sats 인보이스예요. 유효 시간이 지나면 새로 만들어 주세요.', false);
      } catch (error) {
        setStatus('인보이스를 만들지 못했어요. 잠시 뒤 다시 시도하거나 위의 주소·QR로 보내 주세요.', true);
      } finally {
        submit.disabled = false;
      }
    });
  }
}
