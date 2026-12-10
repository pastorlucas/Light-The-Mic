// Video link parsing for YouTube and Facebook. Pure functions.

export interface VideoLink {
  platform: 'youtube' | 'facebook';
  id: string | null;
  canonical: string;
  embedUrl: string;
}

export type VideoParse = VideoLink | { error: string };

const YT_ID = /^[A-Za-z0-9_-]{11}$/;
const FB_ID = /^\d{5,25}$/;
const FB_CODE = /^[A-Za-z0-9_-]{4,64}$/;

export function youtubeEmbed(id: string): string {
  return `https://www.youtube-nocookie.com/embed/${id}?rel=0&modestbranding=1&playsinline=1`;
}

export function facebookEmbed(canonical: string): string {
  return `https://www.facebook.com/plugins/video.php?href=${encodeURIComponent(canonical)}&show_text=false&width=560&t=0`;
}

export function youtubeThumb(id: string): string {
  return `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;
}

export function parseVideoUrl(raw: string): VideoParse {
  let s = String(raw || '').trim();
  if (!s) return { error: 'Please paste the link to your performance video.' };
  if (!/^https?:\/\//i.test(s)) s = `https://${s}`;
  let u: URL;
  try {
    u = new URL(s);
  } catch {
    return { error: 'That does not look like a valid link.' };
  }
  const host = u.hostname.toLowerCase().replace(/^(www|m|mobile|web|mbasic|music|touch)\./, '');
  const segs = u.pathname.split('/').filter(Boolean);

  // ---------- YouTube ----------
  if (host === 'youtu.be' || host === 'youtube.com' || host === 'youtube-nocookie.com') {
    let id: string | null = null;
    if (host === 'youtu.be') id = segs[0] || null;
    else if (segs[0] === 'watch') id = u.searchParams.get('v');
    else if (['shorts', 'embed', 'live', 'v'].includes(segs[0] || '')) id = segs[1] || null;
    if (!id || !YT_ID.test(id)) {
      return { error: 'That YouTube link does not point to a single video. Open your video, tap Share, then Copy link.' };
    }
    return {
      platform: 'youtube',
      id,
      canonical: `https://www.youtube.com/watch?v=${id}`,
      embedUrl: youtubeEmbed(id),
    };
  }

  // ---------- Facebook ----------
  if (host === 'facebook.com' || host === 'fb.com' || host === 'fb.watch') {
    const fbErr = {
      error: 'That Facebook link does not point to a video. Open the video itself, tap Share, then Copy link. The video must be Public.',
    };
    const build = (canonical: string, id: string | null): VideoLink => ({
      platform: 'facebook',
      id,
      canonical,
      embedUrl: facebookEmbed(canonical),
    });

    if (host === 'fb.watch') {
      const code = segs[0];
      return code && FB_CODE.test(code) ? build(`https://fb.watch/${code}/`, null) : fbErr;
    }
    // /watch/?v=ID or /watch?v=ID, /video.php?v=ID
    if (segs[0] === 'watch' || segs[0] === 'video.php') {
      const v = u.searchParams.get('v');
      return v && FB_ID.test(v) ? build(`https://www.facebook.com/watch/?v=${v}`, v) : fbErr;
    }
    // /reel/ID
    if (segs[0] === 'reel') {
      const v = segs[1];
      return v && FB_ID.test(v) ? build(`https://www.facebook.com/reel/${v}`, v) : fbErr;
    }
    // /share/v/CODE, /share/r/CODE
    if (segs[0] === 'share' && (segs[1] === 'v' || segs[1] === 'r')) {
      const code = segs[2];
      return code && FB_CODE.test(code) ? build(`https://www.facebook.com/share/${segs[1]}/${code}/`, null) : fbErr;
    }
    // /{page-or-user}/videos/ID  or  /{page}/videos/{title-slug}/ID
    const vi = segs.indexOf('videos');
    if (vi >= 0) {
      const tail = segs.slice(vi + 1).reverse().find((x) => FB_ID.test(x));
      if (tail) {
        const owner = vi > 0 ? segs[vi - 1] : '';
        const canonical = owner ? `https://www.facebook.com/${owner}/videos/${tail}/` : `https://www.facebook.com/watch/?v=${tail}`;
        return build(canonical, tail);
      }
    }
    return fbErr;
  }

  return { error: 'Please use a public YouTube or Facebook video link.' };
}

export function isVideoLink(p: VideoParse): p is VideoLink {
  return !('error' in p);
}
