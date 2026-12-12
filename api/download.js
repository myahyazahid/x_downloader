import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';

// Proxy unduhan dari CDN Twitter/X, dengan nama file yang rapi & unik
const ALLOWED = ['video.twimg.com', 'pbs.twimg.com'];
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';
const EXT = { 'video/mp4': 'mp4', 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' };

function safeName(raw, ext) {
  const m = String(raw || '').match(/^(.*?)(?:\.(mp4|jpe?g|png|webp|gif))?$/i);
  const base = (m ? m[1] : '')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9_-]+/g, '-').replace(/-+/g, '-').replace(/^[-_]+|[-_]+$/g, '')
    .slice(0, 64);
  return base ? `${base}.${(m && m[2]) || ext}` : '';
}

function fallbackName(u, ext) {
  const id = (u.pathname.match(/\/(\d{6,})\//) || [])[1];
  const res = (u.pathname.match(/\/\d+x(\d+)\//) || [])[1];
  const code = id ? id.slice(-6) : Math.random().toString(36).slice(2, 8);
  return `x-media_${code}${res ? '_' + res + 'p' : ''}.${ext}`;
}

export default async function handler(req, res) {
  const { url, name } = req.query;
  if (!url) return res.status(400).json({ error: 'Parameter url kosong' });
  let u;
  try { u = new URL(url); } catch { return res.status(400).json({ error: 'URL tidak valid' }); }
  if (u.protocol !== 'https:' || !ALLOWED.some(d => u.hostname === d)) {
    return res.status(403).json({ error: 'Hanya URL media Twitter/X yang diizinkan' });
  }
  u.searchParams.delete('xdname');

  try {
    const headers = { 'User-Agent': UA, Referer: 'https://x.com/' };
    if (req.headers.range) headers.Range = req.headers.range;
    const up = await fetch(u.toString(), { headers });
    if (!up.ok && up.status !== 206) return res.status(up.status).json({ error: `Sumber membalas HTTP ${up.status}` });

    const type = (up.headers.get('content-type') || 'video/mp4').split(';')[0];
    const ext = EXT[type] || (u.hostname === 'pbs.twimg.com' ? 'jpg' : 'mp4');
    const filename = safeName(name, ext) || fallbackName(u, ext);

    res.status(up.status);
    res.setHeader('Content-Type', type);
    for (const h of ['content-length', 'content-range', 'accept-ranges']) {
      const v = up.headers.get(h); if (v) res.setHeader(h, v);
    }
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"; filename*=UTF-8''${encodeURIComponent(filename)}`);
    res.setHeader('Cache-Control', 'no-store');
    if (!up.body) return res.end();
    // pipeline ikut menutup koneksi ke sumber kalau unduhan dibatalkan
    await pipeline(Readable.fromWeb(up.body), res);
  } catch (err) {
    if (!res.headersSent) res.status(500).json({ error: 'Gagal mengunduh: ' + err.message });
    else res.destroy(); // putus, supaya file tidak utuh tidak dianggap selesai
  }
}
