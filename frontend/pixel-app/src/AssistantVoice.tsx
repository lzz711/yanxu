import { useEffect, useRef, useState } from "react";

function wavBuffer(samples: Float32Array, rate: number) {
  const data = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const tag = (offset: number, value: string) =>
    [...value].forEach((char, index) => data.setUint8(offset + index, char.charCodeAt(0)));
  tag(0, "RIFF"); data.setUint32(4, data.byteLength - 8, true);
  tag(8, "WAVE"); tag(12, "fmt ");
  data.setUint32(16, 16, true); data.setUint16(20, 1, true);
  data.setUint16(22, 1, true); data.setUint32(24, rate, true);
  data.setUint32(28, rate * 2, true); data.setUint16(32, 2, true);
  data.setUint16(34, 16, true); tag(36, "data");
  data.setUint32(40, samples.length * 2, true);
  samples.forEach((value, index) =>
    data.setInt16(44 + index * 2, Math.max(-1, Math.min(1, value)) * 32767, true));
  return data.buffer;
}

async function toWav(blob: Blob) {
  const context = new AudioContext();
  try {
    const audio = await context.decodeAudioData(await blob.arrayBuffer());
    const normalized = new OfflineAudioContext(1, Math.max(1, Math.ceil(audio.duration * 16000)), 16000);
    const source = normalized.createBufferSource();
    source.buffer = audio;
    source.connect(normalized.destination);
    source.start();
    return wavBuffer((await normalized.startRendering()).getChannelData(0), 16000);
  } finally {
    await context.close();
  }
}

async function post(path: string, signal: AbortSignal, audio?: ArrayBuffer) {
  const response = await fetch("/api/assistant" + path, {
    method: "POST", signal,
    ...(audio ? { headers: { "Content-Type": "audio/wav" }, body: audio } : {}),
  });
  if (!response.ok) throw new Error((await response.json()).detail || "语音请求失败。");
  return response;
}

const mouthFrameSeconds = 0.05;

function wavMouthLevels(bytes: ArrayBuffer): number[] {
  const wav = new DataView(bytes);
  if (wav.byteLength < 44 || wav.getUint32(0) !== 0x52494646 || wav.getUint32(8) !== 0x57415645) return [];
  let channels = 0, rate = 0, dataStart = 0, dataEnd = 0;
  for (let at = 12; at + 8 <= wav.byteLength;) {
    const type = wav.getUint32(at), size = wav.getUint32(at + 4, true), start = at + 8;
    if (type !== 0x64617461 && start + size > wav.byteLength) return [];
    if (type === 0x666d7420 && size >= 16) {
      if (wav.getUint16(start, true) !== 1 || wav.getUint16(start + 14, true) !== 16) return [];
      channels = wav.getUint16(start + 2, true);
      rate = wav.getUint32(start + 4, true);
    } else if (type === 0x64617461) {
      dataStart = start;
      dataEnd = size ? Math.min(start + size, wav.byteLength) : wav.byteLength;
      break;
    }
    at = start + size + (size % 2);
  }
  if (!channels || !rate || !dataStart) return [];
  const step = 2 * channels;
  const frameBytes = Math.max(1, Math.round(rate * mouthFrameSeconds)) * step;
  const levels: number[] = [];
  for (let frame = dataStart; frame < dataEnd; frame += frameBytes) {
    let sum = 0, count = 0;
    for (let sample = frame; sample + 1 < Math.min(dataEnd, frame + frameBytes); sample += step) {
      const value = wav.getInt16(sample, true) / 32768;
      sum += value * value;
      count++;
    }
    levels.push(count ? Math.min(1, Math.max(0, (Math.sqrt(sum / count) - 0.003) * 8)) : 0);
  }
  return levels;
}

export function useAssistantVoice(sessionId: string | undefined, onText: (text: string) => void, animatePlayback = false) {
  const [state, setState] = useState<"idle" | "opening" | "recording" | "recognizing" | "preparing" | "speaking">("idle");
  const [messageId, setMessageId] = useState(""), [error, setError] = useState("");
  const operation = useRef<AbortController | null>(null);
  const recorder = useRef<MediaRecorder | null>(null);
  const playback = useRef<{ audio: HTMLAudioElement; url: string; levels: number[] } | null>(null);
  const mouthLevel = () => {
    const current = playback.current;
    if (!current || current.audio.paused || current.audio.ended) return 0;
    return current.levels[Math.floor(current.audio.currentTime / mouthFrameSeconds)] ?? 0;
  };
  const playbackProgress = () => {
    const audio = playback.current?.audio;
    return audio && Number.isFinite(audio.duration) && audio.duration > 0
      ? audio.currentTime / audio.duration : 0;
  };
  const clearAudio = () => {
    if (!playback.current) return;
    playback.current.audio.pause();
    URL.revokeObjectURL(playback.current.url);
    playback.current = null;
  };
  const cleanup = () => {
    operation.current?.abort();
    if (recorder.current) {
      if (recorder.current.state === "recording") recorder.current.stop();
      recorder.current.stream.getTracks().forEach(track => track.stop());
      recorder.current = null;
    }
    clearAudio();
  };
  useEffect(() => {
    setState("idle");
    setError("");
    return cleanup;
  }, [sessionId]);
  const begin = () => {
    cleanup();
    setError("");
    const controller = new AbortController();
    operation.current = controller;
    return controller;
  };
  const failed = (err: unknown, controller: AbortController) => {
    if (!controller.signal.aborted) {
      setError(err instanceof Error ? err.message : "语音请求失败。");
      setState("idle");
    }
  };
  function stop() {
    cleanup();
    setState("idle");
  }
  async function record(handsFree?: (text: string) => void) {
    if (state === "recording") {
      recorder.current?.stop();
      return;
    }
    const controller = begin();
    setState("opening");
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: true, noiseSuppression: true } });
      if (controller.signal.aborted) {
        stream.getTracks().forEach(track => track.stop());
        return;
      }
      let audioRecorder: MediaRecorder;
      try { audioRecorder = new MediaRecorder(stream); }
      catch (err) { stream.getTracks().forEach(track => track.stop()); throw err; }
      const chunks: Blob[] = [];
      recorder.current = audioRecorder;
      let context: AudioContext | undefined;
      let timer = 0;
      let speechMs = 0;
      const release = () => {
        window.clearInterval(timer);
        if (context && context.state !== "closed") void context.close().catch(() => {});
        stream.getTracks().forEach(track => track.stop());
      };
      const limit = window.setTimeout(() => {
        if (audioRecorder.state === "recording") audioRecorder.stop();
      }, handsFree ? 30000 : 60000);
      audioRecorder.ondataavailable = event => chunks.push(event.data);
      audioRecorder.onstop = async () => {
        window.clearTimeout(limit);
        release();
        if (controller.signal.aborted) return;
        if (handsFree && speechMs < 160) {
          failed(new Error("没有听清，点击麦克风可以继续。"), controller);
          return;
        }
        setState("recognizing");
        try {
          const data = await toWav(new Blob(chunks, { type: audioRecorder.mimeType }));
          const response = await post("/voice/transcribe", controller.signal, data);
          const result = await response.json();
          if (!controller.signal.aborted) {
            (handsFree || onText)(result.text);
            setState("idle");
          }
        } catch (err) { failed(err, controller); }
      };
      audioRecorder.onerror = () => {
        window.clearTimeout(limit);
        release();
        failed(new Error("录音中断，请重试。"), controller);
        controller.abort();
      };
      audioRecorder.start();
      if (handsFree) {
        context = new AudioContext();
        const analyser = context.createAnalyser();
        analyser.fftSize = 1024;
        context.createMediaStreamSource(stream).connect(analyser);
        await context.resume();
        if (controller.signal.aborted) { release(); return; }
        const buffer = new Float32Array(analyser.fftSize);
        let lastSound = 0;
        timer = window.setInterval(() => {
          if (audioRecorder.state !== "recording") return;
          analyser.getFloatTimeDomainData(buffer);
          const rms = Math.sqrt(buffer.reduce((sum, value) => sum + value * value, 0) / buffer.length);
          if (rms >= 0.02) {
            speechMs += 40;
            lastSound = performance.now();
          } else if (speechMs >= 160 && performance.now() - lastSound > 1000) {
            audioRecorder.stop();
          }
        }, 40);
      }
      setState("recording");
    } catch (err) {
      failed(new Error("麦克风不可用，请检查浏览器权限。"), controller);
      cleanup();
    }
  }
  async function speak(id: string) {
    if (messageId === id && (state === "speaking" || state === "preparing")) {
      cleanup();
      setState("idle");
      return;
    }
    const controller = begin();
    setState("preparing");
    setMessageId(id);
    try {
      const response = await post(`/sessions/${sessionId}/messages/${id}/speech`, controller.signal);
      const blob = await response.blob();
      const levels = animatePlayback ? wavMouthLevels(await blob.arrayBuffer()) : [];
      if (controller.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      const audio = new Audio(url);
      playback.current = { audio, url, levels };
      audio.onended = () => { clearAudio(); setState("idle"); };
      audio.onerror = () => { clearAudio(); failed(new Error("无法播放语音。"), controller); };
      await audio.play();
      if (!controller.signal.aborted) setState("speaking");
    } catch (err) {
      if (!controller.signal.aborted) clearAudio();
      failed(err, controller);
    }
  }
  return { record, speak, stop, state, messageId, error, mouthLevel, playbackProgress };
}
