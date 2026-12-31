export interface RawCaptionSegment {
  startSec: number;
  endSec: number;
  text: string;
}

export interface ShadowSentence {
  id: number;
  startSec: number;
  endSec: number;
  text: string;
}

const YOUTUBE_ID_RE = /^[a-zA-Z0-9_-]{11}$/;

/** Extract an 11-char YouTube video ID from any standard YouTube URL or raw ID. */
export function extractYouTubeId(input: string): string | null {
  const trimmed = input.trim();
  if (!trimmed) return null;
  if (YOUTUBE_ID_RE.test(trimmed)) return trimmed;

  try {
    const withProtocol = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
    const url = new URL(withProtocol);
    const host = url.hostname.replace(/^www\./i, '').toLowerCase();

    if (host === 'youtu.be') {
      const id = url.pathname.split('/').filter(Boolean)[0];
      return id && YOUTUBE_ID_RE.test(id) ? id : null;
    }

    if (host.endsWith('youtube.com') || host === 'youtube-nocookie.com') {
      const vParam = url.searchParams.get('v');
      if (vParam && YOUTUBE_ID_RE.test(vParam)) return vParam;

      const parts = url.pathname.split('/').filter(Boolean);
      if (
        parts.length >= 2 &&
        ['embed', 'shorts', 'live', 'v'].includes(parts[0]) &&
        YOUTUBE_ID_RE.test(parts[1])
      ) {
        return parts[1];
      }
    }
  } catch {
    return null;
  }

  return null;
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCharCode(parseInt(hex, 16)))
    .replace(/&#(\d+);/g, (_, dec) => String.fromCharCode(parseInt(dec, 10)));
}

/** Remove non-speech YouTube caption annotations like [Music], (Applause), ♪. */
export function cleanCaptionText(raw: string): string {
  return decodeHtmlEntities(raw)
    .replace(/\[[^\]]*\]/g, ' ')
    .replace(/\([^)]*(music|applause|laughter|cheering|sigh|inaudible)[^)]*\)/gi, ' ')
    .replace(/[♪♫]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Merge raw fragmented YouTube captions into speakable English shadowing sentences
 * (natural 6-16 word phrases, breaking on sentence punctuation or long pauses).
 */
export function mergeCaptionSegments(rawSegments: RawCaptionSegment[]): ShadowSentence[] {
  const cleaned = rawSegments
    .map((seg) => ({
      startSec: Math.max(0, Number(seg.startSec) || 0),
      endSec: Math.max(0, Number(seg.endSec) || 0),
      text: cleanCaptionText(seg.text),
    }))
    .filter((seg) => seg.text.length > 0 && seg.endSec >= seg.startSec)
    .sort((a, b) => a.startSec - b.startSec);

  if (cleaned.length === 0) return [];

  const merged: Omit<ShadowSentence, 'id'>[] = [];
  let curStart = cleaned[0].startSec;
  let curEnd = cleaned[0].endSec;
  let curWords: string[] = cleaned[0].text.split(' ');

  const flush = () => {
    const text = curWords.join(' ').replace(/\s+([.,!?;:])/g, '$1').trim();
    if (!text) return;
    merged.push({
      startSec: Number(curStart.toFixed(2)),
      endSec: Number(Math.max(curStart + 0.8, curEnd).toFixed(2)),
      text,
    });
  };

  for (let i = 1; i < cleaned.length; i++) {
    const seg = cleaned[i];
    const prevText = curWords[curWords.length - 1] || '';
    const endsSentence = /[.!?]["']?$/.test(prevText);
    const gapSec = seg.startSec - curEnd;
    const nextWords = seg.text.split(' ');
    const combinedWordCount = curWords.length + nextWords.length;
    const combinedDuration = seg.endSec - curStart;

    const shouldBreak =
      (endsSentence && curWords.length >= 4) ||
      gapSec > 0.75 ||
      combinedWordCount > 16 ||
      combinedDuration > 8.5;

    if (shouldBreak) {
      flush();
      curStart = seg.startSec;
      curEnd = seg.endSec;
      curWords = nextWords;
    } else {
      curEnd = Math.max(curEnd, seg.endSec);
      curWords.push(...nextWords);
    }
  }
  flush();

  // Add slight trailing breath room (up to +0.2s) without overlapping the next sentence.
  return merged.map((item, idx) => {
    const next = merged[idx + 1];
    const paddedEnd = next
      ? Math.min(item.endSec + 0.2, Math.max(item.endSec, next.startSec - 0.05))
      : item.endSec + 0.25;
    return {
      id: idx,
      startSec: item.startSec,
      endSec: Number(paddedEnd.toFixed(2)),
      text: item.text,
    };
  });
}

function parseTimestampToSec(ts: string): number | null {
  const cleaned = ts.trim().replace(',', '.');
  const parts = cleaned.split(':').map(Number);
  if (parts.some((n) => Number.isNaN(n))) return null;
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  return null;
}

/** Parse standard .srt or .vtt transcript text into merged ShadowSentences. */
export function parseSrtOrVtt(content: string): ShadowSentence[] {
  const blocks = content
    .replace(/\r\n/g, '\n')
    .replace(/^WEBVTT[^\n]*\n+/i, '')
    .split(/\n{2,}/);

  const raw: RawCaptionSegment[] = [];

  for (const block of blocks) {
    const lines = block
      .split('\n')
      .map((l) => l.trim())
      .filter(Boolean);
    if (lines.length === 0) continue;

    const timeIdx = lines.findIndex((l) => l.includes('-->'));
    if (timeIdx === -1) continue;

    const [startRaw, endRaw] = lines[timeIdx].split('-->');
    const startSec = parseTimestampToSec(startRaw);
    const endSec = parseTimestampToSec(endRaw.trim().split(/\s+/)[0]);
    if (startSec === null || endSec === null) continue;

    const text = lines
      .slice(timeIdx + 1)
      .join(' ')
      .replace(/<[^>]+>/g, '');
    if (text.trim()) {
      raw.push({ startSec, endSec, text });
    }
  }

  return mergeCaptionSegments(raw);
}

export function formatTime(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}
