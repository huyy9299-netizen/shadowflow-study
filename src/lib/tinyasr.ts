import { encodeWav16k } from '@/lib/wav';

export interface AsrWord {
  text: string;
  start: number;
  end?: number;
  join?: boolean;
}

export interface AsrProgress {
  phase: 'idle' | 'downloading' | 'initializing' | 'ready' | 'error';
  loadedBytes: number;
  totalBytes: number;
  percent: number;
  cached: boolean;
  message?: string;
}

export interface AsrTranscriptSnapshot {
  committedText: string;
  partialText: string;
  fullText: string;
  words: AsrWord[];
}

export interface AsrRecordingResult {
  finalText: string;
  words: AsrWord[];
  audioUrl: string | null;
  durationSec: number;
}

const CACHE_NAME = 'shadowflow-tinyasr-v1';
const MODEL_SOURCES = [
  'https://dkaraush.github.io/tinyasr/models/',
  'https://raw.githubusercontent.com/dkaraush/tinyasr/main/models/',
];
const VAD_FILE = 'silero_vad.onnx.gz';
const EN_MODEL_FILE = 'en-ru-uk.tzf.gz';
const VAD_BYTES = 1_936_861;
const EN_MODEL_BYTES = 33_400_935;

const WORKLET_CODE = `
class TinyAsrResampler extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / 16000;
    this.t = 0;
    this.prevRaw = 0;
    this.prevFiltered = 0;
    this.out = [];
  }
  process(inputs) {
    const ch = inputs[0]?.[0];
    if (!ch) return true;
    const r = this.ratio;
    const n = ch.length;
    const filtered = new Float32Array(n);
    for (let j = 0; j < n; j++) {
      const a = j > 0 ? ch[j - 1] : this.prevRaw;
      const b = ch[j];
      const d = j + 1 < n ? ch[j + 1] : ch[j];
      filtered[j] = r >= 2 ? (a + b + d) / 3 : b;
    }
    let t = this.t;
    while (t < n - 1) {
      const k = Math.floor(t);
      const frac = t - k;
      const a = k < 0 ? this.prevFiltered : filtered[k];
      this.out.push(a + (filtered[k + 1] - a) * frac);
      t += r;
    }
    this.t = t - n;
    this.prevRaw = ch[n - 1];
    this.prevFiltered = filtered[n - 1];
    if (this.out.length >= 640) {
      const chunk = Float32Array.from(this.out);
      this.out = [];
      this.port.postMessage(chunk, [chunk.buffer]);
    }
    return true;
  }
}
registerProcessor('tinyasr-resampler', TinyAsrResampler);
`;

function wordsToText(words: AsrWord[]): string {
  let out = '';
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (!w.text || w.text === '\n' || w.text === '\n\n') continue;
    if (out.length > 0 && !w.join) out += ' ';
    out += w.text;
  }
  return out.trim();
}

async function gunzipIfNeeded(buf: ArrayBuffer): Promise<ArrayBuffer> {
  const header = new Uint8Array(buf, 0, Math.min(2, buf.byteLength));
  if (header[0] !== 0x1f || header[1] !== 0x8b) return buf;
  const ds = new DecompressionStream('gzip');
  const stream = new Blob([buf]).stream().pipeThrough(ds);
  return new Response(stream).arrayBuffer();
}

async function fetchModelWithCache(
  filename: string,
  expectedBytes: number,
  onBytes: (loaded: number, total: number, fromCache: boolean) => void
): Promise<ArrayBuffer> {
  const cacheKey = `${MODEL_SOURCES[0]}${filename}`;

  if (typeof caches !== 'undefined') {
    try {
      const cache = await caches.open(CACHE_NAME);
      const hit = await cache.match(cacheKey);
      if (hit) {
        const buf = await hit.arrayBuffer();
        onBytes(buf.byteLength, buf.byteLength, true);
        return gunzipIfNeeded(buf);
      }
    } catch {
      // Cache API may be unavailable in restricted contexts; continue via network.
    }
  }

  let lastError: Error | null = null;
  for (const base of MODEL_SOURCES) {
    try {
      const res = await fetch(`${base}${filename}`);
      if (!res.ok) throw new Error(`${filename}: HTTP ${res.status}`);

      const total = Number(res.headers.get('content-length')) || expectedBytes;
      if (!res.body) {
        const raw = await res.arrayBuffer();
        onBytes(raw.byteLength, total, false);
        return gunzipIfNeeded(raw);
      }

      const reader = res.body.getReader();
      const chunks: Uint8Array<ArrayBuffer>[] = [];
      let loaded = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          chunks.push(new Uint8Array(value));
          loaded += value.length;
          onBytes(loaded, total, false);
        }
      }

      const combined = new Blob(chunks, { type: 'application/gzip' });
      const rawBuf = await combined.arrayBuffer();

      if (typeof caches !== 'undefined') {
        try {
          const cache = await caches.open(CACHE_NAME);
          await cache.put(
            cacheKey,
            new Response(rawBuf.slice(0), {
              headers: { 'Content-Type': 'application/gzip' },
            })
          );
        } catch {
          // Ignore quota errors; model still works in memory for this session.
        }
      }

      return gunzipIfNeeded(rawBuf);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
    }
  }

  throw lastError ?? new Error(`Không thể tải model ${filename}`);
}

async function fetchBestWasm(): Promise<ArrayBuffer> {
  try {
    const relaxedRes = await fetch('/tinyasr/tinyasr-relaxed.wasm');
    if (relaxedRes.ok) {
      const relaxedBuf = await relaxedRes.arrayBuffer();
      if (WebAssembly.validate(relaxedBuf)) {
        return relaxedBuf;
      }
    }
  } catch {
    // Fall back to baseline WASM binary.
  }

  const baseRes = await fetch('/tinyasr/tinyasr.wasm');
  if (!baseRes.ok) {
    throw new Error(`Không thể tải TinyASR WASM (HTTP ${baseRes.status})`);
  }
  return baseRes.arrayBuffer();
}

interface MicHandle {
  stream: MediaStream;
  ctx: AudioContext;
  workletUrl: string;
}

async function openMicrophone(
  raw: boolean,
  onChunk: (samples: Float32Array) => void
): Promise<MicHandle> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: raw
      ? { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
      : true,
  });
  const ctx = new AudioContext();
  const workletUrl = URL.createObjectURL(
    new Blob([WORKLET_CODE], { type: 'text/javascript' })
  );
  await ctx.audioWorklet.addModule(workletUrl);
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, 'tinyasr-resampler');
  node.port.onmessage = (ev: MessageEvent<Float32Array>) => onChunk(ev.data);
  source.connect(node);
  if (ctx.state === 'suspended') await ctx.resume();
  return { stream, ctx, workletUrl };
}

function closeMicrophone(handle: MicHandle | null) {
  if (!handle) return;
  handle.stream.getTracks().forEach((track) => track.stop());
  handle.ctx.close().catch(() => {});
  URL.revokeObjectURL(handle.workletUrl);
}

export class TinyAsrClient {
  private worker: Worker | null = null;
  private ready = false;
  private initPromise: Promise<void> | null = null;
  private mic: MicHandle | null = null;
  private recording = false;
  private recordedChunks: Float32Array[] = [];

  private committedWords: AsrWord[] = [];
  private openWords: AsrWord[] = [];
  private tailWords: AsrWord[] = [];

  private onTranscript: ((snap: AsrTranscriptSnapshot) => void) | null = null;
  private onLevel: ((level: number) => void) | null = null;
  private onWorkerError: ((msg: string) => void) | null = null;
  private stopResolver: (() => void) | null = null;

  public isReady(): boolean {
    return this.ready;
  }

  public isRecording(): boolean {
    return this.recording;
  }

  public async ensureReady(onProgress?: (progress: AsrProgress) => void): Promise<void> {
    if (this.ready) {
      onProgress?.({
        phase: 'ready',
        loadedBytes: VAD_BYTES + EN_MODEL_BYTES,
        totalBytes: VAD_BYTES + EN_MODEL_BYTES,
        percent: 100,
        cached: true,
      });
      return;
    }

    if (this.initPromise) return this.initPromise;

    this.initPromise = (async () => {
      const totalEstimated = VAD_BYTES + EN_MODEL_BYTES;
      let vadLoaded = 0;
      let modelLoaded = 0;
      let vadTotal = VAD_BYTES;
      let modelTotal = EN_MODEL_BYTES;
      let allCached = true;

      const emitDownload = () => {
        const loaded = vadLoaded + modelLoaded;
        const total = Math.max(1, vadTotal + modelTotal);
        onProgress?.({
          phase: 'downloading',
          loadedBytes: loaded,
          totalBytes: total,
          percent: Math.min(99, Math.round((loaded / total) * 100)),
          cached: allCached,
        });
      };

      onProgress?.({
        phase: 'downloading',
        loadedBytes: 0,
        totalBytes: totalEstimated,
        percent: 0,
        cached: false,
      });

      const [wasm, vad, model] = await Promise.all([
        fetchBestWasm(),
        fetchModelWithCache(VAD_FILE, VAD_BYTES, (loaded, total, fromCache) => {
          vadLoaded = loaded;
          vadTotal = total;
          if (!fromCache) allCached = false;
          emitDownload();
        }),
        fetchModelWithCache(EN_MODEL_FILE, EN_MODEL_BYTES, (loaded, total, fromCache) => {
          modelLoaded = loaded;
          modelTotal = total;
          if (!fromCache) allCached = false;
          emitDownload();
        }),
      ]);

      onProgress?.({
        phase: 'initializing',
        loadedBytes: vadTotal + modelTotal,
        totalBytes: vadTotal + modelTotal,
        percent: 100,
        cached: allCached,
      });

      const worker = new Worker('/tinyasr/worker.js');
      this.worker = worker;

      await new Promise<void>((resolve, reject) => {
        const handleBoot = (ev: MessageEvent) => {
          const msg = ev.data;
          if (msg.type === 'ready') {
            worker.removeEventListener('message', handleBoot);
            worker.onmessage = (event) => this.handleWorkerMessage(event);
            resolve();
          } else if (msg.type === 'error') {
            worker.removeEventListener('message', handleBoot);
            reject(new Error(msg.message || 'TinyASR worker failed'));
          }
        };
        worker.addEventListener('message', handleBoot);
        worker.onerror = (e) => reject(new Error(e.message || 'TinyASR worker error'));
        worker.postMessage({ type: 'init', wasm, vad, model }, [wasm, vad, model]);
      });

      this.ready = true;
      onProgress?.({
        phase: 'ready',
        loadedBytes: vadTotal + modelTotal,
        totalBytes: vadTotal + modelTotal,
        percent: 100,
        cached: allCached,
      });
    })().catch((err) => {
      this.initPromise = null;
      this.worker?.terminate();
      this.worker = null;
      const message = err instanceof Error ? err.message : String(err);
      onProgress?.({
        phase: 'error',
        loadedBytes: 0,
        totalBytes: VAD_BYTES + EN_MODEL_BYTES,
        percent: 0,
        cached: false,
        message,
      });
      throw err;
    });

    return this.initPromise;
  }

  private emitTranscript() {
    const committedText = wordsToText(this.committedWords);
    const partialWords = [...this.openWords, ...this.tailWords];
    const partialText = wordsToText(partialWords);
    const fullText = [committedText, partialText].filter(Boolean).join(' ').trim();
    this.onTranscript?.({
      committedText,
      partialText,
      fullText,
      words: [...this.committedWords, ...partialWords],
    });
  }

  private handleWorkerMessage(ev: MessageEvent) {
    const msg = ev.data;
    if (msg.type === 'events' && Array.isArray(msg.events)) {
      for (const item of msg.events) {
        if (item.type === 'commit') {
          this.committedWords.push(...(item.words || []));
          this.openWords = [];
          this.tailWords = [];
        } else if (item.type === 'replace') {
          this.committedWords = [...(item.words || [])];
          this.openWords = [];
          this.tailWords = [];
        } else if (item.type === 'partial') {
          this.openWords = item.open || [];
          this.tailWords = item.tail || [];
        }
      }
      this.emitTranscript();
    } else if (msg.type === 'stopped') {
      this.stopResolver?.();
      this.stopResolver = null;
    } else if (msg.type === 'error') {
      this.onWorkerError?.(msg.message || 'TinyASR runtime error');
      this.stopResolver?.();
      this.stopResolver = null;
    }
  }

  public async startRecording(callbacks: {
    onTranscript: (snap: AsrTranscriptSnapshot) => void;
    onLevel?: (level: number) => void;
    onError?: (msg: string) => void;
  }): Promise<void> {
    if (!this.ready || !this.worker) {
      throw new Error('TinyASR chưa sẵn sàng');
    }
    if (this.recording) return;

    this.committedWords = [];
    this.openWords = [];
    this.tailWords = [];
    this.recordedChunks = [];
    this.onTranscript = callbacks.onTranscript;
    this.onLevel = callbacks.onLevel ?? null;
    this.onWorkerError = callbacks.onError ?? null;

    let peak = 0;
    let heardSamples = 0;
    let rawMode = true;

    const onChunk = (samples: Float32Array) => {
      if (!this.recording) return;

      let sumSq = 0;
      for (let i = 0; i < samples.length; i++) {
        const v = samples[i];
        const abs = Math.abs(v);
        if (abs > peak) peak = abs;
        sumSq += v * v;
      }
      const rms = Math.sqrt(sumSq / samples.length);
      this.onLevel?.(Math.min(1, rms * 5.5));

      heardSamples += samples.length;

      // Fallback from upstream TinyASR: if raw mic delivers 2s of silence, switch to browser-processed audio.
      if (heardSamples >= 32000 && peak < 0.001 && rawMode && this.recording) {
        rawMode = false;
        heardSamples = 0;
        const oldMic = this.mic;
        this.mic = null;
        closeMicrophone(oldMic);
        openMicrophone(false, onChunk)
          .then((newMic) => {
            if (this.recording) this.mic = newMic;
            else closeMicrophone(newMic);
          })
          .catch((err) => {
            this.onWorkerError?.(err instanceof Error ? err.message : String(err));
          });
      }

      this.recordedChunks.push(samples.slice());
      this.worker?.postMessage({ type: 'audio', samples }, [samples.buffer]);
    };

    const handle = await openMicrophone(true, onChunk);
    this.mic = handle;
    this.recording = true;
    this.worker.postMessage({ type: 'start' });
  }

  public async stopRecording(): Promise<AsrRecordingResult> {
    if (!this.recording) {
      return { finalText: '', words: [], audioUrl: null, durationSec: 0 };
    }

    this.recording = false;
    closeMicrophone(this.mic);
    this.mic = null;
    this.onLevel?.(0);

    await new Promise<void>((resolve) => {
      const timeout = setTimeout(resolve, 2500);
      this.stopResolver = () => {
        clearTimeout(timeout);
        resolve();
      };
      this.worker?.postMessage({ type: 'stop' });
    });

    const totalSamples = this.recordedChunks.reduce((acc, c) => acc + c.length, 0);
    const audioUrl =
      totalSamples > 0 ? URL.createObjectURL(encodeWav16k(this.recordedChunks)) : null;

    const finalWords = [...this.committedWords, ...this.openWords, ...this.tailWords];
    const finalText = wordsToText(finalWords);

    return {
      finalText,
      words: finalWords,
      audioUrl,
      durationSec: totalSamples / 16000,
    };
  }

  public dispose() {
    this.recording = false;
    closeMicrophone(this.mic);
    this.mic = null;
    this.worker?.terminate();
    this.worker = null;
    this.ready = false;
    this.initPromise = null;
  }
}

let singletonClient: TinyAsrClient | null = null;

export function getTinyAsrClient(): TinyAsrClient {
  if (!singletonClient) {
    singletonClient = new TinyAsrClient();
  }
  return singletonClient;
}
