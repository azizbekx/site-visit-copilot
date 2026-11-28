"""Transcribe one audio file with Gradium.   python -m scripts.voice_check path/to/recording.webm"""
import sys
import time
from pathlib import Path

from dotenv import load_dotenv

load_dotenv(".env")

from copilot import voice  # noqa: E402

t = time.time()
print(voice.transcribe(Path(sys.argv[1]).read_bytes()))
print(f"({time.time() - t:.1f} s)")
