'use strict';
const fs = require('fs');
const path = require('path');
const config = require('./config');

const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
}[c]));
const money = (cents) => 'SGD ' + (cents / 100).toFixed(2);
const fmtDate = (iso) => new Date(iso).toLocaleDateString('en-GB', {
  day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Singapore'
});

// Sends via Resend when RESEND_API_KEY is set. Otherwise writes the email to server/outbox/ for manual checking.
async function deliver({ to, subject, html }) {
  if (!config.resendApiKey) {
    // Serverless hosts (Vercel) have a read-only disk, so just log that the email was skipped.
    if (process.env.VERCEL) {
      console.log(`[email] not sent to ${to} ("${subject}"): RESEND_API_KEY is not set`);
      return;
    }
    fs.mkdirSync(config.outboxDir, { recursive: true });
    const file = path.join(config.outboxDir, `${Date.now()}-${to.replace(/[^a-z0-9.@-]/gi, '_')}.html`);
    fs.writeFileSync(file, `<!-- SIMULATED EMAIL (no RESEND_API_KEY set)\nTo: ${to}\nSubject: ${subject}\n-->\n${html}`);
    console.log(`[email] simulated to ${to} -> ${file}`);
    return;
  }
  const res = await fetch('https://api.resend.com/emails', {
    method: 'POST',
    headers: { Authorization: `Bearer ${config.resendApiKey}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ from: config.emailFrom, to: [to], subject, html })
  });
  if (!res.ok) throw new Error(`Resend responded ${res.status}: ${await res.text()}`);
}

function voucherHtml(v, token, forRecipient) {
  const link = `${config.publicBaseUrl}/voucher.html?t=${encodeURIComponent(token)}`;
  const intro = forRecipient
    ? `${esc(v.buyer_name)} has sent you a Sospiri gift card.`
    : `Thank you for your purchase. Your gift card has been sent to ${esc(v.recipient_name)}.`;
  const message = v.personal_message
    ? `<blockquote style="margin:16px 0;padding:12px 16px;border-left:3px solid #e05a1a;font-style:italic">${esc(v.personal_message)}</blockquote>`
    : '';
  const row = (label, value) =>
    `<tr><td style="padding:6px 0;color:#6b5b50">${label}</td><td style="padding:6px 0;text-align:right"><b>${value}</b></td></tr>`;
  return `<div style="font-family:Georgia,serif;max-width:560px;margin:0 auto;color:#2b1d16">
  <h2 style="color:#6d1049;font-weight:normal">Sospiri Gift Card</h2>
  <p>Hi ${esc(forRecipient ? v.recipient_name : v.buyer_name)},</p>
  <p>${intro}</p>
  ${message}
  <table style="width:100%;border-collapse:collapse;border-top:1px solid #e6dcd3;border-bottom:1px solid #e6dcd3">
    ${row('Value', money(v.amount_cents))}
    ${row('Balance', money(v.balance_cents))}
    ${row('Code', esc(v.code))}
    ${row('Valid until', fmtDate(v.expires_at))}
  </table>
  <p style="margin:24px 0"><a href="${link}" style="background:#6d1049;color:#fff;padding:12px 20px;text-decoration:none;border-radius:4px">View voucher and QR code</a></p>
  <p style="font-size:12px;color:#6b5b50">Show the QR code or the code above to our staff at Sospiri, IOI Central Boulevard Towers #07-02. Anyone with this link can use the voucher, so keep this email private. Terms apply.</p>
</div>`;
}

// Sends the voucher to the recipient, and a copy to the buyer for purchases.
async function sendVoucherEmails(v, token) {
  const jobs = [];
  if (v.recipient_email) {
    jobs.push(deliver({ to: v.recipient_email, subject: 'Your Sospiri gift card', html: voucherHtml(v, token, true) }));
  }
  if (v.buyer_email && v.buyer_email !== v.recipient_email) {
    jobs.push(deliver({ to: v.buyer_email, subject: 'Your Sospiri gift card purchase', html: voucherHtml(v, token, false) }));
  }
  await Promise.all(jobs);
}

module.exports = { sendVoucherEmails };
