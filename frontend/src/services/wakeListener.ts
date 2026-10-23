import { supportedAudioMimeType } from "./audioRecorder";

const SEGMENT_MS = 4000;

export interface WakeListener {
  stop: () => void;
}

/**
 * Continuously records complete, independently decodable audio segments.
 * Capture immediately starts the next segment while ASR work is serialized in
 * the background, so slow transcription does not close the microphone.
 */
export async function startWakeListener(onSegment: (audio: Blob) => Promise<void>, onError: (error: unknown) => void): Promise<WakeListener> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") throw new Error("Continuous microphone listening is not supported in this browser.");
  let permissionExpired = false;
  const mediaRequest = navigator.mediaDevices.getUserMedia({ audio: true });
  void mediaRequest.then((lateStream) => { if (permissionExpired) lateStream.getTracks().forEach((track) => track.stop()); }).catch(() => undefined);
  let permissionTimer = 0;
  const permissionTimeout = new Promise<never>((_, reject) => { permissionTimer = window.setTimeout(() => {
    permissionExpired = true; reject(new Error("Microphone permission timed out. Allow microphone access, then try again."));
  }, 15000); });
  const stream = await Promise.race([mediaRequest, permissionTimeout]);
  window.clearTimeout(permissionTimer);
  const mimeType = supportedAudioMimeType();
  let stopped = false;
  let recorder: MediaRecorder | null = null;
  let timer: number | null = null;
  let processing = Promise.resolve();

  const capture = () => {
    if (stopped) return;
    const chunks: BlobPart[] = [];
    const currentRecorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
    recorder = currentRecorder;
    currentRecorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
    currentRecorder.onerror = (event) => onError(event);
    currentRecorder.onstop = () => {
      if (timer !== null) window.clearTimeout(timer);
      if (stopped) return;
      const audio = new Blob(chunks, { type: currentRecorder.mimeType || "audio/webm" });
      capture();
      if (audio.size > 0) processing = processing.then(() => onSegment(audio)).catch(onError);
    };
    currentRecorder.start();
    timer = window.setTimeout(() => { if (currentRecorder.state === "recording") currentRecorder.stop(); }, SEGMENT_MS);
  };

  capture();
  return {
    stop: () => {
      stopped = true;
      if (timer !== null) window.clearTimeout(timer);
      if (recorder?.state === "recording") recorder.stop();
      stream.getTracks().forEach((track) => track.stop());
    },
  };
}
