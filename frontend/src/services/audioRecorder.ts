import { ElevenLabsRealtimeSession } from "./elevenlabsRealtime";
import { encodeWav } from "./wakeListener";

export type RecorderState = "idle" | "recording" | "transcribing";

export interface ManualRecordingResult {
  audio: Blob;
  transcript: string;
}

let activeStopper: (() => Promise<void>) | null = null;

export async function recordAudio(
  onState: (state: RecorderState) => void,
  onPartial?: (text: string) => void,
): Promise<ManualRecordingResult> {
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("Microphone access is required for voice input.");
  }

  const stream = await navigator.mediaDevices.getUserMedia({
    audio: { channelCount: 1, sampleRate: 16000, echoCancellation: true, noiseSuppression: true },
  });

  const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
  const audioContext = new AudioCtx({ sampleRate: 16000 });

  const source = audioContext.createMediaStreamSource(stream);
  const processor = audioContext.createScriptProcessor(4096, 1, 1);

  const scribe = new ElevenLabsRealtimeSession({
    onPartialTranscript: (text) => onPartial?.(text),
    onError: (err) => console.warn("[Manual Record] Scribe error:", err.message),
  });

  const recordedChunks: Float32Array[] = [];

  processor.onaudioprocess = (e) => {
    const channelData = e.inputBuffer.getChannelData(0);
    const frame = new Float32Array(channelData);
    recordedChunks.push(frame);
    scribe.sendAudioFrame(frame);
  };

  source.connect(processor);
  processor.connect(audioContext.destination);

  await scribe.connect().catch((err) => {
    console.warn("[Manual Record] Scribe connect warning:", err);
  });

  onState("recording");

  return new Promise<ManualRecordingResult>((resolve, reject) => {
    activeStopper = async () => {
      activeStopper = null;
      try {
        onState("transcribing");
        processor.disconnect();
        source.disconnect();
        stream.getTracks().forEach((track) => track.stop());
        await audioContext.close().catch(() => undefined);

        let transcript = "";
        try {
          transcript = await scribe.commitAndFinalize(4000);
        } catch (err) {
          console.warn("[Manual Record] Scribe finalize error:", err);
        }

        const totalLength = recordedChunks.reduce((acc, c) => acc + c.length, 0);
        const merged = new Float32Array(totalLength);
        let offset = 0;
        for (const c of recordedChunks) {
          merged.set(c, offset);
          offset += c.length;
        }

        const audio = encodeWav(merged, 16000);
        resolve({ audio, transcript });
      } catch (err) {
        scribe.close();
        reject(err);
      }
    };
  });
}

export function stopRecording(): void {
  activeStopper?.();
}
