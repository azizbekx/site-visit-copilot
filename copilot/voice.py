"""Voice notes: speech-to-text with Gradium.

A consultant records a short note on site ("main fuse is three times thirty-five amps"). The
recording is converted to WAV, transcribed by Gradium, shown to the consultant for a look,
and then added to the conversation as a new segment that the pipeline reads like any other.
"""
from __future__ import annotations

import json
import os
import shutil
import subprocess

import httpx

GRADIUM_URL = "https://api.gradium.ai/api/speech/asr"
MAX_AUDIO_BYTES = 25 * 1024 * 1024
MAX_SECONDS = 290  # Gradium sessions last up to 300 s


class VoiceError(RuntimeError):
    pass


def available() -> bool:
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


def transcribe(audio: bytes) -> str:
    key = os.getenv("GRADIUM_API_KEY")
    if not key:
        raise VoiceError("GRADIUM_API_KEY is not set")
    if len(audio) > MAX_AUDIO_BYTES:
        raise VoiceError("recording is larger than 25 MB")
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
