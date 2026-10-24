export interface ScribeCallbacks {
  onSessionStarted?: (sessionId: string) => void;
  onPartialTranscript?: (text: string) => void;
  onCommittedTranscript?: (text: string) => void;
  onError?: (error: Error) => void;
}

const SAMPLE_RATE = 16_000;
const CHUNK_SIZE_SAMPLES = 3200; // ~200ms of audio
const PERIODIC_COMMIT_SAMPLES = SAMPLE_RATE * 25; // Commit every 25s for long commands

export function float32ToInt16PcmBase64(samples: Float32Array): string {
  const pcm = new Int16Array(samples.length);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    pcm[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
  }
  const bytes = new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength);
  let binary = "";
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export class ElevenLabsRealtimeSession {
  private ws: WebSocket | null = null;
  private isSessionStarted = false;
  private isClosed = false;
  private sampleBuffer: Float32Array[] = [];
  private sampleBufferCount = 0;
  private queuedPayloads: string[] = [];
  private committedSegments: string[] = [];
  private latestPartial = "";
  private samplesSinceLastCommit = 0;
  private finalCommitResolver: (() => void) | null = null;
  private startTime = 0;

  constructor(private readonly callbacks: ScribeCallbacks = {}) {}

  get isConnected(): boolean {
    return this.ws !== null && this.ws.readyState === WebSocket.OPEN && this.isSessionStarted;
  }

  async connect(token?: string): Promise<void> {
    this.startTime = performance.now();
    let authToken = token;
    if (!authToken) {
      const endpoint =
        typeof window !== "undefined" && window.location?.origin
          ? "/api/stt/token"
          : "http://127.0.0.1:8001/api/stt/token";
      const res = await fetch(endpoint, { method: "POST" });
      if (!res.ok) {
        const errorBody = await res.json().catch(() => ({ detail: "Token request failed" }));
        throw new Error(errorBody.detail || `Token request failed with HTTP ${res.status}`);
      }
      const data = await res.json();
      authToken = data.token;
    }

    if (!authToken) {
      throw new Error("No ElevenLabs single-use token received.");
    }

    return new Promise<void>((resolve, reject) => {
      const wsUrl = `wss://api.elevenlabs.io/v1/speech-to-text/realtime?model_id=scribe_v2_realtime&audio_format=pcm_16000&commit_strategy=manual&token=${encodeURIComponent(authToken)}`;

      try {
        const ws = new WebSocket(wsUrl);
        this.ws = ws;

        const connectTimeout = setTimeout(() => {
          if (!this.isSessionStarted) {
            this.close();
            reject(new Error("ElevenLabs Scribe WebSocket connection timed out"));
          }
        }, 12000);

        ws.onopen = () => {
          console.info("[Scribe Realtime] WebSocket connection opened; awaiting session_started");
        };

        ws.onmessage = (event) => {
          try {
            const msg = JSON.parse(event.data);
            switch (msg.message_type) {
              case "session_started": {
                clearTimeout(connectTimeout);
                this.isSessionStarted = true;
                console.info("[Scribe Realtime] Session started:", msg.session_id);
                this.flushQueue();
                this.callbacks.onSessionStarted?.(msg.session_id);
                resolve();
                break;
              }
              case "partial_transcript": {
                this.latestPartial = msg.text || "";
                this.callbacks.onPartialTranscript?.(this.latestPartial);
                break;
              }
              case "committed_transcript": {
                const text = (msg.text || "").trim();
                if (text) {
                  this.committedSegments.push(text);
                  this.callbacks.onCommittedTranscript?.(text);
                }
                if (this.finalCommitResolver) {
                  const resolver = this.finalCommitResolver;
                  this.finalCommitResolver = null;
                  resolver();
                }
                break;
              }
              case "error":
              case "auth_error":
              case "quota_exceeded":
              case "rate_limited":
              case "resource_exhausted":
              case "session_time_limit_exceeded":
              case "invalid_request": {
                const errText = msg.error || msg.message_type;
                console.error("[Scribe Realtime] Server error event:", msg);
                const error = new Error(`ElevenLabs error: ${errText}`);
                this.callbacks.onError?.(error);
                clearTimeout(connectTimeout);
                if (!this.isSessionStarted) {
                  reject(error);
                }
                break;
              }
            }
          } catch (err) {
            console.error("[Scribe Realtime] Failed to parse message", err);
          }
        };

        ws.onerror = (evt) => {
          console.warn("[Scribe Realtime] WebSocket error event", evt);
          clearTimeout(connectTimeout);
          const error = new Error("ElevenLabs Scribe connection error");
          this.callbacks.onError?.(error);
          if (!this.isSessionStarted) {
            reject(error);
          }
        };

        ws.onclose = (evt) => {
          clearTimeout(connectTimeout);
          console.info("[Scribe Realtime] WebSocket closed, code:", evt.code, "reason:", evt.reason);
          this.isSessionStarted = false;
        };
      } catch (err) {
        reject(err instanceof Error ? err : new Error(String(err)));
      }
    });
  }

  sendAudioFrame(frame: Float32Array): void {
    if (this.isClosed) return;
    this.sampleBuffer.push(new Float32Array(frame));
    this.sampleBufferCount += frame.length;
    this.samplesSinceLastCommit += frame.length;

    while (this.sampleBufferCount >= CHUNK_SIZE_SAMPLES) {
      const chunk = new Float32Array(CHUNK_SIZE_SAMPLES);
      let offset = 0;
      while (offset < CHUNK_SIZE_SAMPLES && this.sampleBuffer.length > 0) {
        const top = this.sampleBuffer[0];
        const needed = CHUNK_SIZE_SAMPLES - offset;
        if (top.length <= needed) {
          chunk.set(top, offset);
          offset += top.length;
          this.sampleBuffer.shift();
        } else {
          chunk.set(top.subarray(0, needed), offset);
          this.sampleBuffer[0] = top.subarray(needed);
          offset += needed;
        }
      }
      this.sampleBufferCount -= CHUNK_SIZE_SAMPLES;

      const shouldPeriodicCommit = this.samplesSinceLastCommit >= PERIODIC_COMMIT_SAMPLES;
      if (shouldPeriodicCommit) {
        this.samplesSinceLastCommit = 0;
      }

      const base64 = float32ToInt16PcmBase64(chunk);
      this.sendPayload({
        message_type: "input_audio_chunk",
        audio_base_64: base64,
        sample_rate: SAMPLE_RATE,
        commit: shouldPeriodicCommit,
      });
    }
  }

  private sendPayload(payload: object): void {
    const raw = JSON.stringify(payload);
    if (this.isConnected && this.ws && this.ws.readyState === WebSocket.OPEN) {
      this.ws.send(raw);
    } else {
      this.queuedPayloads.push(raw);
    }
  }

  private flushQueue(): void {
    if (!this.ws || this.ws.readyState !== WebSocket.OPEN) return;
    while (this.queuedPayloads.length > 0) {
      const item = this.queuedPayloads.shift();
      if (item) {
        this.ws.send(item);
      }
    }
  }

  async commitAndFinalize(timeoutMs = 5000): Promise<string> {
    if (this.isClosed || !this.isConnected || !this.ws || this.ws.readyState !== WebSocket.OPEN) {
      const transcript = this.getFinalTranscript();
      this.close();
      return transcript;
    }

    // Flush any leftover samples in sampleBuffer
    if (this.sampleBufferCount > 0) {
      const remaining = new Float32Array(this.sampleBufferCount);
      let offset = 0;
      for (const b of this.sampleBuffer) {
        remaining.set(b, offset);
        offset += b.length;
      }
      this.sampleBuffer = [];
      this.sampleBufferCount = 0;

      const base64 = float32ToInt16PcmBase64(remaining);
      this.sendPayload({
        message_type: "input_audio_chunk",
        audio_base_64: base64,
        sample_rate: SAMPLE_RATE,
        commit: true,
      });
    } else {
      // Send a 20ms silence frame with commit: true to commit the segment cleanly
      const silence = new Float32Array(320);
      const base64 = float32ToInt16PcmBase64(silence);
      this.sendPayload({
        message_type: "input_audio_chunk",
        audio_base_64: base64,
        sample_rate: SAMPLE_RATE,
        commit: true,
      });
    }

    // Wait for the server to reply with the committed_transcript
    await new Promise<void>((resolve) => {
      this.finalCommitResolver = resolve;
      setTimeout(() => {
        if (this.finalCommitResolver === resolve) {
          this.finalCommitResolver = null;
          resolve();
        }
      }, timeoutMs);
    });

    const transcript = this.getFinalTranscript();
    this.close();
    return transcript;
  }

  getFinalTranscript(): string {
    if (this.committedSegments.length > 0) {
      return this.committedSegments.join(" ").trim();
    }
    return this.latestPartial.trim();
  }

  close(): void {
    this.isClosed = true;
    this.finalCommitResolver = null;
    if (this.ws) {
      try {
        if (this.ws.readyState === WebSocket.OPEN || this.ws.readyState === WebSocket.CONNECTING) {
          this.ws.close(1000, "Session finalized");
        }
      } catch {
        // ignore close errors
      }
      this.ws = null;
    }
    this.isSessionStarted = false;
    this.sampleBuffer = [];
    this.sampleBufferCount = 0;
    this.queuedPayloads = [];
  }
}
