import type { ShadowSentence } from '@/lib/transcript';

export interface SentenceResultRecord {
  score: number;
  spokenText: string;
  updatedAt: number;
}

export interface VideoSessionRecord {
  videoId: string;
  title: string;
  author: string;
  thumbnailUrl: string;
  trackType: 'manual' | 'auto' | 'custom';
  sentences: ShadowSentence[];
  currentIndex: number;
  results: Record<number, SentenceResultRecord>;
  lastStudiedAt: number;
}

const STORAGE_KEY = 'shadowflow.sessions.v1';
const THEME_KEY = 'shadowflow.theme.v1';
const MAX_STORED_VIDEOS = 12;

export function loadSessions(): VideoSessionRecord[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter((item): item is VideoSessionRecord => Boolean(item?.videoId && Array.isArray(item?.sentences)))
      .sort((a, b) => b.lastStudiedAt - a.lastStudiedAt);
  } catch {
    return [];
  }
}

export function saveSession(record: VideoSessionRecord): VideoSessionRecord[] {
  if (typeof window === 'undefined') return [];
  const existing = loadSessions().filter((s) => s.videoId !== record.videoId);
  const next = [{ ...record, lastStudiedAt: Date.now() }, ...existing].slice(0, MAX_STORED_VIDEOS);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage quota issues.
  }
  return next;
}

export function removeSession(videoId: string): VideoSessionRecord[] {
  if (typeof window === 'undefined') return [];
  const next = loadSessions().filter((s) => s.videoId !== videoId);
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(next));
  } catch {
    // Ignore storage errors.
  }
  return next;
}

export function loadThemePreference(): 'dark' | 'light' {
  if (typeof window === 'undefined') return 'dark';
  try {
    const val = window.localStorage.getItem(THEME_KEY);
    return val === 'light' ? 'light' : 'dark';
  } catch {
    return 'dark';
  }
}

export function saveThemePreference(theme: 'dark' | 'light') {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(THEME_KEY, theme);
  } catch {
    // Ignore storage errors.
  }
}
