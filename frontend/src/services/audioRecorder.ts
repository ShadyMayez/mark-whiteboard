export type RecorderState = "idle" | "recording" | "transcribing";

export function supportedAudioMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined;
  return ["audio/webm;codecs=opus", "audio/webm", "audio/ogg;codecs=opus", "audio/ogg"].find((type) => MediaRecorder.isTypeSupported(type));
}

export async function recordAudio(onState: (state: RecorderState) => void): Promise<Blob> {
  if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") throw new Error("Microphone access is required for voice input.");
  const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
  const mimeType = supportedAudioMimeType();
  const recorder = new MediaRecorder(stream, mimeType ? { mimeType } : undefined);
  const chunks: BlobPart[] = [];
  onState("recording");
  return new Promise<Blob>((resolve, reject) => {
    recorder.ondataavailable = (event) => { if (event.data.size > 0) chunks.push(event.data); };
    recorder.onerror = () => { stream.getTracks().forEach((track) => track.stop()); reject(new Error("Recording failed")); };
    recorder.onstop = () => { stream.getTracks().forEach((track) => track.stop()); resolve(new Blob(chunks, { type: recorder.mimeType || "audio/webm" })); };
    recorder.start();
    (recordAudio as typeof recordAudio & { stop?: () => void }).stop = () => recorder.stop();
  });
}

export function stopRecording(): void { (recordAudio as typeof recordAudio & { stop?: () => void }).stop?.(); }
