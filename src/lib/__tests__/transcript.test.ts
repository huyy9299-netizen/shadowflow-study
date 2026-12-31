import { describe, expect, it } from 'vitest';
import {
  cleanCaptionText,
  extractYouTubeId,
  formatTime,
  mergeCaptionSegments,
  parseSrtOrVtt,
} from '@/lib/transcript';

describe('extractYouTubeId', () => {
  it('parses standard watch, short, shorts, embed, and raw IDs', () => {
    expect(extractYouTubeId('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeId('https://youtu.be/dQw4w9WgXcQ?t=42')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeId('https://www.youtube.com/shorts/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeId('https://youtube.com/embed/dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
    expect(extractYouTubeId('dQw4w9WgXcQ')).toBe('dQw4w9WgXcQ');
  });

  it('rejects invalid URLs', () => {
    expect(extractYouTubeId('')).toBeNull();
    expect(extractYouTubeId('https://example.com/video')).toBeNull();
    expect(extractYouTubeId('short')).toBeNull();
  });
});

describe('cleanCaptionText & mergeCaptionSegments', () => {
  it('strips music tags and decodes HTML entities', () => {
    expect(cleanCaptionText('[Music] It&#39;s a &quot;great&quot; day &amp; night ♪')).toBe(
      `It's a "great" day & night`
    );
  });

  it('merges short fragments into natural sentences and breaks on sentence end or long pause', () => {
    const merged = mergeCaptionSegments([
      { startSec: 0, endSec: 1.5, text: 'Hello everyone,' },
      { startSec: 1.5, endSec: 3.1, text: 'welcome back to the show.' },
      { startSec: 3.3, endSec: 4.8, text: 'Today we will talk' },
      { startSec: 4.8, endSec: 6.2, text: 'about speaking clearly.' },
      { startSec: 8.5, endSec: 10.0, text: 'Let us begin right now.' },
    ]);

    expect(merged).toHaveLength(3);
    expect(merged[0].text).toBe('Hello everyone, welcome back to the show.');
    expect(merged[1].text).toBe('Today we will talk about speaking clearly.');
    expect(merged[2].text).toBe('Let us begin right now.');
    expect(merged[0].startSec).toBe(0);
    expect(merged[0].endSec).toBeLessThanOrEqual(merged[1].startSec);
  });
});

describe('parseSrtOrVtt & formatTime', () => {
  it('parses SRT blocks into shadow sentences', () => {
    const srt = `1
00:00:01,000 --> 00:00:03,500
Good morning, everyone.

2
00:00:04,500 --> 00:00:07,000
Let's practice English together.
`;
    const sentences = parseSrtOrVtt(srt);
    expect(sentences).toHaveLength(2);
    expect(sentences[0].text).toBe('Good morning, everyone.');
    expect(sentences[1].startSec).toBe(4.5);
  });

  it('formats seconds as m:ss', () => {
    expect(formatTime(0)).toBe('0:00');
    expect(formatTime(65)).toBe('1:05');
  });
});
