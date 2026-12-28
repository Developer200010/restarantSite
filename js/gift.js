(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };

  // Embedded in Squarespace, the widget sits inside a page section. Move the checkout popup and
  // toast (wrapped in .sg-portal) to <body> so they cover the whole screen above the site header.
  Array.prototype.forEach.call(document.querySelectorAll('.sg-portal'), function (p) {
    if (p.parentNode !== document.body) document.body.appendChild(p);
  });
  var state = { amount: 100, voucher: null, token: null };

  var form = $('giftForm'), payBtn = $('payBtn'), payNote = $('payNote');
  // The button is always clickable (validation runs on click). Older pasted Code Blocks still have
  // "disabled" in their HTML, so remove it here.
  payBtn.disabled = false;
  payBtn.removeAttribute('disabled');
  var fields = { rName: $('rName'), rEmail: $('rEmail'), sName: $('sName'), sEmail: $('sEmail'), sMsg: $('sMsg') };
  var modal = $('checkoutModal');
  var emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

  function money(n) { return 'SGD ' + Number(n).toFixed(2); }
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  /* ---------- Amounts from the server (falls back to the HTML buttons) ---------- */
  function renderAmounts(list) {
    var box = $('amounts');
    if (list.indexOf(state.amount) < 0) state.amount = list[0];
    box.innerHTML = '';
    list.forEach(function (n) {
      var b = document.createElement('button');
      var on = n === state.amount;
      b.type = 'button';
      b.className = 'amt' + (on ? ' is-selected' : '');
      b.setAttribute('role', 'radio');
      b.setAttribute('aria-checked', on ? 'true' : 'false');
      b.setAttribute('data-amount', String(n));
      b.textContent = '$' + n;
      box.appendChild(b);
    });
  }
  // Validity (in days) per amount, as set by the admin.
  var validityByAmount = {};
  function durationText(days) {
    var val = days, word = 'day';
    if (days % 365 === 0) { val = days / 365; word = 'year'; }
    else if (days % 30 === 0) { val = days / 30; word = 'month'; }
    return val + ' ' + word + (val === 1 ? '' : 's');
  }

  SospiriApi.get('/api/settings/public').then(function (s) {
    (s.options || []).forEach(function (o) { validityByAmount[o.amount] = o.validityDays; });
    renderAmounts(s.denominations);
    $('testMode').hidden = s.paymentMode !== 'simulate'; // declined-payment test link only in simulate mode
    refresh();
  }).catch(function () { /* keep the default buttons if the server is unreachable */ });

  /* ---------- Keep the issued voucher on screen across a page reload (this tab only) ---------- */
  var SAVED_KEY = 'sospiriIssuedVoucher';
  function saveIssued(res, toEmail) {
    try { sessionStorage.setItem(SAVED_KEY, JSON.stringify({ res: res, toEmail: toEmail })); } catch (e) { /* storage blocked */ }
  }
  function clearIssued() {
    try { sessionStorage.removeItem(SAVED_KEY); } catch (e) { /* storage blocked */ }
  }
  function loadIssued() {
    try { return JSON.parse(sessionStorage.getItem(SAVED_KEY) || 'null'); } catch (e) { return null; }
  }

  /* ---------- Details step ---------- */
  var labels = { rName: "the recipient's name", rEmail: "the recipient's email address",
                 sName: 'your name', sEmail: 'your email address' };
  var required = ['rName', 'rEmail', 'sName', 'sEmail'];
  // Error text for one field, or '' when it is filled in correctly.
  function fieldError(k) {
    var v = fields[k].value.trim();
    if (!v) return 'Please enter ' + labels[k] + '.';
    if (fields[k].type === 'email' && !emailRe.test(v)) return 'Please enter a valid email address.';
    return '';
  }
  // Show (or clear) the error line under a field.
  function setError(k, msg) {
    var f = fields[k], el = f.nextElementSibling;
    var has = el && el.classList.contains('sg-field-error');
    f.classList.toggle('invalid', !!msg);
    f.setAttribute('aria-invalid', msg ? 'true' : 'false');
    if (msg) {
      if (!has) { el = document.createElement('p'); el.className = 'sg-field-error'; el.id = k + 'Err'; f.after(el); }
      el.textContent = msg;
      f.setAttribute('aria-describedby', k + 'Err');
    } else if (has) { el.remove(); f.removeAttribute('aria-describedby'); }
  }
  function isValid() {
    return required.every(function (k) { return !fieldError(k); });
  }
  // On "Continue to payment": flag every missing/invalid field and take the user to the first one.
  function validateAll() {
    var first = null;
    required.forEach(function (k) {
      var msg = fieldError(k);
      setError(k, msg);
      if (msg && !first) first = fields[k];
    });
    if (first) {
      payNote.textContent = 'Please fill in the highlighted fields above to continue.';
      payNote.classList.add('is-error');
      payNote.style.visibility = 'visible';
      first.scrollIntoView({ behavior: 'smooth', block: 'center' });
      first.focus({ preventScroll: true });
    }
    return !first;
  }
  function refresh() {
    $('pvAmount').textContent = 'SGD ' + state.amount;
    $('sumValue').textContent = money(state.amount);
    $('sumTotal').textContent = money(state.amount);
    if (validityByAmount[state.amount]) $('sumValidity').textContent = durationText(validityByAmount[state.amount]);
    $('pvFor').textContent = 'For ' + (fields.rName.value.trim() || 'Recipient');
    // The button always stays clickable; validation runs when it is clicked.
    var ok = isValid();
    payNote.style.visibility = ok ? 'hidden' : 'visible';
    if (ok) {
      payNote.classList.remove('is-error');
      payNote.textContent = 'Please fill in all required fields above.';
    }
  }

  $('amounts').addEventListener('click', function (e) {
    var b = e.target.closest('.amt'); if (!b) return;
    document.querySelectorAll('.amt').forEach(function (a) {
      var on = a === b;
      a.classList.toggle('is-selected', on);
      a.setAttribute('aria-checked', on ? 'true' : 'false');
    });
    state.amount = +b.getAttribute('data-amount');
    refresh();
  });
  Object.keys(fields).forEach(function (k) {
    var isReq = required.indexOf(k) >= 0;
    fields[k].addEventListener('input', function () {
      // Once a field shows an error, update it live as the user types.
      if (isReq && fields[k].classList.contains('invalid')) setError(k, fieldError(k));
      refresh();
    });
    fields[k].addEventListener('blur', function () {
      // Leaving a partly filled field: flag a bad value (empty fields are flagged on Continue).
      if (isReq && fields[k].value.trim()) setError(k, fieldError(k));
    });
  });
  form.addEventListener('submit', function (e) { e.preventDefault(); });

  /* ---------- Modal ---------- */
  var lastFocus = null;
  function showStep(id) {
    ['coPay', 'coProcessing', 'coSuccess'].forEach(function (s) { $(s).hidden = s !== id; });
    modal.querySelector('.modal-panel').scrollTop = 0;
  }
  function openModal() {
    lastFocus = document.activeElement;
    $('coAmount').textContent = $('coTotal').textContent = $('coPayAmt').textContent = money(state.amount);
    $('coTo').textContent = fields.rName.value.trim();
    $('coFrom').textContent = fields.sName.value.trim();
    $('coError').textContent = '';
    showStep('coPay');
    modal.hidden = false;
    document.body.classList.add('modal-open');
    $('step1').classList.remove('is-active'); $('step1').classList.add('is-done');
    $('step2').classList.add('is-active');
    requestAnimationFrame(function () { modal.classList.add('open'); });
    setTimeout(function () { $('simOk').focus(); }, 250);
  }
  function closeModal() {
    modal.classList.remove('open');
    document.body.classList.remove('modal-open');
    setTimeout(function () { modal.hidden = true; }, 250);
    if (state.voucher && !$('coSuccess').hidden) {
      // Purchase finished: forget the saved voucher and reset the form for a new purchase.
      clearIssued();
      state.voucher = null; state.token = null;
      form.reset();
      $('step2').classList.remove('is-done', 'is-active');
    }
    $('step2').classList.remove('is-active');
    $('step1').classList.remove('is-done'); $('step1').classList.add('is-active');
    refresh();
    if (lastFocus) lastFocus.focus();
  }
  payBtn.addEventListener('click', function () { if (validateAll()) openModal(); });
  modal.addEventListener('click', function (e) { if (e.target.closest('[data-close]')) closeModal(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !modal.hidden) closeModal(); });

  /* ---------- Checkout (simulated payment) ---------- */
  // Replace this with a redirect to Stripe Checkout once the client's Stripe account is available.
  // The server side stays the same: the voucher is only issued after the payment result is confirmed.
  $('simOk').addEventListener('click', function () { startCheckout('success'); });
  $('simFail').addEventListener('click', function () { startCheckout('failed'); });

  function startCheckout(outcome) {
    $('coError').textContent = '';
    showStep('coProcessing');
    var body = {
      amount: state.amount,
      buyerName: fields.sName.value.trim(),
      buyerEmail: fields.sEmail.value.trim(),
      recipientName: fields.rName.value.trim(),
      recipientEmail: fields.rEmail.value.trim(),
      message: fields.sMsg.value.trim()
    };
    SospiriApi.post('/api/vouchers/checkout', body).then(function (order) {
      return SospiriApi.post('/api/payments/simulate/' + encodeURIComponent(order.orderId), { outcome: outcome });
    }).then(function (res) {
      if (res.status === 'paid') {
        completeSuccess(res);
      } else {
        showStep('coPay');
        $('coError').textContent = 'Payment was declined (simulated). No voucher was issued. Please try again.';
      }
    }).catch(function (err) {
      showStep('coPay');
      $('coError').textContent = err.message || 'Something went wrong. Please try again.';
    });
  }

  /* ---------- Voucher ---------- */
  function fmtDate(d) { return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); }

  function qrText(v) { return v.qr; }

  function completeSuccess(res, toEmail) {
    var sv = res.voucher;
    toEmail = toEmail || fields.rEmail.value.trim();
    saveIssued(res, toEmail);
    var v = {
      code: sv.code,
      amount: sv.amount_cents / 100,
      to: sv.recipient_name,
      from: sv.buyer_name,
      message: sv.personal_message || '',
      expires: new Date(sv.expires_at),
      toEmail: toEmail,
      qr: null
    };
    state.token = res.token;
    v.qr = res.links.redeem; // staff redemption URL on the voucher server
    state.voucher = v;
    $('viewOnline').href = res.links.voucher;
    $('voucherLink').value = res.links.voucher;
    v.link = res.links.voucher;

    $('okEmail').textContent = v.toEmail;
    $('okCode').textContent = v.code;
    $('okExpiry').textContent = fmtDate(v.expires);
    var text = 'Sospiri Gift Card \u00B7 ' + money(v.amount) + '\nCode: ' + v.code + '\nValid until ' + fmtDate(v.expires) + '\nCheck balance and QR: ' + v.link + '\nIOI Central Boulevard Towers #07-02, Singapore';
    $('shareWa').href = 'https://wa.me/?text=' + encodeURIComponent('A gift for you from ' + v.from + '! ' + text);
    $('shareMail').href = 'mailto:?subject=' + encodeURIComponent('Your Sospiri Gift Card') + '&body=' + encodeURIComponent('Hi ' + v.to + ',\n\n' + v.from + ' sent you a Sospiri gift card.\n\n' + text);
    showStep('coSuccess');
    $('step2').classList.remove('is-active'); $('step2').classList.add('is-done');
    drawQR($('qrCanvas'), qrText(v), 440, 4);
    $('qrCanvas').style.width = '160px'; $('qrCanvas').style.height = '160px';
    (document.fonts && document.fonts.load ? Promise.all([
      document.fonts.load('80px Sacramento'), document.fonts.load('150px Italianno'),
      document.fonts.load('22px Lora'), document.fonts.load('italic 22px Lora')
    ]).catch(function () {}) : Promise.resolve()).then(function () { drawVoucher($('voucherCanvas'), v); });
  }

  /* QR painter */
  function drawQR(canvas, text, px, quiet) {
    var qr = window.makeQR(text), n = qr.size, cell = Math.floor(px / (n + quiet * 2));
    var total = cell * (n + quiet * 2);
    canvas.width = canvas.height = total;
    var c = canvas.getContext('2d');
    c.fillStyle = '#ffffff'; c.fillRect(0, 0, total, total);
    c.fillStyle = '#2b1d16';
    for (var y = 0; y < n; y++) for (var x = 0; x < n; x++)
      if (qr.modules[y][x]) c.fillRect((x + quiet) * cell, (y + quiet) * cell, cell, cell);
    return total;
  }

  /* Voucher painter (no images used, so the canvas can always be exported) */
  function spaced(c, str, x, y, gap, align) {
    var w = 0, i;
    for (i = 0; i < str.length; i++) w += c.measureText(str[i]).width + (i < str.length - 1 ? gap : 0);
    var cx = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    for (i = 0; i < str.length; i++) { c.fillText(str[i], cx, y); cx += c.measureText(str[i]).width + gap; }
    return w;
  }
  function wrap(c, text, maxW) {
    var words = text.split(/\s+/), lines = [], line = '';
    words.forEach(function (w) {
      var t = line ? line + ' ' + w : w;
      if (c.measureText(t).width > maxW && line) { lines.push(line); line = w; } else line = t;
    });
    if (line) lines.push(line);
    return lines;
  }
  function rr(c, x, y, w, h, r) {
    c.beginPath(); c.moveTo(x + r, y); c.arcTo(x + w, y, x + w, y + h, r); c.arcTo(x + w, y + h, x, y + h, r);
    c.arcTo(x, y + h, x, y, r); c.arcTo(x, y, x + w, y, r); c.closePath();
  }

  function drawVoucher(canvas, v) {
    var W = 1200, H = 640, S = 2, SPLIT = 800;
    canvas.width = W * S; canvas.height = H * S;
    var c = canvas.getContext('2d');
    c.scale(S, S);
    c.clearRect(0, 0, W, H);

    // card body
    c.save(); rr(c, 0, 0, W, H, 26); c.clip();
    var g = c.createLinearGradient(0, 0, SPLIT, H);
    g.addColorStop(0, '#6d1049'); g.addColorStop(1, '#3a0a28');
    c.fillStyle = g; c.fillRect(0, 0, SPLIT, H);
    var glow = c.createRadialGradient(SPLIT - 40, H, 10, SPLIT - 40, H, 440);
    glow.addColorStop(0, 'rgba(224,90,26,.5)'); glow.addColorStop(1, 'rgba(224,90,26,0)');
    c.fillStyle = glow; c.fillRect(0, 0, SPLIT, H);
    c.fillStyle = '#fdfbf7'; c.fillRect(SPLIT, 0, W - SPLIT, H);
    c.restore();

    c.strokeStyle = 'rgba(255,255,255,.3)'; c.lineWidth = 2;
    rr(c, 22, 22, SPLIT - 44, H - 44, 16); c.stroke();

    c.textBaseline = 'alphabetic'; c.textAlign = 'left';
    // brand + title
    c.fillStyle = '#fdfbf7'; c.font = '120px Sacramento, cursive';
    c.fillText('Sospiri', 64, 148);
    c.fillStyle = '#ffb386'; c.font = '600 26px Lora, serif';
    spaced(c, 'GIFT VOUCHER', 70, 202, 6, 'left');

    // amount
    // Shrink large amounts (e.g. SGD 2500) so they stay inside the card frame.
    c.fillStyle = '#ffffff';
    var amountText = 'SGD ' + v.amount, amountSize = 230;
    c.font = amountSize + 'px Italianno, cursive';
    while (c.measureText(amountText).width > SPLIT - 130 && amountSize > 120) {
      amountSize -= 10; c.font = amountSize + 'px Italianno, cursive';
    }
    c.fillText(amountText, 60, 404);

    // for / from
    c.font = '600 22px Lora, serif'; c.fillStyle = '#ffb386';
    spaced(c, 'FOR', 70, 456, 5, 'left');
    spaced(c, 'FROM', 424, 456, 5, 'left');
    c.fillStyle = '#ffffff'; c.font = 'italic 40px Lora, serif';
    c.fillText(clip(c, v.to, 330), 70, 504);
    c.fillText(clip(c, v.from, 330), 424, 504);

    // message
    c.font = 'italic 27px Lora, serif'; c.fillStyle = 'rgba(255,255,255,.92)';
    var msg = v.message || 'Enjoy an unforgettable evening above Singapore\u2019s skyline.';
    wrap(c, '\u201C' + msg + '\u201D', 690).slice(0, 2).forEach(function (l, i) { c.fillText(l, 70, 556 + i * 36); });

    // perforation
    c.setLineDash([8, 10]); c.strokeStyle = 'rgba(43,29,22,.3)'; c.lineWidth = 2;
    c.beginPath(); c.moveTo(SPLIT, 44); c.lineTo(SPLIT, H - 44); c.stroke(); c.setLineDash([]);

    // stub
    var cx = SPLIT + (W - SPLIT) / 2;
    c.fillStyle = '#e05a1a'; c.font = '600 21px Lora, serif';
    spaced(c, 'SCAN TO REDEEM', cx, 70, 4, 'center');
    var qc = document.createElement('canvas'); var qsz = drawQR(qc, qrText(v), 480, 3);
    c.fillStyle = '#ffffff'; rr(c, cx - 135, 94, 270, 270, 12); c.fill();
    c.strokeStyle = 'rgba(43,29,22,.18)'; c.lineWidth = 1.5; c.stroke();
    c.imageSmoothingEnabled = false;
    c.drawImage(qc, 0, 0, qsz, qsz, cx - 122, 107, 244, 244);
    c.fillStyle = '#2b1d16'; c.font = '600 33px Lora, serif';
    spaced(c, v.code, cx, 420, 3, 'center');
    // All stub text is centred on the stub so nothing runs past the card edge.
    c.textAlign = 'center';
    c.fillStyle = '#4a3b31'; c.font = '25px Lora, serif';
    c.fillText('Valid until ' + fmtDate(v.expires), cx, 462, 340);
    c.fillStyle = '#e05a1a'; c.font = '64px Sacramento, cursive';
    c.fillText('Sospiri Singapore', cx, 540, 360);
    c.fillStyle = '#4a3b31'; c.font = '20px Lora, serif';
    c.fillText('IOI Central Boulevard Towers #07-02', cx, 584, 360);
    c.fillText('+65 9478 0906', cx, 612, 360);
    c.textAlign = 'left';

    // ticket notches
    c.globalCompositeOperation = 'destination-out';
    c.beginPath(); c.arc(SPLIT, 0, 22, 0, Math.PI * 2); c.fill();
    c.beginPath(); c.arc(SPLIT, H, 22, 0, Math.PI * 2); c.fill();
    c.globalCompositeOperation = 'source-over';
  }
  function clip(c, s, maxW) {
    if (c.measureText(s).width <= maxW) return s;
    while (s.length > 1 && c.measureText(s + '\u2026').width > maxW) s = s.slice(0, -1);
    return s + '\u2026';
  }

  /* ---------- Actions ---------- */
  function download(canvas, name) {
    canvas.toBlob(function (blob) {
      if (!blob) { toast('Could not create the image.'); return; }
      var a = document.createElement('a');
      a.href = URL.createObjectURL(blob); a.download = name;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 1500);
    }, 'image/png');
  }
  $('dlVoucher').addEventListener('click', function () { if (state.voucher) { download($('voucherCanvas'), 'Sospiri-Voucher-' + state.voucher.code + '.png'); toast('Voucher downloaded'); } });
  $('dlQr').addEventListener('click', function () {
    if (!state.voucher) return;
    var big = document.createElement('canvas');
    drawQR(big, qrText(state.voucher), 800, 4);
    download(big, 'Sospiri-QR-' + state.voucher.code + '.png'); toast('QR code downloaded');
  });
  function copy(text, ok) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text).then(function () { toast(ok); }, function () { toast('Copy failed'); });
    } else {
      var t = document.createElement('textarea'); t.value = text; document.body.appendChild(t); t.select();
      try { document.execCommand('copy'); toast(ok); } catch (e) { toast('Copy failed'); } t.remove();
    }
  }
  $('copyCode').addEventListener('click', function () { if (state.voucher) copy(state.voucher.code, 'Code copied'); });
  $('copyLink').addEventListener('click', function () { if (state.voucher) copy(state.voucher.link, 'Link copied'); });
  $('voucherLink').addEventListener('focus', function () { this.select(); });
  $('shareBtn').addEventListener('click', function () {
    var v = state.voucher; if (!v) return;
    var text = 'Sospiri Gift Card \u00B7 ' + money(v.amount) + ' \u00B7 Code ' + v.code + '\nCheck balance and QR: ' + v.link;
    $('voucherCanvas').toBlob(function (blob) {
      var file = blob ? new File([blob], 'Sospiri-Voucher.png', { type: 'image/png' }) : null;
      if (navigator.canShare && file && navigator.canShare({ files: [file] })) {
        navigator.share({ files: [file], title: 'Sospiri Gift Card', text: text }).catch(function () {});
      } else if (navigator.share) {
        navigator.share({ title: 'Sospiri Gift Card', text: text }).catch(function () {});
      } else {
        copy(text, 'Voucher details copied \u2014 paste to share');
      }
    }, 'image/png');
  });

  refresh();

  // If the page reloaded after a successful payment, show the same voucher again.
  var saved = loadIssued();
  if (saved && saved.res && saved.res.voucher && saved.res.links) {
    openModal();
    completeSuccess(saved.res, saved.toEmail);
  }
})();
