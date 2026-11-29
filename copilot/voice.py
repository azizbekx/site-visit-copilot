"""Voice notes and full site-visit audio transcription (Gradium STT + Gemini audio).

- On-site consultant voice notes use Gradium speech-to-text (falling back to Gemini audio if Gradium is not set).
- Full multi-speaker site-visit recordings use Gemini multimodal audio for speaker-diarized transcription
  ("Consultant:" / "Homeowner:" with timestamps), falling back to Gradium STT.
"""
from __future__ import annotations

import json
import mimetypes
import os
import shutil
import subprocess
from pathlib import Path

import httpx

GRADIUM_URL = "https://api.gradium.ai/api/speech/asr"
MAX_AUDIO_BYTES = 25 * 1024 * 1024
MAX_SECONDS = 290  # Gradium sessions last up to 300 s

AUDIO_MIME = {
    ".wav": "audio/wav",
    ".mp3": "audio/mpeg",
    ".m4a": "audio/mp4",
    ".mp4": "audio/mp4",
    ".webm": "audio/webm",
    ".ogg": "audio/ogg",
}


class VoiceError(RuntimeError):
    pass


def available() -> bool:
    return (bool(os.getenv("GRADIUM_API_KEY")) and shutil.which("ffmpeg") is not None) or bool(os.getenv("GEMINI_API_KEY"))


def gradium_available() -> bool:
    return bool(os.getenv("GRADIUM_API_KEY")) and shutil.which("ffmpeg") is not None


def to_wav(audio: bytes) -> bytes:
    """Browsers record WebM/Opus or MP4; Gradium takes WAV, PCM or Ogg Opus. Convert to 24 kHz mono WAV."""
    ffmpeg = shutil.which("ffmpeg")
    if ffmpeg is None:
        raise VoiceError("ffmpeg is not installed on the server")
    proc = subprocess.run(
        # only stdin may be read: a crafted playlist inside the upload must not open local files or URLs
        [ffmpeg, "-hide_banner", "-loglevel", "error", "-protocol_whitelist", "pipe",
         "-i", "pipe:0", "-t", str(MAX_SECONDS),
         "-ac", "1", "-ar", "24000", "-c:a", "pcm_s16le", "-f", "wav", "pipe:1"],
        input=audio, capture_output=True, timeout=60,
    )
    if proc.returncode != 0 or len(proc.stdout) < 100:
        raise VoiceError("could not read the recording: " + proc.stderr.decode(errors="replace")[:200])
    return proc.stdout


def _transcribe_gradium(audio: bytes) -> str:
    key = os.getenv("GRADIUM_API_KEY")
    if not key:
        raise VoiceError("GRADIUM_API_KEY is not set")
    wav = to_wav(audio)
    params = {"json_config": json.dumps({"language": os.getenv("GRADIUM_LANGUAGE", "en")})}
    headers = {"x-api-key": key, "Content-Type": "audio/wav"}
    parts: list[str] = []
    try:
        with httpx.stream("POST", GRADIUM_URL, params=params, content=wav, headers=headers, timeout=120) as resp:
            if resp.status_code != 200:
                resp.read()
                raise VoiceError(f"Gradium answered {resp.status_code}: {resp.text[:200]}")
            for line in resp.iter_lines():  # NDJSON: one message per line
                if not line.strip():
                    continue
                msg = json.loads(line)
                if msg.get("type") == "text":
                    parts.append(msg.get("text", ""))
                elif msg.get("type") == "error":
                    raise VoiceError(f"Gradium: {msg.get('message')}")
    except httpx.HTTPError as e:
        raise VoiceError(f"could not reach Gradium: {e}") from e
    text = " ".join(p.strip() for p in parts if p.strip())
    if not text:
        raise VoiceError("no speech recognised in the recording")
    return text


def _transcribe_gemini(audio: bytes, filename: str = "audio.wav", diarize: bool = False) -> str:
    from google.genai import types
    from .providers.gemini import GeminiProvider

    ext = Path(filename).suffix.lower()
    mime = AUDIO_MIME.get(ext) or mimetypes.guess_type(filename)[0] or "audio/wav"
    if not mime.startswith("audio/"):
        mime = "audio/wav"
    try:
        prov = GeminiProvider()
        prompt = (
            "Transcribe this solar/heat-pump site-visit conversation verbatim.\n"
            "Format EVERY speaker turn on its own line as:\n"
            "[MM:SS] Consultant: <exact spoken words>\n"
            "[MM:SS] Homeowner: <exact spoken words>\n"
            "If there is only one speaker, label them Consultant. "
            "Preserve all numbers, measurements, fuse ratings, and serial IDs exactly as spoken. "
            "Output ONLY the transcript lines, with no markdown or preamble."
            if diarize
            else "Transcribe this short on-site consultant voice note verbatim in plain text. "
                 "Preserve all numbers, measurements, and fuse ratings accurately. Output ONLY the spoken text."
        )
        resp = prov.client.models.generate_content(
            model=prov.model,
            contents=[prompt, types.Part.from_bytes(data=audio, mime_type=mime)],
            config=types.GenerateContentConfig(temperature=0.0),
        )
        text = (resp.text or "").strip()
    except Exception as e:
        raise VoiceError(f"Gemini audio transcription failed: {e}") from e
    if not text:
        raise VoiceError("no speech recognised in the recording")
    return text


def transcribe(audio: bytes, filename: str = "note.webm") -> str:
    if len(audio) > MAX_AUDIO_BYTES:
        raise VoiceError("recording is larger than 25 MB")
    if gradium_available():
        return _transcribe_gradium(audio)
    if os.getenv("GEMINI_API_KEY"):
        return _transcribe_gemini(audio, filename=filename, diarize=False)
    raise VoiceError("No speech-to-text provider configured (set GRADIUM_API_KEY or GEMINI_API_KEY)")


def transcribe_conversation(audio: bytes, filename: str = "visit.wav") -> tuple[str, str]:
    """Transcribe a multi-speaker site-visit recording into 'Speaker: text' lines. Returns (transcript, provider)."""
    if len(audio) > MAX_AUDIO_BYTES:
        raise VoiceError("recording is larger than 25 MB")
    if os.getenv("GEMINI_API_KEY"):
        return _transcribe_gemini(audio, filename=filename, diarize=True), "gemini"
    if gradium_available():
        text = _transcribe_gradium(audio)
        return f"Consultant: {text}", "gradium"
    raise VoiceError("No audio transcription provider configured (set GEMINI_API_KEY or GRADIUM_API_KEY)")
