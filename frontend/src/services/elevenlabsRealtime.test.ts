import { describe, expect, it, vi, beforeEach, afterEach } from "vitest";
import {
  ElevenLabsRealtimeSession,
  float32ToInt16PcmBase64,
} from "./elevenlabsRealtime";

class MockWebSocket {
  static readonly CONNECTING = 0;
  static readonly OPEN = 1;
  static readonly CLOSING = 2;
  static readonly CLOSED = 3;

  static instances: MockWebSocket[] = [];
  url: string;
  readyState = MockWebSocket.CONNECTING;
  sentData: string[] = [];
  onopen: (() => void) | null = null;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  onclose: ((e: { code: number; reason: string }) => void) | null = null;

  constructor(url: string) {
    this.url = url;
    MockWebSocket.instances.push(this);
    // Auto-open on next tick
    setTimeout(() => {
      this.readyState = MockWebSocket.OPEN;
      this.onopen?.();
    }, 5);
  }

  send(data: string) {
    this.sentData.push(data);
  }

  close(code = 1000, reason = "") {
    this.readyState = 3; // CLOSED
    this.onclose?.({ code, reason });
  }

  simulateMessage(msg: Record<string, unknown>) {
    this.onmessage?.({ data: JSON.stringify(msg) });
  }

  simulateError(err: unknown) {
    this.onerror?.(err);
  }
}

describe("ElevenLabsRealtimeSession", () => {
  const originalWebSocket = globalThis.WebSocket;

  beforeEach(() => {
    MockWebSocket.instances = [];
    (globalThis as unknown as { WebSocket: typeof MockWebSocket }).WebSocket = MockWebSocket;
  });

  afterEach(() => {
    (globalThis as unknown as { WebSocket: typeof WebSocket }).WebSocket = originalWebSocket;
  });

  describe("PCM Encoding", () => {
    it("converts Float32 samples to 16-bit PCM little-endian Base64", () => {
      const samples = new Float32Array([0.0, 1.0, -1.0, 0.5, -0.5]);
      const base64 = float32ToInt16PcmBase64(samples);
      expect(typeof base64).toBe("string");
      expect(base64.length).toBeGreaterThan(0);

      // Decode base64 to check exact 16-bit values
      const binary = atob(base64);
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i++) {
        bytes[i] = binary.charCodeAt(i);
      }
      const int16 = new Int16Array(bytes.buffer);
      expect(int16.length).toBe(5);
      expect(int16[0]).toBe(0);
      expect(int16[1]).toBe(0x7fff); // 32767
      expect(int16[2]).toBe(-0x8000); // -32768
      expect(Math.abs(int16[3] - 16383)).toBeLessThanOrEqual(1);
      expect(Math.abs(int16[4] - -16384)).toBeLessThanOrEqual(1);
    });
  });

  describe("Connection & Session Startup", () => {
    it("connects with provided token and target query parameters", async () => {
      const onSessionStarted = vi.fn();
      const session = new ElevenLabsRealtimeSession({ onSessionStarted });

      const connectPromise = session.connect("test-token-123");

      // Wait for WS instance
      await new Promise((r) => setTimeout(r, 10));
      const ws = MockWebSocket.instances[0];
      expect(ws).toBeDefined();
      expect(ws.url).toContain("wss://api.elevenlabs.io/v1/speech-to-text/realtime");
      expect(ws.url).toContain("model_id=scribe_v2_realtime");
      expect(ws.url).toContain("audio_format=pcm_16000");
      expect(ws.url).toContain("commit_strategy=manual");
      expect(ws.url).toContain("token=test-token-123");

      // Simulate session_started
      ws.simulateMessage({
        message_type: "session_started",
        session_id: "sess_xyz",
      });

      await connectPromise;
      expect(session.isConnected).toBe(true);
      expect(onSessionStarted).toHaveBeenCalledWith("sess_xyz");
      session.close();
    });

    it("fetches single-use token from backend if token not provided", async () => {
      const originalFetch = globalThis.fetch;
      globalThis.fetch = vi.fn(async () => ({
        ok: true,
        json: async () => ({ token: "fetched-token-abc" }),
      })) as unknown as typeof fetch;

      try {
        const session = new ElevenLabsRealtimeSession();
        const connectPromise = session.connect();

        await new Promise((r) => setTimeout(r, 10));
        const ws = MockWebSocket.instances[0];
        expect(ws.url).toContain("token=fetched-token-abc");

        ws.simulateMessage({
          message_type: "session_started",
          session_id: "sess_abc",
        });

        await connectPromise;
        expect(session.isConnected).toBe(true);
        session.close();
      } finally {
        globalThis.fetch = originalFetch;
      }
    });
  });

  describe("Buffering & Streaming", () => {
    it("buffers audio frames sent before session_started and flushes on connect", async () => {
      const session = new ElevenLabsRealtimeSession();
      const connectPromise = session.connect("token-buffering");

      // Send 3200 samples (~200ms) before session_started
      const frame = new Float32Array(3200).fill(0.1);
      session.sendAudioFrame(frame);

      await new Promise((r) => setTimeout(r, 10));
      const ws = MockWebSocket.instances[0];
      // Message is queued, not yet sent via WS until session_started
      expect(ws.sentData.length).toBe(0);

      // Session starts
      ws.simulateMessage({
        message_type: "session_started",
        session_id: "sess_buf",
      });

      await connectPromise;

      // Queued audio chunk is now flushed
      expect(ws.sentData.length).toBe(1);
      const payload = JSON.parse(ws.sentData[0]);
      expect(payload.message_type).toBe("input_audio_chunk");
      expect(payload.sample_rate).toBe(16000);
      expect(payload.audio_base_64).toBeDefined();

      session.close();
    });

    it("streams subsequent chunks as they accumulate to ~200ms (3200 samples)", async () => {
      const session = new ElevenLabsRealtimeSession();
      const connectPromise = session.connect("token-stream");

      await new Promise((r) => setTimeout(r, 10));
      const ws = MockWebSocket.instances[0];
      ws.simulateMessage({
        message_type: "session_started",
        session_id: "sess_str",
      });
      await connectPromise;

      // Send 1600 samples (not enough for chunk)
      session.sendAudioFrame(new Float32Array(1600).fill(0.2));
      expect(ws.sentData.length).toBe(0);

      // Send another 1600 samples (total 3200 -> 1 chunk sent)
      session.sendAudioFrame(new Float32Array(1600).fill(0.2));
      expect(ws.sentData.length).toBe(1);

      session.close();
    });
  });

  describe("Transcripts & Commits", () => {
    it("handles provisional partial_transcript updates without polluting final committed transcript", async () => {
      const onPartial = vi.fn();
      const session = new ElevenLabsRealtimeSession({ onPartialTranscript: onPartial });
      const connectPromise = session.connect("token-transcripts");

      await new Promise((r) => setTimeout(r, 10));
      const ws = MockWebSocket.instances[0];
      ws.simulateMessage({ message_type: "session_started", session_id: "s1" });
      await connectPromise;

      // Emit provisional partials
      ws.simulateMessage({ message_type: "partial_transcript", text: "اعمل" });
      ws.simulateMessage({ message_type: "partial_transcript", text: "اعمل workflow" });
      expect(onPartial).toHaveBeenCalledWith("اعمل workflow");

      // Committed segment arrives
      ws.simulateMessage({ message_type: "committed_transcript", text: "اعمل workflow جديد" });

      expect(session.getFinalTranscript()).toBe("اعمل workflow جديد");
      session.close();
    });

    it("accumulates multiple committed transcript segments in order for long commands", async () => {
      const onCommitted = vi.fn();
      const session = new ElevenLabsRealtimeSession({ onCommittedTranscript: onCommitted });
      const connectPromise = session.connect("token-multi");

      await new Promise((r) => setTimeout(r, 10));
      const ws = MockWebSocket.instances[0];
      ws.simulateMessage({ message_type: "session_started", session_id: "s2" });
      await connectPromise;

      ws.simulateMessage({ message_type: "committed_transcript", text: "اعمل workflow جديد اسمه Customer Onboarding" });
      ws.simulateMessage({ message_type: "committed_transcript", text: "ابدأ بـ Create Account وبعدها Email Verification" });
      ws.simulateMessage({ message_type: "committed_transcript", text: "لو فشل يرجع لـ Create Account" });

      expect(onCommitted).toHaveBeenCalledTimes(3);
      expect(session.getFinalTranscript()).toBe(
        "اعمل workflow جديد اسمه Customer Onboarding ابدأ بـ Create Account وبعدها Email Verification لو فشل يرجع لـ Create Account",
      );

      session.close();
    });

    it("finalizes and returns complete combined transcript on commitAndFinalize", async () => {
      const session = new ElevenLabsRealtimeSession();
      const connectPromise = session.connect("token-finalize");

      await new Promise((r) => setTimeout(r, 10));
      const ws = MockWebSocket.instances[0];
      ws.simulateMessage({ message_type: "session_started", session_id: "s3" });
      await connectPromise;

      // Add one committed segment
      ws.simulateMessage({ message_type: "committed_transcript", text: "Segment one" });

      // Call commitAndFinalize
      const finalizePromise = session.commitAndFinalize(2000);

      // Verify a final audio chunk with commit: true was sent
      expect(ws.sentData.length).toBeGreaterThan(0);
      const lastPayload = JSON.parse(ws.sentData[ws.sentData.length - 1]);
      expect(lastPayload.commit).toBe(true);

      // Server sends the final committed segment
      ws.simulateMessage({ message_type: "committed_transcript", text: "Segment two" });

      const fullTranscript = await finalizePromise;
      expect(fullTranscript).toBe("Segment one Segment two");
      expect(session.isConnected).toBe(false); // Closed cleanly
    });
  });

  describe("Error Handling", () => {
    it("reports server error events through onError callback", async () => {
      const onError = vi.fn();
      const session = new ElevenLabsRealtimeSession({ onError });
      const connectPromise = session.connect("token-err");

      await new Promise((r) => setTimeout(r, 10));
      const ws = MockWebSocket.instances[0];
      ws.simulateMessage({ message_type: "session_started", session_id: "s4" });
      await connectPromise;

      ws.simulateMessage({
        message_type: "quota_exceeded",
        error: "Monthly quota exceeded",
      });

      expect(onError).toHaveBeenCalledWith(expect.any(Error));
      expect(onError.mock.calls[0][0].message).toContain("Monthly quota exceeded");
      session.close();
    });
  });
});
