(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var state = { amount: 100, voucher: null };

  var form = $('giftForm'), payBtn = $('payBtn'), payNote = $('payNote');
  var fields = { rName: $('rName'), rEmail: $('rEmail'), sName: $('sName'), sEmail: $('sEmail'), sMsg: $('sMsg') };
  var modal = $('checkoutModal');
  var emailRe = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

  function money(n) { return 'SGD ' + Number(n).toFixed(2); }
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function toast(msg) {
    var t = $('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toast._t); toast._t = setTimeout(function () { t.classList.remove('show'); }, 2600);
  }

  /* ---------- Details step ---------- */
  function isValid() {
    return fields.rName.value.trim() && emailRe.test(fields.rEmail.value.trim()) &&
           fields.sName.value.trim() && emailRe.test(fields.sEmail.value.trim());
  }
  function refresh() {
    $('pvAmount').textContent = 'SGD ' + state.amount;
    $('sumValue').textContent = money(state.amount);
    $('sumTotal').textContent = money(state.amount);
    $('pvFor').textContent = 'For ' + (fields.rName.value.trim() || 'Recipient');
    var ok = !!isValid();
    payBtn.disabled = !ok;
    payNote.style.visibility = ok ? 'hidden' : 'visible';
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
    fields[k].addEventListener('input', function () { fields[k].classList.remove('invalid'); refresh(); });
    fields[k].addEventListener('blur', function () {
      var f = fields[k];
      if (f.required) {
        var ok = f.type === 'email' ? emailRe.test(f.value.trim()) : f.value.trim().length > 0;
        f.classList.toggle('invalid', !ok && f.value.length > 0);
      }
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
    modal.querySelectorAll('#payForm .field').forEach(function (f) { f.classList.remove('invalid'); });
    showStep('coPay');
    modal.hidden = false;
    document.body.classList.add('modal-open');
    $('step1').classList.remove('is-active'); $('step1').classList.add('is-done');
    $('step2').classList.add('is-active');
    requestAnimationFrame(function () { modal.classList.add('open'); });
    setTimeout(function () { $('cName').focus(); }, 250);
  }
  function closeModal() {
    modal.classList.remove('open');
    document.body.classList.remove('modal-open');
    setTimeout(function () { modal.hidden = true; }, 250);
    if (!state.voucher || $('coSuccess').hidden) {
      $('step2').classList.remove('is-active');
      $('step1').classList.remove('is-done'); $('step1').classList.add('is-active');
    }
    if (lastFocus) lastFocus.focus();
  }
  payBtn.addEventListener('click', function () { if (isValid()) openModal(); });
  modal.addEventListener('click', function (e) { if (e.target.closest('[data-close]')) closeModal(); });
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape' && !modal.hidden) closeModal(); });

  /* ---------- Card field formatting ---------- */
  $('cNum').addEventListener('input', function (e) {
    var d = e.target.value.replace(/\D/g, '').slice(0, 19);
    e.target.value = d.replace(/(.{4})/g, '$1 ').trim();
  });
  $('cExp').addEventListener('input', function (e) {
    var d = e.target.value.replace(/\D/g, '').slice(0, 4);
    e.target.value = d.length > 2 ? d.slice(0, 2) + '/' + d.slice(2) : d;
  });
  $('cCvc').addEventListener('input', function (e) { e.target.value = e.target.value.replace(/\D/g, '').slice(0, 4); });

  function validatePay() {
    var bad = [], num = $('cNum').value.replace(/\s/g, ''), exp = $('cExp').value, m = /^(\d{2})\/(\d{2})$/.exec(exp);
    if (!$('cName').value.trim()) bad.push($('cName'));
    if (num.length < 13) bad.push($('cNum'));
    var expOk = false;
    if (m) {
      var mm = +m[1], yy = 2000 + +m[2], now = new Date();
      expOk = mm >= 1 && mm <= 12 && (yy > now.getFullYear() || (yy === now.getFullYear() && mm >= now.getMonth() + 1));
    }
    if (!expOk) bad.push($('cExp'));
    if ($('cCvc').value.length < 3) bad.push($('cCvc'));
    modal.querySelectorAll('#payForm .field').forEach(function (f) { f.classList.toggle('invalid', bad.indexOf(f) > -1); });
    return bad;
  }

  $('payForm').addEventListener('submit', function (e) {
    e.preventDefault();
    var bad = validatePay();
    if (bad.length) {
      $('coError').textContent = 'Please check the highlighted card details.';
      bad[0].focus();
      return;
    }
    $('coError').textContent = '';
    showStep('coProcessing');
    setTimeout(function () { completePayment(); }, 2000);
  });

  /* ---------- Voucher ---------- */
  function makeCode() {
    var chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789', out = '';
    var arr = new Uint32Array(8);
    (window.crypto || window.msCrypto).getRandomValues(arr);
    for (var i = 0; i < 8; i++) out += chars[arr[i] % chars.length];
    return 'SOSP-' + out.slice(0, 4) + '-' + out.slice(4);
  }
  function fmtDate(d) { return d.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }); }

  function completePayment() {
    var issued = new Date(), expires = new Date(issued);
    expires.setFullYear(expires.getFullYear() + 1);
    var v = {
      code: makeCode(), amount: state.amount,
      to: fields.rName.value.trim(), toEmail: fields.rEmail.value.trim(),
      from: fields.sName.value.trim(), fromEmail: fields.sEmail.value.trim(),
      message: fields.sMsg.value.trim(),
      issued: issued.toISOString(), expires: expires.toISOString()
    };
    state.voucher = v;
    try {
      var list = JSON.parse(localStorage.getItem('sospiriVouchers') || '[]');
      list.push(v); localStorage.setItem('sospiriVouchers', JSON.stringify(list));
    } catch (err) { /* storage unavailable – ignore */ }

    $('okEmail').textContent = v.toEmail;
    $('okCode').textContent = v.code;
    $('okExpiry').textContent = fmtDate(expires);
    var text = 'Sospiri Gift Card · ' + money(v.amount) + '\nCode: ' + v.code + '\nValid until ' + fmtDate(expires) + '\nIOI Central Boulevard Towers #07-02, Singapore';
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
  function qrText(v) { return 'SOSPIRI GIFT CARD|' + v.code + '|SGD ' + v.amount; }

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
    c.fillStyle = '#ffffff'; c.font = '230px Italianno, cursive';
    c.fillText('SGD ' + v.amount, 60, 404);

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
    c.fillStyle = '#4a3b31'; c.font = '25px Lora, serif';
    c.fillText('Valid until ' + fmtDate(new Date(v.expires)), cx, 462, 360);
    c.textAlign = 'center';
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
  $('shareBtn').addEventListener('click', function () {
    var v = state.voucher; if (!v) return;
    var text = 'Sospiri Gift Card \u00B7 ' + money(v.amount) + ' \u00B7 Code ' + v.code;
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
})();
