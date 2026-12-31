import { NextRequest, NextResponse } from 'next/server';
import {
  extractYouTubeId,
  mergeCaptionSegments,
  type RawCaptionSegment,
} from '@/lib/transcript';

interface CaptionTrack {
  baseUrl: string;
  languageCode: string;
  kind?: string;
}

interface OEmbedMeta {
  title: string;
  author: string;
  thumbnailUrl: string;
}

const DESKTOP_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

async function fetchOEmbed(videoId: string): Promise<OEmbedMeta> {
  const fallback: OEmbedMeta = {
    title: `YouTube Video (${videoId})`,
    author: 'YouTube',
    thumbnailUrl: `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg`,
  };
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(
        `https://www.youtube.com/watch?v=${videoId}`
      )}&format=json`,
      { next: { revalidate: 3600 } }
    );
    if (!res.ok) return fallback;
    const data = await res.json();
    return {
      title: typeof data.title === 'string' && data.title.trim() ? data.title.trim() : fallback.title,
      author:
        typeof data.author_name === 'string' && data.author_name.trim()
          ? data.author_name.trim()
          : fallback.author,
      thumbnailUrl:
        typeof data.thumbnail_url === 'string' && data.thumbnail_url.trim()
          ? data.thumbnail_url.trim()
          : fallback.thumbnailUrl,
    };
  } catch {
    return fallback;
  }
}

async function fetchCaptionTracksViaInnertube(videoId: string): Promise<CaptionTrack[]> {
  // 1. Fetch watch page to get INNERTUBE_API_KEY and fallback inline captionTracks.
  const watchRes = await fetch(`https://www.youtube.com/watch?v=${videoId}&hl=en`, {
    headers: { 'User-Agent': DESKTOP_UA, 'Accept-Language': 'en-US,en;q=0.9' },
    cache: 'no-store',
  });
  const html = await watchRes.text();

  const apiKeyMatch = html.match(/"INNERTUBE_API_KEY":"([^"]+)"/);

  // 2. Primary: Innertube ANDROID client (far more reliable on Vercel datacenter IPs).
  if (apiKeyMatch?.[1]) {
    try {
      const playerRes = await fetch(
        `https://www.youtube.com/youtubei/v1/player?key=${apiKeyMatch[1]}`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'com.google.android.youtube/20.10.38 (Linux; U; Android 14)',
          },
          body: JSON.stringify({
            context: {
              client: {
                clientName: 'ANDROID',
                clientVersion: '20.10.38',
                androidSdkVersion: 34,
                hl: 'en',
                gl: 'US',
              },
            },
            videoId,
          }),
          cache: 'no-store',
        }
      );
      if (playerRes.ok) {
        const playerJson = await playerRes.json();
        const tracks = playerJson?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
        if (Array.isArray(tracks) && tracks.length > 0) {
          return tracks;
        }
      }
    } catch {
      // Fall through to inline watch HTML extraction.
    }
  }

  // 3. Fallback: extract captionTracks directly from ytInitialPlayerResponse in watch HTML.
  const marker = '"captionTracks":';
  const startIdx = html.indexOf(marker);
  if (startIdx !== -1) {
    const arrayStart = html.indexOf('[', startIdx);
    if (arrayStart !== -1) {
      let depth = 0;
      let endIdx = -1;
      for (let i = arrayStart; i < html.length; i++) {
        if (html[i] === '[') depth++;
        else if (html[i] === ']') {
          depth--;
          if (depth === 0) {
            endIdx = i + 1;
            break;
          }
        }
      }
      if (endIdx !== -1) {
        try {
          const parsed = JSON.parse(html.slice(arrayStart, endIdx));
          if (Array.isArray(parsed)) return parsed;
        } catch {
          // Ignore malformed slice.
        }
      }
    }
  }

  return [];
}

function pickEnglishTrack(tracks: CaptionTrack[]): { track: CaptionTrack; trackType: 'manual' | 'auto' } | null {
  const isEn = (t: CaptionTrack) =>
    typeof t.languageCode === 'string' &&
    (t.languageCode.toLowerCase() === 'en' || t.languageCode.toLowerCase().startsWith('en-'));

  const englishTracks = tracks.filter(isEn);
  if (englishTracks.length === 0) return null;

  const manualExact = englishTracks.find((t) => t.kind !== 'asr' && t.languageCode.toLowerCase() === 'en');
  if (manualExact) return { track: manualExact, trackType: 'manual' };

  const manualAny = englishTracks.find((t) => t.kind !== 'asr');
  if (manualAny) return { track: manualAny, trackType: 'manual' };

  const autoExact = englishTracks.find((t) => t.languageCode.toLowerCase() === 'en');
  return { track: autoExact ?? englishTracks[0], trackType: 'auto' };
}

function parseXmlCaptions(xml: string): RawCaptionSegment[] {
  const segments: RawCaptionSegment[] = [];
  // Handles both <text start="1.2" dur="3.4">...</text> and srv3 <p t="1200" d="3400">...</p>
  const textTagRe = /<text\s+[^>]*start="([^"]+)"[^>]*dur="([^"]+)"[^>]*>([\s\S]*?)<\/text>/g;
  let match: RegExpExecArray | null;
  while ((match = textTagRe.exec(xml)) !== null) {
    const startSec = parseFloat(match[1]);
    const durSec = parseFloat(match[2]);
    const body = match[3].replace(/<[^>]+>/g, ' ').trim();
    if (!Number.isNaN(startSec) && body) {
      segments.push({ startSec, endSec: startSec + (Number.isNaN(durSec) ? 2 : durSec), text: body });
    }
  }
  if (segments.length > 0) return segments;

  const pTagRe = /<p\s+[^>]*t="(\d+)"[^>]*d="(\d+)"[^>]*>([\s\S]*?)<\/p>/g;
  while ((match = pTagRe.exec(xml)) !== null) {
    const startSec = Number(match[1]) / 1000;
    const durSec = Number(match[2]) / 1000;
    const body = match[3].replace(/<[^>]+>/g, ' ').trim();
    if (body) {
      segments.push({ startSec, endSec: startSec + durSec, text: body });
    }
  }
  return segments;
}

async function fetchCaptionSegments(baseUrl: string): Promise<RawCaptionSegment[]> {
  let jsonUrl = baseUrl;
  if (jsonUrl.includes('fmt=')) {
    jsonUrl = jsonUrl.replace(/fmt=[^&]+/, 'fmt=json3');
  } else {
    jsonUrl += (jsonUrl.includes('?') ? '&' : '?') + 'fmt=json3';
  }

  const res = await fetch(jsonUrl, {
    headers: { 'User-Agent': DESKTOP_UA },
    cache: 'no-store',
  });
  const body = await res.text();
  if (!body.trim()) return [];

  if (body.trim().startsWith('{')) {
    try {
      const json = JSON.parse(body);
      const events = Array.isArray(json?.events) ? json.events : [];
      const segments: RawCaptionSegment[] = [];
      for (const ev of events) {
        if (!Array.isArray(ev.segs) || ev.segs.length === 0) continue;
        const text = ev.segs
          .map((s: { utf8?: string }) => s.utf8 || '')
          .join('')
          .replace(/\n/g, ' ')
          .trim();
        if (!text) continue;
        const startSec = (Number(ev.tStartMs) || 0) / 1000;
        const durSec = (Number(ev.dDurationMs) || 2000) / 1000;
        segments.push({ startSec, endSec: startSec + durSec, text });
      }
      return segments;
    } catch {
      // Fall through to XML parsing.
    }
  }

  return parseXmlCaptions(body);
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => null);
    const url = typeof body?.url === 'string' ? body.url : '';
    const videoId = extractYouTubeId(url);

    if (!videoId) {
      return NextResponse.json(
        { error: 'Link YouTube không hợp lệ. Hãy dán link dạng youtube.com/watch?v=... hoặc youtu.be/...' },
        { status: 400 }
      );
    }

    const [meta, tracks] = await Promise.all([
      fetchOEmbed(videoId),
      fetchCaptionTracksViaInnertube(videoId),
    ]);

    const picked = pickEnglishTrack(tracks);
    if (!picked) {
      return NextResponse.json(
        {
          code: 'NO_ENGLISH_CAPTIONS',
          error: 'Video này không có phụ đề tiếng Anh (hoặc YouTube đang tắt phụ đề). Bạn có thể dán file .SRT/.VTT để học ngay.',
          videoId,
          ...meta,
        },
        { status: 422 }
      );
    }

    const rawSegments = await fetchCaptionSegments(picked.track.baseUrl);
    const sentences = mergeCaptionSegments(rawSegments);

    if (sentences.length === 0) {
      return NextResponse.json(
        {
          code: 'NO_ENGLISH_CAPTIONS',
          error: 'Không trích xuất được nội dung phụ đề tiếng Anh từ video này. Bạn có thể dán .SRT/.VTT thủ công.',
          videoId,
          ...meta,
        },
        { status: 422 }
      );
    }

    return NextResponse.json({
      videoId,
      title: meta.title,
      author: meta.author,
      thumbnailUrl: meta.thumbnailUrl,
      trackType: picked.trackType,
      sentences,
    });
  } catch (err) {
    return NextResponse.json(
      {
        error:
          err instanceof Error
            ? `Không thể đọc video YouTube: ${err.message}`
            : 'Không thể kết nối tới YouTube lúc này.',
      },
      { status: 500 }
    );
  }
}
