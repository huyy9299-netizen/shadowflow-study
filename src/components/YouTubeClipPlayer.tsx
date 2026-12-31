'use client';

import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';

export interface YouTubePlayerHandle {
  playSegment: (startSec: number, endSec: number) => void;
  pause: () => void;
  togglePlay: () => void;
  setPlaybackRate: (rate: number) => void;
}

interface YouTubeClipPlayerProps {
  videoId: string;
  startSec: number;
  endSec: number;
  playbackRate: number;
  loop: boolean;
  onPlayingChange?: (isPlaying: boolean) => void;
  onSegmentEnd?: () => void;
}

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead?: boolean) => void;
  getCurrentTime: () => number;
  getPlayerState: () => number;
  setPlaybackRate: (rate: number) => void;
  destroy: () => void;
}

declare global {
  interface Window {
    YT?: {
      Player: new (
        el: HTMLElement | string,
        opts: {
          videoId: string;
          playerVars?: Record<string, string | number>;
          events?: {
            onReady?: () => void;
            onStateChange?: (e: { data: number }) => void;
          };
        }
      ) => YTPlayerInstance;
      PlayerState?: {
        PLAYING: number;
        PAUSED: number;
        ENDED: number;
      };
    };
    onYouTubeIframeAPIReady?: () => void;
  }
}

let ytApiPromise: Promise<void> | null = null;

function loadYouTubeApi(): Promise<void> {
  if (typeof window === 'undefined') return Promise.resolve();
  if (window.YT?.Player) return Promise.resolve();
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<void>((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve();
    };
    if (!document.querySelector('script[src="https://www.youtube.com/iframe_api"]')) {
      const script = document.createElement('script');
      script.src = 'https://www.youtube.com/iframe_api';
      script.async = true;
      document.head.appendChild(script);
    }
  });
  return ytApiPromise;
}

export const YouTubeClipPlayer = forwardRef<YouTubePlayerHandle, YouTubeClipPlayerProps>(
  function YouTubeClipPlayer(
    { videoId, startSec, endSec, playbackRate, loop, onPlayingChange, onSegmentEnd },
    ref
  ) {
    const containerRef = useRef<HTMLDivElement | null>(null);
    const playerRef = useRef<YTPlayerInstance | null>(null);
    const [ready, setReady] = useState(false);

    const boundsRef = useRef({ startSec, endSec, loop, playbackRate });
    boundsRef.current = { startSec, endSec, loop, playbackRate };

    const callbacksRef = useRef({ onPlayingChange, onSegmentEnd });
    callbacksRef.current = { onPlayingChange, onSegmentEnd };

    const isPlayingRef = useRef(false);

    useImperativeHandle(ref, () => ({
      playSegment(start: number, end: number) {
        boundsRef.current.startSec = start;
        boundsRef.current.endSec = end;
        const p = playerRef.current;
        if (!p) return;
        p.setPlaybackRate(boundsRef.current.playbackRate);
        p.seekTo(start, true);
        p.playVideo();
      },
      pause() {
        playerRef.current?.pauseVideo();
      },
      togglePlay() {
        const p = playerRef.current;
        if (!p) return;
        if (isPlayingRef.current) {
          p.pauseVideo();
        } else {
          const cur = p.getCurrentTime?.() ?? 0;
          if (cur < boundsRef.current.startSec - 0.3 || cur >= boundsRef.current.endSec - 0.08) {
            p.seekTo(boundsRef.current.startSec, true);
          }
          p.setPlaybackRate(boundsRef.current.playbackRate);
          p.playVideo();
        }
      },
      setPlaybackRate(rate: number) {
        boundsRef.current.playbackRate = rate;
        playerRef.current?.setPlaybackRate(rate);
      },
    }));

    useEffect(() => {
      let cancelled = false;
      setReady(false);

      loadYouTubeApi().then(() => {
        if (cancelled || !containerRef.current || !window.YT?.Player) return;
        containerRef.current.innerHTML = '';
        const mountEl = document.createElement('div');
        mountEl.className = 'h-full w-full';
        containerRef.current.appendChild(mountEl);

        playerRef.current = new window.YT.Player(mountEl, {
          videoId,
          playerVars: {
            rel: 0,
            modestbranding: 1,
            playsinline: 1,
            cc_load_policy: 0,
            iv_load_policy: 3,
          },
          events: {
            onReady: () => {
              if (cancelled) return;
              setReady(true);
              playerRef.current?.setPlaybackRate(boundsRef.current.playbackRate);
            },
            onStateChange: (ev) => {
              const playing = ev.data === 1;
              isPlayingRef.current = playing;
              callbacksRef.current.onPlayingChange?.(playing);
            },
          },
        });
      });

      return () => {
        cancelled = true;
        isPlayingRef.current = false;
        playerRef.current?.destroy();
        playerRef.current = null;
      };
    }, [videoId]);

    // Keep playback rate synced when user changes speed.
    useEffect(() => {
      if (ready && playerRef.current) {
        playerRef.current.setPlaybackRate(playbackRate);
      }
    }, [playbackRate, ready]);

    // Poll currentTime tightly while playing to auto-pause or loop exactly at sentence end.
    useEffect(() => {
      if (!ready) return;
      const timer = window.setInterval(() => {
        const p = playerRef.current;
        if (!p || !isPlayingRef.current) return;
        const cur = p.getCurrentTime?.() ?? 0;
        if (cur >= boundsRef.current.endSec) {
          if (boundsRef.current.loop) {
            p.seekTo(boundsRef.current.startSec, true);
            p.playVideo();
          } else {
            p.pauseVideo();
            callbacksRef.current.onSegmentEnd?.();
          }
        }
      }, 65);
      return () => window.clearInterval(timer);
    }, [ready]);

    return (
      <div className="relative aspect-video w-full overflow-hidden rounded-2xl border border-slate-900/10 bg-black shadow-lg shadow-black/25 dark:border-white/10">
        <div ref={containerRef} className="h-full w-full" />
        {!ready && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/75 text-sm text-slate-300">
            Đang tải trình phát YouTube…
          </div>
        )}
      </div>
    );
  }
);
