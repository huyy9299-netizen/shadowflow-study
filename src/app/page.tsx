'use client';

import { useCallback, useEffect, useState } from 'react';
import { EntryView } from '@/components/EntryView';
import { ShadowingStudio } from '@/components/ShadowingStudio';
import {
  loadSessions,
  removeSession,
  saveSession,
  type VideoSessionRecord,
} from '@/lib/storage';

export default function HomePage() {
  const [sessions, setSessions] = useState<VideoSessionRecord[]>([]);
  const [activeSession, setActiveSession] = useState<VideoSessionRecord | null>(null);

  useEffect(() => {
    const stored = loadSessions();
    setSessions(stored);

    // Support bookmarking/reloading directly into a previously loaded video via ?v=<id>
    const params = new URLSearchParams(window.location.search);
    const vParam = params.get('v');
    if (vParam) {
      const matched = stored.find((s) => s.videoId === vParam);
      if (matched) setActiveSession(matched);
    }
  }, []);

  const syncUrl = (videoId: string | null) => {
    const url = new URL(window.location.href);
    if (videoId) url.searchParams.set('v', videoId);
    else url.searchParams.delete('v');
    window.history.replaceState({}, '', url.toString());
  };

  const handleStartSession = useCallback((record: VideoSessionRecord) => {
    const nextList = saveSession(record);
    setSessions(nextList);
    setActiveSession(record);
    syncUrl(record.videoId);
  }, []);

  const handleUpdateSession = useCallback((record: VideoSessionRecord) => {
    const nextList = saveSession(record);
    setSessions(nextList);
    setActiveSession(record);
  }, []);

  const handleDeleteSession = useCallback((videoId: string) => {
    const nextList = removeSession(videoId);
    setSessions(nextList);
  }, []);

  const handleExit = useCallback(() => {
    setActiveSession(null);
    syncUrl(null);
  }, []);

  if (activeSession) {
    return (
      <ShadowingStudio
        key={activeSession.videoId}
        session={activeSession}
        onUpdateSession={handleUpdateSession}
        onExit={handleExit}
      />
    );
  }

  return (
    <EntryView
      sessions={sessions}
      onStartSession={handleStartSession}
      onResumeSession={handleStartSession}
      onDeleteSession={handleDeleteSession}
    />
  );
}
