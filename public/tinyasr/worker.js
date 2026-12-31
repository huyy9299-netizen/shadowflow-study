// English-only TinyASR WebAssembly worker (single-threaded + Relaxed SIMD when supported).
// Single-threaded WASM avoids COOP/COEP headers that would block YouTube iframes.

let x = null;
let memBuf = null;
let modelPtr = 0;
let sessionPtr = 0;

const BEAM = 1; // Greedy full-context pass (faster in WASM)
const LANG = 'en';

const mem = () => new Uint8Array(memBuf.buffer);

function readCStr(ptr) {
  if (!ptr) return '';
  const m = mem();
  let end = ptr;
  while (m[end]) end++;
  return new TextDecoder().decode(m.slice(ptr, end));
}

function putBytes(bytes) {
  const ptr = x.tinyasr_alloc(bytes.length);
  mem().set(bytes, ptr);
  return [ptr, bytes.length];
}

function putCStr(str) {
  return putBytes(new TextEncoder().encode(str + '\0'));
}

function freeBuf([ptr, len]) {
  x.tinyasr_dealloc(ptr, len);
}

function withPcm(samples, fn) {
  const byteLen = samples.length * 4;
  const ptr = x.tinyasr_alloc(byteLen);
  new Float32Array(memBuf.buffer, ptr, samples.length).set(samples);
  try {
    return fn(ptr);
  } finally {
    x.tinyasr_dealloc(ptr, byteLen);
  }
}

function finishSession() {
  if (!sessionPtr) return [];
  const raw = readCStr(x.tinyasr_session_finish(sessionPtr));
  x.tinyasr_session_free(sessionPtr);
  sessionPtr = 0;
  return raw ? JSON.parse(raw) : [];
}

self.onmessage = async (ev) => {
  const msg = ev.data;
  try {
    if (msg.type === 'init') {
      const now = () => performance.now() / 1000;
      const mod = new WebAssembly.Module(msg.wasm);
      const instance = new WebAssembly.Instance(mod, { env: { now } });
      x = instance.exports;
      memBuf = x.memory;

      const modelBuf = putBytes(new Uint8Array(msg.model));
      const vadBuf = putBytes(new Uint8Array(msg.vad));
      const errPtr = x.tinyasr_alloc(256);
      mem()[errPtr] = 0;

      const mPtr = x.tinyasr_load(modelBuf[0], modelBuf[1], vadBuf[0], vadBuf[1], errPtr, 256);
      freeBuf(modelBuf);
      freeBuf(vadBuf);
      const errMsg = readCStr(errPtr);
      x.tinyasr_dealloc(errPtr, 256);

      if (!mPtr) {
        throw new Error(errMsg || 'TinyASR failed to load English model');
      }
      modelPtr = mPtr;
      self.postMessage({ type: 'ready' });
      return;
    }

    if (msg.type === 'start') {
      if (!x || !modelPtr) throw new Error('TinyASR is not initialized');
      if (sessionPtr) {
        x.tinyasr_session_free(sessionPtr);
        sessionPtr = 0;
      }
      const langBuf = putCStr(LANG);
      const errPtr = x.tinyasr_alloc(512);
      mem()[errPtr] = 0;
      const sPtr = x.tinyasr_session_new(modelPtr, langBuf[0], x.tinyasr_clock(), BEAM, 0, errPtr, 512);
      const errMsg = readCStr(errPtr);
      freeBuf(langBuf);
      x.tinyasr_dealloc(errPtr, 512);

      if (!sPtr) {
        throw new Error(errMsg || 'TinyASR could not start English recognition session');
      }
      sessionPtr = sPtr;
      self.postMessage({ type: 'started' });
      return;
    }

    if (msg.type === 'audio') {
      if (!sessionPtr) return;
      const raw = withPcm(msg.samples, (ptr) =>
        readCStr(x.tinyasr_session_push(sessionPtr, ptr, msg.samples.length))
      );
      if (raw) {
        const events = JSON.parse(raw);
        if (events.length > 0) {
          self.postMessage({ type: 'events', events });
        }
      }
      return;
    }

    if (msg.type === 'stop') {
      const events = finishSession();
      if (events.length > 0) {
        self.postMessage({ type: 'events', events });
      }
      self.postMessage({ type: 'stopped' });
      return;
    }
  } catch (err) {
    self.postMessage({
      type: 'error',
      message: err instanceof Error ? err.message : String(err),
    });
  }
};
