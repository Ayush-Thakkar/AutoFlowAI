import { useEffect, useRef, useState } from "react";

export default function VoiceComposerControls({ api, onTranscript, reply }) {
  const recorder = useRef(null);
  const stream = useRef(null);
  const audio = useRef(null);
  const [recording, setRecording] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => () => {
    if (recorder.current?.state === "recording") recorder.current.stop();
    stream.current?.getTracks().forEach(track => track.stop());
    audio.current?.pause();
  }, []);

  async function toggle() {
    setError("");
    if (recording) {
      recorder.current?.stop();
      setRecording(false);
      return;
    }
    try {
      if (!navigator.mediaDevices?.getUserMedia || !window.MediaRecorder) throw new Error("Microphone recording requires a supported browser on localhost or HTTPS.");
      const media = await navigator.mediaDevices.getUserMedia({ audio: true });
      stream.current = media;
      const instance = new MediaRecorder(media);
      recorder.current = instance;
      const chunks = [];
      instance.ondataavailable = event => { if (event.data.size) chunks.push(event.data); };
      instance.onstop = async () => {
        media.getTracks().forEach(track => track.stop());
        setBusy(true);
        try {
          const form = new FormData();
          form.append("file", new Blob(chunks, { type: instance.mimeType }), "recording.webm");
          form.append("model", "whisper-1");
          const { data } = await api.post("/local-voice/transcribe", form);
          if (data.text) onTranscript(data.text);
          else setError("No speech was recognized.");
        } catch (e) { setError(e.response?.data?.message || e.message); }
        finally { setBusy(false); }
      };
      instance.start();
      setRecording(true);
    } catch (e) { setError(e.message); }
  }

  async function speak() {
    setError(""); setBusy(true);
    try {
      audio.current?.pause();
      const { data } = await api.post("/local-voice/speak", { text: reply }, { responseType: "blob" });
      const url = URL.createObjectURL(data);
      const player = new Audio(url);
      audio.current = player;
      player.onended = () => URL.revokeObjectURL(url);
      player.onerror = () => URL.revokeObjectURL(url);
      await player.play();
    } catch (e) { setError(e.message || "Could not play local speech."); }
    finally { setBusy(false); }
  }

  return <div className="assistant-examples">
    <button type="button" className="secondary-button" onClick={toggle} disabled={busy}>{recording ? "Stop recording" : busy ? "Processing…" : "🎙 Voice input"}</button>
    <button type="button" className="secondary-button" onClick={speak} disabled={busy || recording || !reply}>Read reply aloud</button>
    {error && <small role="alert">{error}</small>}
  </div>;
}
