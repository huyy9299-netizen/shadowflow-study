'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  Gauge,
  Headphones,
  Mic,
  Moon,
  Pause,
  Play,
  Repeat,
  RotateCcw,
  Square,
  Sun,
  Volume2,
} from 'lucide-react';
import {
  GlassButton,
  GlassButtonGroup,
  GlassButtonGroupItem,
  GlassButtonGroupSeparator,
  GlassTabs,
} from '@/components/liquid-glass';
import { toast } from '@/components/liquid-glass/glass-toast';
import { useTheme } from '@/components/AppProviders';
import { YouTubeClipPlayer, type YouTubePlayerHandle } from '@/components/YouTubeClipPlayer';
import { TranscriptRail } from '@/components/TranscriptRail';
import { compareShadowing, type ShadowingScore } from '@/lib/scoring';
import { formatTime } from '@/lib/transcript';
import type { VideoSessionRecord } from '@/lib/storage';
import {
  getTinyAsrClient,
  type AsrProgress,
  type AsrTranscriptSnapshot,
} from '@/lib/tinyasr';

type LearningStep = 'listen' | 'shadow' | 'check';

const SPEEDS = [0.75, 0.85, 1] as const;

interface ShadowingStudioProps {
  session: VideoSessionRecord;
  onUpdateSession: (next: VideoSessionRecord) => void;
  onExit: () => void;
}

export function ShadowingStudio({
  session,
  onUpdateSession,
  onExit,
}: ShadowingStudioProps) {
  const { theme, toggleTheme } = useTheme();
  const playerRef = useRef<YouTubePlayerHandle | null>(null);
  const asr = useMemo(() => getTinyAsrClient(), []);

  const [step, setStep] = useState<LearningStep>('listen');
  const [currentIndex, setCurrentIndex] = useState(() =>
    Math.min(Math.max(0, session.currentIndex), Math.max(0, session.sentences.length - 1))
  );
  const [isPlaying, setIsPlaying] = useState(false);
  const [loop, setLoop] = useState(false);
  const [speedIdx, setSpeedIdx] = useState(2); // 1x default
  const [blindMode, setBlindMode] = useState(false);
  const [peeking, setPeeking] = useState(false);

  // TinyASR real-time state
  const [asrProgress, setAsrProgress] = useState<AsrProgress>(() => ({
    phase: asr.isReady() ? 'ready' : 'idle',
    loadedBytes: 0,
    totalBytes: 35_337_796,
    percent: asr.isReady() ? 100 : 0,
    cached: asr.isReady(),
  }));
  const [isRecording, setIsRecording] = useState(false);
  const [micLevel, setMicLevel] = useState(0);
  const [liveTranscript, setLiveTranscript] = useState<AsrTranscriptSnapshot | null>(null);
  const [lastAudioUrl, setLastAudioUrl] = useState<string | null>(null);
  const [lastScore, setLastScore] = useState<ShadowingScore | null>(null);
  const [lastSpokenText, setLastSpokenText] = useState<string>('');

  const sentence = session.sentences[currentIndex];
  const playbackRate = SPEEDS[speedIdx];
  const savedSentenceResult = sentence ? session.results[sentence.id] : undefined;

  // Compute real overall stats (only shown when > 0 sentences actually scored)
  const scoredEntries = useMemo(() => Object.values(session.results), [session.results]);
  const averageScore = useMemo(() => {
    if (scoredEntries.length === 0) return null;
    return Math.round(
      scoredEntries.reduce((sum, item) => sum + item.score, 0) / scoredEntries.length
    );
  }, [scoredEntries]);

  // Revoke previous WAV object URL when replaced or unmounted.
  useEffect(() => {
    return () => {
      if (lastAudioUrl) URL.revokeObjectURL(lastAudioUrl);
    };
  }, [lastAudioUrl]);

  // Sync saved result into Check view when switching to a sentence that already has real history.
  const selectSentence = useCallback(
    (nextIndex: number, autoPlay = true) => {
      if (nextIndex < 0 || nextIndex >= session.sentences.length) return;
      if (asr.isRecording()) {
        asr.stopRecording().catch(() => {});
        setIsRecording(false);
      }

      setCurrentIndex(nextIndex);
      setStep('listen');
      setLiveTranscript(null);
      setPeeking(false);
      setLastAudioUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });

      const target = session.sentences[nextIndex];
      const existing = session.results[target.id];
      if (existing) {
        setLastSpokenText(existing.spokenText);
        setLastScore(compareShadowing(target.text, existing.spokenText));
      } else {
        setLastSpokenText('');
        setLastScore(null);
      }

      onUpdateSession({ ...session, currentIndex: nextIndex });

      if (autoPlay && target) {
        playerRef.current?.playSegment(target.startSec, target.endSec);
      }
    },
    [asr, onUpdateSession, session]
  );

  // Warm up TinyASR when entering Step 2 so pressing Record feels instantaneous.
  const ensureAsrLoaded = useCallback(async (): Promise<boolean> => {
    if (asr.isReady()) return true;
    try {
      await asr.ensureReady((progress) => setAsrProgress(progress));
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Không thể khởi tạo TinyASR';
      toast('Lỗi tải TinyASR', { description: msg });
      return false;
    }
  }, [asr]);

  useEffect(() => {
    if (step === 'shadow' && !asr.isReady() && asrProgress.phase === 'idle') {
      ensureAsrLoaded();
    }
  }, [asr, asrProgress.phase, ensureAsrLoaded, step]);

  const replayCurrent = useCallback(() => {
    if (!sentence) return;
    playerRef.current?.playSegment(sentence.startSec, sentence.endSec);
  }, [sentence]);

  const handleStartRecording = useCallback(async () => {
    if (!sentence || isRecording) return;
    playerRef.current?.pause();
    setStep('shadow');
    setLiveTranscript(null);

    const ok = await ensureAsrLoaded();
    if (!ok) return;

    try {
      await asr.startRecording({
        onTranscript: (snap) => setLiveTranscript(snap),
        onLevel: (lvl) => setMicLevel(lvl),
        onError: (msg) => toast('Lỗi micro / TinyASR', { description: msg }),
      });
      setIsRecording(true);
    } catch (err) {
      const msg =
        err instanceof Error
          ? err.message
          : 'Trình duyệt chưa cấp quyền micro. Hãy cho phép micro rồi thử lại.';
      toast('Không mở được micro', { description: msg });
    }
  }, [asr, ensureAsrLoaded, isRecording, sentence]);

  const handleStopRecording = useCallback(async () => {
    if (!sentence || !isRecording) return;
    setIsRecording(false);
    const result = await asr.stopRecording();

    setLastAudioUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return result.audioUrl;
    });

    const spoken = result.finalText.trim();
    setLastSpokenText(spoken);

    if (!spoken) {
      toast('Chưa nghe rõ giọng nói', {
        description: 'Hãy kiểm tra micro và nói to, rõ hơn một chút rồi thử lại.',
      });
      return;
    }

    const computed = compareShadowing(sentence.text, spoken);
    setLastScore(computed);
    setStep('check');

    const updatedResults = {
      ...session.results,
      [sentence.id]: {
        score: computed.score,
        spokenText: spoken,
        updatedAt: Date.now(),
      },
    };
    onUpdateSession({
      ...session,
      currentIndex,
      results: updatedResults,
    });
  }, [asr, currentIndex, isRecording, onUpdateSession, sentence, session]);

  const toggleRecording = useCallback(() => {
    if (isRecording) {
      handleStopRecording();
    } else {
      handleStartRecording();
    }
  }, [handleStartRecording, handleStopRecording, isRecording]);

  // Keyboard shortcuts (zero animation, instant response per Emil Design Eng)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || e.metaKey || e.ctrlKey || e.altKey) return;

      if (e.code === 'Space') {
        e.preventDefault();
        playerRef.current?.togglePlay();
      } else if (e.key === 'a' || e.key === 'A') {
        e.preventDefault();
        replayCurrent();
      } else if (e.key === 'r' || e.key === 'R') {
        e.preventDefault();
        toggleRecording();
      } else if (e.key === 'l' || e.key === 'L') {
        e.preventDefault();
        setLoop((prev) => !prev);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        if (currentIndex > 0) selectSentence(currentIndex - 1);
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        if (currentIndex < session.sentences.length - 1) selectSentence(currentIndex + 1);
      } else if (e.key === '1') {
        setStep('listen');
      } else if (e.key === '2') {
        setStep('shadow');
      } else if (e.key === '3') {
        setStep('check');
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [currentIndex, replayCurrent, selectSentence, session.sentences.length, toggleRecording]);

  // Effective Check score (either just recorded or previously saved real score for this sentence)
  const activeScore = useMemo(() => {
    if (lastScore) return lastScore;
    if (savedSentenceResult && sentence) {
      return compareShadowing(sentence.text, savedSentenceResult.spokenText);
    }
    return null;
  }, [lastScore, savedSentenceResult, sentence]);

  const effectiveSpokenText = lastSpokenText || savedSentenceResult?.spokenText || '';

  const stepGuide =
    step === 'listen'
      ? 'Bước 1 · Nghe câu mẫu cho quen nhịp, sau đó chuyển sang Bước 2 để nhại lại.'
      : step === 'shadow'
        ? isRecording
          ? 'Đang thu âm & nhận diện trực tiếp bằng TinyASR — nói xong bấm Dừng & Chấm (R).'
          : 'Bước 2 · Bấm Bắt đầu nói (phím R) và nhại lại đúng câu tiếng Anh bên dưới.'
        : activeScore
          ? 'Bước 3 · Xem các từ cần sửa, nghe lại giọng mình rồi nhại lại hoặc sang câu kế.'
          : 'Chưa có lượt nhại nào cho câu này — chuyển sang Bước 2 để nói thử.';

  const asrStatusLabel =
    asrProgress.phase === 'ready'
      ? 'TinyASR sẵn sàng'
      : asrProgress.phase === 'downloading'
        ? `Đang tải TinyASR ${asrProgress.percent}%`
        : asrProgress.phase === 'initializing'
          ? 'Đang nạp WASM…'
          : asrProgress.phase === 'error'
            ? 'Lỗi TinyASR'
            : 'TinyASR (EN)';

  const asrDotClass =
    asrProgress.phase === 'ready'
      ? 'bg-emerald-400'
      : asrProgress.phase === 'downloading' || asrProgress.phase === 'initializing'
        ? 'bg-sky-400 sf-rec-dot'
        : asrProgress.phase === 'error'
          ? 'bg-rose-400'
          : 'bg-slate-400';

  if (!sentence) return null;

  const isTextHidden = blindMode && !peeking && step !== 'check';

  return (
    <div className="mx-auto grid min-h-dvh w-full max-w-[1440px] grid-rows-[auto_minmax(0,1fr)] lg:h-dvh">
      {/* Top Bar: consistent 40px md Liquid Glass row */}
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-900/10 px-4 py-3 dark:border-white/10">
        {/* Left: Back + Real Video Title */}
        <div className="flex min-w-0 items-center gap-3">
          <GlassButton
            size="md"
            className="w-10 shrink-0 !px-0"
            aria-label="Quay lại chọn video YouTube khác"
            onClick={() => {
              if (asr.isRecording()) asr.stopRecording().catch(() => {});
              onExit();
            }}
            icon={<ArrowLeft aria-hidden="true" />}
          />
          <div className="min-w-0">
            <h1
              title={session.title}
              className="max-w-[200px] truncate text-sm font-semibold text-slate-950 sm:max-w-[280px] dark:text-white"
            >
              {session.title}
            </h1>
            <p className="truncate text-xs text-slate-500 dark:text-slate-400">
              {session.author}
            </p>
          </div>
        </div>

        {/* Center: Unmistakable 3-Step Order Switcher */}
        <div className="order-3 flex w-full justify-center lg:order-2 lg:w-auto">
          <GlassTabs<LearningStep>
            aria-label="Thứ tự 3 bước học shadowing"
            size="md"
            value={step}
            onValueChange={(next) => {
              if (isRecording && next !== 'shadow') {
                handleStopRecording();
                return;
              }
              setStep(next);
            }}
            options={[
              {
                value: 'listen',
                label: '1 · Nghe',
                icon: <Headphones aria-hidden="true" />,
              },
              {
                value: 'shadow',
                label: '2 · Nhại',
                icon: <Mic aria-hidden="true" />,
              },
              {
                value: 'check',
                label: '3 · Kết quả',
                icon: <CheckCircle2 aria-hidden="true" />,
              },
            ]}
          />
        </div>

        {/* Right: Real progress + TinyASR status + Theme toggle */}
        <div className="order-2 flex items-center gap-2 lg:order-3">
          <div className="hidden items-center gap-2 rounded-full border border-slate-900/10 bg-slate-900/5 px-3 py-1.5 text-xs text-slate-700 sm:flex dark:border-white/10 dark:bg-white/6 dark:text-slate-200">
            <span className={`size-2 rounded-full ${asrDotClass}`} aria-hidden="true" />
            <span className="font-mono-tabular">{asrStatusLabel}</span>
          </div>

          <div className="font-mono-tabular flex items-center gap-2 rounded-full border border-slate-900/10 bg-slate-900/5 px-3 py-1.5 text-xs font-medium text-slate-800 dark:border-white/10 dark:bg-white/6 dark:text-slate-100">
            <span>
              Câu {currentIndex + 1}/{session.sentences.length}
            </span>
            {averageScore !== null && (
              <>
                <span className="opacity-35" aria-hidden="true">
                  ·
                </span>
                <span className="text-emerald-600 dark:text-emerald-300">TB {averageScore}%</span>
              </>
            )}
          </div>

          <GlassButton
            size="md"
            className="w-10 shrink-0 !px-0"
            aria-label={theme === 'dark' ? 'Chuyển sang giao diện sáng' : 'Chuyển sang giao diện tối'}
            onClick={toggleTheme}
            icon={theme === 'dark' ? <Sun aria-hidden="true" /> : <Moon aria-hidden="true" />}
          />
        </div>
      </header>

      {/* Main 2-Column Workspace */}
      <main className="grid min-h-0 grid-cols-1 gap-4 p-4 lg:grid-cols-[minmax(0,1.38fr)_minmax(320px,0.88fr)]">
        {/* Left Column: Video + Active Sentence Stage + Liquid Glass Dock */}
        <section className="flex min-h-0 flex-col gap-3">
          <YouTubeClipPlayer
            ref={playerRef}
            videoId={session.videoId}
            startSec={sentence.startSec}
            endSec={sentence.endSec}
            playbackRate={playbackRate}
            loop={loop}
            onPlayingChange={setIsPlaying}
          />

          {/* Active Sentence Stage (plain crisp panel, high contrast >= 4.5:1) */}
          <div className="sf-panel-strong flex min-h-[210px] flex-1 flex-col justify-between gap-4 rounded-2xl p-5">
            {/* Step Instruction Banner + Timestamp */}
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-medium text-sky-700 dark:text-sky-300">{stepGuide}</span>
              <span className="font-mono-tabular shrink-0 rounded-md bg-slate-900/6 px-2 py-0.5 text-slate-600 dark:bg-white/10 dark:text-slate-300">
                {formatTime(sentence.startSec)} – {formatTime(sentence.endSec)}
              </span>
            </div>

            {/* Target Sentence or Word-by-Word Scored Output */}
            <div className="my-auto py-1">
              {step === 'check' && activeScore ? (
                <p
                  className="text-xl leading-relaxed font-medium tracking-tight sm:text-2xl"
                  aria-label="Kết quả so khớp từng từ"
                >
                  {activeScore.words.map((w, idx) => (
                    <span
                      key={`${w.display}-${idx}`}
                      title={
                        w.status === 'close' && w.spokenAs
                          ? `TinyASR nghe thành: "${w.spokenAs}"`
                          : w.status === 'missed'
                            ? 'Từ này bị thiếu hoặc phát âm chưa rõ'
                            : 'Khớp chính xác'
                      }
                      className={[
                        'mr-2 inline-block rounded px-0.5',
                        w.status === 'correct'
                          ? 'text-emerald-700 dark:text-emerald-300'
                          : w.status === 'close'
                            ? 'text-amber-700 underline decoration-amber-400 decoration-dotted underline-offset-4 dark:text-amber-300'
                            : 'text-rose-700 line-through decoration-rose-400/75 dark:text-rose-300',
                      ].join(' ')}
                    >
                      {w.display}
                    </span>
                  ))}
                </p>
              ) : (
                <div className="flex flex-col gap-2">
                  <p
                    className={[
                      'text-xl leading-relaxed font-medium tracking-tight text-slate-950 transition-[filter] duration-200 sm:text-2xl dark:text-white',
                      isTextHidden ? 'select-none blur-md' : '',
                    ].join(' ')}
                  >
                    {sentence.text}
                  </p>
                  {blindMode && step !== 'check' && (
                    <div>
                      <button
                        type="button"
                        onClick={() => setPeeking((p) => !p)}
                        className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-medium text-sky-600 hover:underline dark:text-sky-300"
                      >
                        <Eye className="size-3.5" aria-hidden="true" />
                        <span>{peeking ? 'Ẩn lại câu' : 'Hé xem câu gốc'}</span>
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Dynamic Live Feedback Strip */}
            <div className="flex flex-col gap-2.5 border-t border-slate-900/8 pt-3 dark:border-white/10">
              {/* First-time TinyASR Download Progress */}
              {(asrProgress.phase === 'downloading' || asrProgress.phase === 'initializing') && (
                <div className="flex flex-col gap-1.5" role="status" aria-live="polite">
                  <div className="flex items-center justify-between text-xs text-slate-600 dark:text-slate-300">
                    <span>
                      {asrProgress.phase === 'initializing'
                        ? 'Đang khởi tạo TinyASR tiếng Anh trên trình duyệt…'
                        : 'Đang tải model TinyASR tiếng Anh lần đầu (tự lưu cache cho lần sau)…'}
                    </span>
                    <span className="font-mono-tabular">
                      {(asrProgress.loadedBytes / 1_000_000).toFixed(1)} /{' '}
                      {(asrProgress.totalBytes / 1_000_000).toFixed(1)} MB
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/10">
                    <div
                      className="h-full origin-left rounded-full bg-sky-500 transition-transform duration-150"
                      style={{ transform: `scaleX(${Math.max(0.04, asrProgress.percent / 100)})` }}
                    />
                  </div>
                </div>
              )}

              {/* Step 2 Live Recording Feedback */}
              {step === 'shadow' && (isRecording || liveTranscript?.fullText) && (
                <div className="flex flex-col gap-2">
                  <div className="flex items-center justify-between gap-3">
                    <div className="flex items-center gap-2 text-xs font-medium text-rose-600 dark:text-rose-300">
                      <span
                        className={`size-2 rounded-full bg-rose-500 ${isRecording ? 'sf-rec-dot' : ''}`}
                        aria-hidden="true"
                      />
                      <span>{isRecording ? 'TinyASR đang nghe giọng bạn' : 'Bản nhận diện vừa thu'}</span>
                    </div>
                    {isRecording && (
                      <div
                        aria-label="Mức âm lượng micro"
                        className="h-1.5 w-28 overflow-hidden rounded-full bg-slate-900/10 dark:bg-white/10"
                      >
                        <div
                          className="h-full origin-left rounded-full bg-sky-400 transition-transform duration-75"
                          style={{ transform: `scaleX(${Math.max(0.05, micLevel)})` }}
                        />
                      </div>
                    )}
                  </div>
                  <p className="min-h-[1.5rem] text-sm text-slate-700 dark:text-slate-200">
                    {liveTranscript?.committedText && (
                      <span>{liveTranscript.committedText} </span>
                    )}
                    {liveTranscript?.partialText && (
                      <span className="text-slate-400 dark:text-slate-400">
                        {liveTranscript.partialText}
                      </span>
                    )}
                    {!liveTranscript?.fullText && isRecording && (
                      <span className="text-slate-400">Hãy đọc to câu tiếng Anh ở trên…</span>
                    )}
                  </p>
                </div>
              )}

              {/* Step 3 Real Scoring Breakdown & Voice Playback */}
              {step === 'check' && activeScore && (
                <div className="flex flex-col gap-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="font-mono-tabular flex flex-wrap items-center gap-2">
                      <span
                        className={[
                          'rounded-full px-2.5 py-0.5 text-sm font-semibold',
                          activeScore.score >= 80
                            ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
                            : activeScore.score >= 55
                              ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                              : 'bg-rose-500/15 text-rose-700 dark:text-rose-300',
                        ].join(' ')}
                      >
                        {activeScore.score}%
                      </span>
                      <span className="text-emerald-700 dark:text-emerald-300">
                        {activeScore.correctCount} đúng
                      </span>
                      {activeScore.closeCount > 0 && (
                        <span className="text-amber-700 dark:text-amber-300">
                          {activeScore.closeCount} gần đúng
                        </span>
                      )}
                      {activeScore.missedCount > 0 && (
                        <span className="text-rose-700 dark:text-rose-300">
                          {activeScore.missedCount} thiếu
                        </span>
                      )}
                    </div>

                    {effectiveSpokenText && (
                      <span className="max-w-full truncate text-slate-500 dark:text-slate-400">
                        Bạn đã nói: &ldquo;{effectiveSpokenText}&rdquo;
                      </span>
                    )}
                  </div>

                  {lastAudioUrl && (
                    <div className="flex items-center gap-2.5 rounded-xl bg-slate-900/5 px-3 py-1.5 dark:bg-white/6">
                      <Volume2 className="size-4 shrink-0 text-sky-500 dark:text-sky-300" aria-hidden="true" />
                      <span className="shrink-0 text-xs font-medium text-slate-600 dark:text-slate-300">
                        Giọng của bạn
                      </span>
                      <audio
                        controls
                        src={lastAudioUrl}
                        className="h-8 w-full max-w-xs accent-sky-500"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Floating Liquid Glass Control Dock (40px md height discipline, gap-2) */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <GlassButtonGroup size="md" tempo="quick" aria-label="Điều khiển phát câu">
              <GlassButtonGroupItem
                aria-label="Câu trước"
                disabled={currentIndex === 0}
                onClick={() => selectSentence(currentIndex - 1)}
              >
                <ChevronLeft aria-hidden="true" />
              </GlassButtonGroupItem>

              <GlassButtonGroupItem aria-label="Nghe lại câu này" onClick={replayCurrent}>
                <RotateCcw aria-hidden="true" />
              </GlassButtonGroupItem>

              <GlassButtonGroupItem
                aria-label={isPlaying ? 'Tạm dừng' : 'Phát câu hiện tại'}
                onClick={() => playerRef.current?.togglePlay()}
              >
                {isPlaying ? <Pause aria-hidden="true" /> : <Play aria-hidden="true" />}
              </GlassButtonGroupItem>

              <GlassButtonGroupItem
                aria-label={loop ? 'Tắt lặp câu' : 'Bật lặp câu'}
                aria-pressed={loop}
                className={loop ? 'text-sky-500 dark:text-sky-300' : ''}
                onClick={() => setLoop((l) => !l)}
              >
                <Repeat aria-hidden="true" />
              </GlassButtonGroupItem>

              <GlassButtonGroupSeparator />

              <GlassButtonGroupItem
                aria-label={`Tốc độ phát hiện tại ${playbackRate}x, bấm để đổi`}
                onClick={() => setSpeedIdx((i) => (i + 1) % SPEEDS.length)}
              >
                <Gauge className="mr-1" aria-hidden="true" />
                <span className="font-mono-tabular text-xs">{playbackRate}×</span>
              </GlassButtonGroupItem>

              <GlassButtonGroupSeparator />

              <GlassButtonGroupItem
                aria-label="Câu tiếp theo"
                disabled={currentIndex >= session.sentences.length - 1}
                onClick={() => selectSentence(currentIndex + 1)}
              >
                <ChevronRight aria-hidden="true" />
              </GlassButtonGroupItem>
            </GlassButtonGroup>

            {/* Primary Contextual Action for the Current Step */}
            <div className="flex items-center gap-2">
              {step === 'listen' && (
                <GlassButton
                  size="md"
                  material="tinted"
                  className="bg-sky-500 text-white"
                  icon={<Mic aria-hidden="true" />}
                  onClick={() => {
                    playerRef.current?.pause();
                    setStep('shadow');
                  }}
                >
                  Sang Bước 2 · Nhại
                </GlassButton>
              )}

              {step === 'shadow' && (
                <GlassButton
                  size="md"
                  material="tinted"
                  className={isRecording ? 'bg-rose-500 text-white' : 'bg-sky-500 text-white'}
                  icon={isRecording ? <Square aria-hidden="true" /> : <Mic aria-hidden="true" />}
                  disabled={asrProgress.phase === 'downloading' || asrProgress.phase === 'initializing'}
                  onClick={toggleRecording}
                >
                  {isRecording ? 'Dừng & Chấm' : 'Bắt đầu nói'}
                </GlassButton>
              )}

              {step === 'check' && (
                <>
                  <GlassButton
                    size="md"
                    icon={<Mic aria-hidden="true" />}
                    onClick={handleStartRecording}
                  >
                    Nhại lại
                  </GlassButton>
                  {currentIndex < session.sentences.length - 1 && (
                    <GlassButton
                      size="md"
                      material="tinted"
                      className="bg-emerald-600 text-white"
                      icon={<ArrowRight aria-hidden="true" />}
                      iconPosition="end"
                      onClick={() => selectSentence(currentIndex + 1)}
                    >
                      Câu tiếp theo
                    </GlassButton>
                  )}
                </>
              )}
            </div>
          </div>

          <p className="hidden text-[11px] text-slate-500 sm:block dark:text-slate-400">
            Phím tắt: <kbd className="font-mono-tabular">Space</kbd> Phát/Dừng ·{' '}
            <kbd className="font-mono-tabular">A</kbd> Nghe lại ·{' '}
            <kbd className="font-mono-tabular">R</kbd> Nói/Dừng ·{' '}
            <kbd className="font-mono-tabular">L</kbd> Lặp câu ·{' '}
            <kbd className="font-mono-tabular">←/→</kbd> Đổi câu
          </p>
        </section>

        {/* Right Column: Real Sentence Timeline */}
        <TranscriptRail
          sentences={session.sentences}
          currentIndex={currentIndex}
          results={session.results}
          blindMode={blindMode}
          onToggleBlindMode={() => setBlindMode((b) => !b)}
          onSelectSentence={(idx) => selectSentence(idx)}
        />
      </main>
    </div>
  );
}
