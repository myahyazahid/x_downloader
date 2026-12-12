// Ambil info tweet + semua media (video, GIF, foto) beserta resolusinya.
// Sumber: FxTwitter (metadata) + syndication Twitter (daftar resolusi lengkap).
const UA = 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Mobile Safari/537.36';

const getJson = async (url) => {
  const r = await fetch(url, { headers: { 'User-Agent': UA, Accept: 'application/json' } });
  if (!r.ok) throw Object.assign(new Error('HTTP ' + r.status), { status: r.status });
  return r.json();
};

// Ukuran asli dari CDN. Kalau gagal, estimasi dari bitrate tetap dipakai.
async function fillRealSize(v) {
  try {
    const r = await fetch(v.url, { method: 'HEAD', headers: { 'User-Agent': UA, Referer: 'https://x.com/' }, signal: AbortSignal.timeout(3000) });
    const len = Number(r.headers.get('content-length'));
    if (r.ok && len > 0) { v.size = len; v.approx = false; }
  } catch {}
}

// Tentukan pesan error saat kedua sumber tidak memberi data tweet
function sourceError(fx, syn) {
  const note = syn.status === 'fulfilled' ? String(syn.value?.tombstone?.text?.text || '') : '';
  if (/deleted/i.test(note)) return [404, 'Tweet ini sudah dihapus oleh pembuatnya.'];
  if (/limits who can view|protected/i.test(note)) return [403, 'Akun ini membatasi siapa yang bisa melihat tweetnya.'];
  const status = fx.status === 'rejected' ? fx.reason?.status : fx.value?.code;
  if (status === 401) return [403, 'Tweet ini dari akun privat.'];
  if (status === 404) return [404, 'Tweet tidak ditemukan. Mungkin sudah dihapus atau linknya salah.'];
  return [503, 'Sumber data sedang bermasalah atau kena batas permintaan. Coba lagi sebentar.'];
}

function synToken(id) {
  return ((Number(id) / 1e15) * Math.PI).toString(36).replace(/(0+|\.)/g, '');
}

function slug(text, max = 36) {
  const s = String(text || '')
    .replace(/https?:\/\/\S+/g, ' ').replace(/[@#]\w+/g, ' ')
    .normalize('NFKD').replace(/[̀-ͯ]/g, '')
    .replace(/[^a-zA-Z0-9]+/g, ' ').trim().toLowerCase();
  if (!s) return '';
  let out = '';
  for (const w of s.split(' ')) {
    if ((out ? out + '-' + w : w).length > max) break;
    out = out ? out + '-' + w : w;
  }
  return out || s.slice(0, max);
}

function shortCode(str) {
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) { h ^= str.charCodeAt(i); h = Math.imul(h, 16777619); }
  return (h >>> 0).toString(36).slice(0, 6).padStart(6, '0');
}

function resOf(url, w, h) {
  const m = String(url).match(/\/(\d+)x(\d+)\//);
  if (m) return { width: +m[1], height: +m[2] };
  return { width: w || 0, height: h || 0 };
}

// Ubah daftar varian mentah menjadi format seragam, mp4 saja, tertinggi dulu
function normVariants(list, duration, w, h) {
  const seen = new Set();
  return (list || [])
    .filter(v => v && v.url && !/\.m3u8/.test(v.url) && (!v.content_type || /mp4/.test(v.content_type)))
    .map(v => {
      const r = resOf(v.url, w, h);
      const bitrate = v.bitrate || 0;
      return { url: v.url, width: r.width, height: r.height, bitrate,
        size: bitrate && duration ? Math.round(bitrate * duration / 8) : 0, approx: true };
    })
    .filter(v => !seen.has(v.url) && seen.add(v.url))
    .sort((a, b) => (Math.min(b.width, b.height) - Math.min(a.width, a.height)) || (b.bitrate - a.bitrate));
}

function fromSyndication(d) {
  return (d.mediaDetails || []).map(m => {
    const w = m.original_info?.width, h = m.original_info?.height;
    if (m.type === 'photo') {
      return { type: 'photo', thumb: m.media_url_https, width: w, height: h,
        variants: [{ url: m.media_url_https + '?name=orig', width: w, height: h, size: 0, bitrate: 0 }] };
    }
    const dur = (m.video_info?.duration_millis || 0) / 1000;
    return { type: m.type === 'animated_gif' ? 'gif' : 'video', thumb: m.media_url_https, width: w, height: h,
      duration: dur, variants: normVariants(m.video_info?.variants, dur, w, h) };
  });
}

function fromFx(t) {
  const out = [];
  const all = t.media?.all || [...(t.media?.videos || []), ...(t.media?.photos || [])];
  for (const m of all) {
    if (m.type === 'photo') {
      const base = String(m.url).split('?')[0];
      out.push({ type: 'photo', thumb: m.url, width: m.width, height: m.height,
        variants: [{ url: base + '?name=orig', width: m.width, height: m.height, size: 0, bitrate: 0 }] });
    } else {
      const dur = m.duration || 0;
      const raw = (m.variants && m.variants.length ? m.variants : (m.formats || []))
        .map(v => ({ url: v.url, bitrate: v.bitrate, content_type: v.content_type || v.container && 'video/' + v.container }));
      if (!raw.length && m.url) raw.push({ url: m.url, bitrate: 0 });
      out.push({ type: m.type === 'gif' ? 'gif' : 'video', thumb: m.thumbnail_url, width: m.width, height: m.height,
        duration: dur, variants: normVariants(raw, dur, m.width, m.height) });
    }
  }
  return out;
}

export default async function handler(req, res) {
  // Default tanpa cache, supaya kegagalan sementara tidak nyangkut di CDN
  res.setHeader('Cache-Control', 'no-store');
  const raw = String(req.query.id || req.query.url || '');
  const id = (raw.match(/status(?:es)?\/(\d{5,25})/) || raw.match(/^(\d{5,25})$/) || [])[1];
  if (!id) return res.status(400).json({ error: 'Link tweet tidak valid. Tempel link seperti https://x.com/user/status/123...' });

  const [fx, syn] = await Promise.allSettled([
    getJson(`https://api.fxtwitter.com/i/status/${id}`),
    getJson(`https://cdn.syndication.twimg.com/tweet-result?id=${id}&lang=en&token=${synToken(id)}`),
  ]);
  const t = fx.status === 'fulfilled' ? fx.value.tweet : null;
  const s = syn.status === 'fulfilled' && syn.value && syn.value.__typename !== 'TweetTombstone' ? syn.value : null;
  if (!t && !s) {
    const [status, error] = sourceError(fx, syn);
    return res.status(status).json({ error });
  }

  // Media: syndication punya daftar resolusi paling lengkap; FxTwitter sebagai cadangan
  let media = s ? fromSyndication(s) : [];
  const fxMedia = t ? fromFx(t) : [];
  if (!media.length || media.every(m => m.type !== 'photo' && m.variants.length === 0)) media = fxMedia;
  media = media.filter(m => m.variants && m.variants.length);
  if (!media.length) return res.status(404).json({ error: 'Tweet ini tidak berisi video, GIF, atau foto.' });

  const text = t?.text ?? s?.text ?? '';
  const handle = t?.author?.screen_name || s?.user?.screen_name || '';
  const base = slug(text) || slug(handle, 20) || 'x-media';
  media.forEach((m, i) => {
    m.variants.forEach(v => {
      const ext = m.type === 'photo' ? (String(v.url).match(/format=(\w+)/)?.[1] || (String(v.url).split('?')[0].match(/\.(jpe?g|png|webp)$/i)?.[1]) || 'jpg') : 'mp4';
      const res = m.type === 'photo' ? '' : '_' + (Math.min(v.width, v.height) || v.height || 0) + 'p';
      v.filename = `${base}_${shortCode(v.url)}${res}.${ext.toLowerCase()}`;
    });
    m.index = i + 1;
  });

  await Promise.all(media.filter(m => m.type !== 'photo').flatMap(m => m.variants.map(fillRealSize)));

  res.setHeader('Cache-Control', 's-maxage=300, stale-while-revalidate=600');
  return res.status(200).json({
    id,
    url: `https://x.com/${handle || 'i'}/status/${id}`,
    text,
    author: {
      name: t?.author?.name || s?.user?.name || handle,
      handle,
      avatar: t?.author?.avatar_url || s?.user?.profile_image_url_https || '',
    },
    stats: {
      likes: t?.likes ?? s?.favorite_count ?? null,
      retweets: t?.retweets ?? null,
      replies: t?.replies ?? s?.conversation_count ?? null,
      views: t?.views ?? null,
    },
    created_at: t?.created_at || s?.created_at || null,
    media,
  });
}
