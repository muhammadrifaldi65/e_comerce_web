'use strict';
/*
 * Pengirim email SMTP sederhana tanpa dependency tambahan.
 * Mendukung TLS langsung (port 465) dan STARTTLS (port 587), AUTH LOGIN/PLAIN.
 * Konfigurasi lewat environment:
 *   SMTP_HOST (default smtp.gmail.com), SMTP_PORT (default 465),
 *   SMTP_USER (alamat email Anda), SMTP_PASS (App Password Gmail), MAIL_FROM_NAME (default Falstore)
 *   SMTP_SECURE (opsional: true = TLS langsung; default otomatis true untuk port 465)
 */
const net = require('node:net');
const tls = require('node:tls');
const crypto = require('node:crypto');
const os = require('node:os');

function config() {
  const user = process.env.SMTP_USER?.trim(), pass = process.env.SMTP_PASS?.replace(/\s+/g, '');
  if (!user || !pass) return null;
  const port = Number(process.env.SMTP_PORT || 465);
  return {host: process.env.SMTP_HOST?.trim() || 'smtp.gmail.com', port, secure: process.env.SMTP_SECURE ? /^(1|true|yes)$/i.test(process.env.SMTP_SECURE) : port === 465, user, pass, fromName: process.env.MAIL_FROM_NAME?.trim() || 'Falstore'};
}
const configured = () => Boolean(config());

function encodeHeader(value) { return /^[\x20-\x7e]*$/.test(value) ? value : `=?UTF-8?B?${Buffer.from(value).toString('base64')}?=`; }
function wrap64(text) { return Buffer.from(text, 'utf8').toString('base64').replace(/.{1,76}/g, '$&\r\n'); }
function cleanAddress(value) { const v = String(value).trim(); if (!/^[^\s@<>"',;]+@[^\s@<>"',;]+\.[^\s@<>"',;]+$/.test(v)) throw new Error('Alamat email tidak valid.'); return v; }

function buildMessage({from, fromName, to, subject, text, html}) {
  const boundary = 'fs-' + crypto.randomBytes(12).toString('hex');
  const domain = from.split('@')[1];
  const lines = [
    `From: ${encodeHeader(fromName)} <${from}>`, `To: <${to}>`, `Subject: ${encodeHeader(subject)}`,
    `Date: ${new Date().toUTCString()}`, `Message-ID: <${crypto.randomUUID()}@${domain}>`, 'MIME-Version: 1.0',
    `Content-Type: multipart/alternative; boundary="${boundary}"`, '',
    `--${boundary}`, 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap64(text),
    `--${boundary}`, 'Content-Type: text/html; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', wrap64(html),
    `--${boundary}--`, '',
  ];
  return lines.join('\r\n').replace(/\r\n\./g, '\r\n..');
}

// Klien SMTP berbasis promise: membaca balasan (termasuk multi-baris) satu per satu.
function smtpSession(socket) {
  let buffer = '', waiting = null, failed = null;
  const replies = [];
  const pump = () => {
    while (true) {
      const lines = buffer.split('\r\n'); let end = -1;
      for (let i = 0; i < lines.length - 1; i++) if (/^\d{3} /.test(lines[i]) || /^\d{3}$/.test(lines[i])) { end = i; break; }
      if (end < 0) return;
      const reply = lines.slice(0, end + 1);
      buffer = lines.slice(end + 1).join('\r\n');
      replies.push({code: Number(reply[end].slice(0, 3)), text: reply.map(l => l.slice(4)).join('\n')});
      if (waiting) { const w = waiting; waiting = null; w.resolve(replies.shift()); }
    }
  };
  const onData = chunk => { buffer += Buffer.isBuffer(chunk) ? chunk.toString('utf8') : chunk; pump(); };
  const onError = e => { failed = e; if (waiting) { waiting.reject(e); waiting = null; } };
  const onClose = () => { if (waiting) { waiting.reject(new Error('Koneksi SMTP tertutup.')); waiting = null; } };
  const attach = s => { s.on('data', onData); s.on('error', onError); s.on('close', onClose); };
  const detach = s => { s.off('data', onData); s.off('error', onError); s.off('close', onClose); };
  attach(socket);
  const read = () => new Promise((resolve, reject) => { if (failed) return reject(failed); if (replies.length) return resolve(replies.shift()); waiting = {resolve, reject}; });
  return {
    read,
    async cmd(line, expect, hide) {
      if (line != null) socket.write(line + '\r\n');
      const r = await read();
      if (!expect.includes(r.code)) throw Object.assign(new Error(`SMTP ${hide || line?.split(' ')[0] || 'greeting'} ditolak (${r.code}): ${r.text.slice(0, 200)}`), {smtpCode: r.code});
      return r;
    },
    detach() { detach(socket); },
    replace(next) { socket = next; buffer = ''; attach(next); },
    get socket() { return socket; },
  };
}

async function sendMail({to, subject, text, html}) {
  const c = config();
  if (!c) throw Object.assign(new Error('Email belum dikonfigurasi (SMTP_USER / SMTP_PASS).'), {code: 'MAIL_NOT_CONFIGURED'});
  const recipient = cleanAddress(to), from = cleanAddress(c.user);
  const connect = () => new Promise((resolve, reject) => {
    const s = c.secure ? tls.connect({host: c.host, port: c.port, servername: c.host}) : net.connect({host: c.host, port: c.port});
    s.setTimeout(20000, () => s.destroy(new Error('Koneksi SMTP timeout.')));
    s.once(c.secure ? 'secureConnect' : 'connect', () => resolve(s));
    s.once('error', reject);
  });
  const socket = await connect();
  const smtp = smtpSession(socket);
  const helo = os.hostname().replace(/[^A-Za-z0-9.-]/g, '') || 'falstore.local';
  try {
    await smtp.cmd(null, [220]);
    let ehlo = await smtp.cmd(`EHLO ${helo}`, [250]);
    if (!c.secure) {
      if (!/STARTTLS/i.test(ehlo.text)) throw new Error('Server SMTP tidak mendukung STARTTLS; koneksi tanpa enkripsi ditolak.');
      await smtp.cmd('STARTTLS', [220]);
      smtp.detach();
      const raw = smtp.socket;
      const secured = await new Promise((resolve, reject) => { const s = tls.connect({socket: raw, servername: c.host}, () => resolve(s)); s.once('error', reject); });
      secured.setTimeout(20000, () => secured.destroy(new Error('Koneksi SMTP timeout.')));
      smtp.replace(secured);
      ehlo = await smtp.cmd(`EHLO ${helo}`, [250]);
    }
    if (/AUTH[ =][^\n]*PLAIN/i.test(ehlo.text)) await smtp.cmd('AUTH PLAIN ' + Buffer.from(`\0${c.user}\0${c.pass}`).toString('base64'), [235], 'AUTH');
    else { await smtp.cmd('AUTH LOGIN', [334]); await smtp.cmd(Buffer.from(c.user).toString('base64'), [334], 'AUTH'); await smtp.cmd(Buffer.from(c.pass).toString('base64'), [235], 'AUTH'); }
    await smtp.cmd(`MAIL FROM:<${from}>`, [250]);
    await smtp.cmd(`RCPT TO:<${recipient}>`, [250, 251]);
    await smtp.cmd('DATA', [354]);
    await smtp.cmd(buildMessage({from, fromName: c.fromName, to: recipient, subject, text, html}) + '\r\n.', [250], 'DATA');
    await smtp.cmd('QUIT', [221]).catch(() => {});
  } finally { smtp.socket.end(); }
}

function otpEmail({name, code, minutes}) {
  const safe = String(name || 'Pelanggan').replace(/[&<>"']/g, '');
  const text = `Halo ${safe},\n\nKode OTP untuk mengatur ulang kata sandi Falstore Anda:\n\n${code}\n\nKode berlaku ${minutes} menit dan hanya dapat dipakai sekali. Jangan berikan kode ini kepada siapa pun, termasuk pihak yang mengaku dari Falstore.\n\nJika Anda tidak meminta reset kata sandi, abaikan email ini — kata sandi Anda tidak berubah.\n\nFalstore`;
  const html = `<!doctype html><html><body style="margin:0;background:#f6f7f9;font-family:Arial,Helvetica,sans-serif;color:#2B2D42">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f6f7f9;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:12px;overflow:hidden;border:1px solid #E4E7ED">
<tr><td style="background:#15161D;padding:22px 28px;border-bottom:4px solid #D10024"><span style="color:#ffffff;font-size:22px;font-weight:bold">Falstore</span></td></tr>
<tr><td style="padding:28px">
<p style="margin:0 0 12px;font-size:16px">Halo <b>${safe}</b>,</p>
<p style="margin:0 0 20px;font-size:14px;line-height:1.6">Gunakan kode OTP berikut untuk mengatur ulang kata sandi akun Falstore Anda:</p>
<div style="text-align:center;margin:0 0 20px"><span style="display:inline-block;font-size:34px;letter-spacing:10px;font-weight:bold;color:#D10024;background:#fdecef;border-radius:10px;padding:14px 22px;font-family:'Courier New',monospace">${code}</span></div>
<p style="margin:0 0 8px;font-size:13px;line-height:1.6">Kode berlaku <b>${minutes} menit</b> dan hanya dapat dipakai sekali.</p>
<p style="margin:0 0 8px;font-size:13px;line-height:1.6;color:#b45309"><b>Jangan berikan kode ini kepada siapa pun</b>, termasuk pihak yang mengaku dari Falstore.</p>
<p style="margin:16px 0 0;font-size:12px;line-height:1.6;color:#6b7180">Jika Anda tidak meminta reset kata sandi, abaikan email ini. Kata sandi Anda tidak akan berubah.</p>
</td></tr>
<tr><td style="background:#f6f7f9;padding:14px 28px;font-size:11px;color:#6b7180;text-align:center">Email otomatis dari Falstore · mohon tidak membalas email ini</td></tr>
</table></td></tr></table></body></html>`;
  return {subject: `${code} adalah kode OTP reset kata sandi Falstore`, text, html};
}

module.exports = {sendMail, otpEmail, configured, buildMessage};
