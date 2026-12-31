import { describe, expect, it } from 'vitest';
import { compareShadowing } from '@/lib/scoring';

describe('compareShadowing', () => {
  it('scores 100% on exact match ignoring punctuation and case', () => {
    const res = compareShadowing('Hello, world! How are you?', 'hello world how are you');
    expect(res.score).toBe(100);
    expect(res.missedCount).toBe(0);
    expect(res.words.every((w) => w.status === 'correct')).toBe(true);
  });

  it('matches common English contractions equivalently', () => {
    const res = compareShadowing("I don't think it's too late.", 'I do not think it is too late');
    expect(res.score).toBe(100);
    expect(res.correctCount).toBe(6);
  });

  it('detects missed words and close phonetic/inflection slips', () => {
    const res = compareShadowing('Speaking clearly builds real confidence', 'Speaking clear builds confidence');
    expect(res.words[0].status).toBe('correct'); // Speaking
    expect(res.words[2].status).toBe('correct'); // builds
    expect(res.words[3].status).toBe('missed'); // real
    expect(res.words[4].status).toBe('correct'); // confidence
    expect(res.score).toBeGreaterThan(50);
    expect(res.score).toBeLessThan(90);
  });

  it('detects Levenshtein-1 close match on words >= 4 chars', () => {
    const res = compareShadowing('Practice makes progress every day', 'Practice make progress every day');
    expect(res.words[1].status).toBe('close');
    expect(res.words[1].spokenAs).toBe('make');
    expect(res.score).toBe(92);
  });

  it('returns 0% when nothing was spoken', () => {
    const res = compareShadowing('Try saying this sentence aloud.', '');
    expect(res.score).toBe(0);
    expect(res.missedCount).toBe(5);
  });
});
