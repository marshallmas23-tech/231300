"""Read one WAV from stdin and return its offline transcript."""

import io
import json
import sys
import wave

from vosk import KaldiRecognizer, Model, SetLogLevel

SetLogLevel(-1)
model = Model(sys.argv[1])
with wave.open(io.BytesIO(sys.stdin.buffer.read()), "rb") as audio:
    recognizer = KaldiRecognizer(model, audio.getframerate())
    phrases = []
    while chunk := audio.readframes(4000):
        if recognizer.AcceptWaveform(chunk):
            phrases.append(json.loads(recognizer.Result())["text"])
    phrases.append(json.loads(recognizer.FinalResult())["text"])
    print(" ".join(phrases).strip())
