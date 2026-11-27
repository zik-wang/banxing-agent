"""Inspect or split a local file into bounded mono PCM segments."""
import json
from pathlib import Path
import socket
import sys
import wave


def deny_network(*args, **kwargs):
    raise RuntimeError("Media decoding is local only")


socket.socket.connect = deny_network
socket.socket.connect_ex = deny_network
socket.create_connection = deny_network

import av


def main():
    operation, source, *options = sys.argv[1:]
    if not Path(source).is_file():
        raise ValueError("Local media file missing")
    with av.open(source) as input_file:
        audio = input_file.streams.audio[0]
        duration = (float(audio.duration * audio.time_base) if audio.duration
                    else (input_file.duration or 0) / av.time_base)
        if operation == "inspect":
            print(json.dumps({"durationSeconds": duration}))
            return

        resample = av.AudioResampler(format="s16", layout="mono", rate=16000)

        def pcm_chunks():
            for frame in input_file.decode(audio):
                for converted in resample.resample(frame):
                    yield converted.to_ndarray().tobytes()
            for converted in resample.resample(None):
                yield converted.to_ndarray().tobytes()

        def write_wav(filename, data):
            with wave.open(str(filename), "wb") as wav:
                wav.setnchannels(1)
                wav.setsampwidth(2)
                wav.setframerate(16000)
                wav.writeframes(data)

        if operation == "clip":
            target, start, end = options
            begin = 2 * round(float(start) * 16000)
            finish = 2 * round(float(end) * 16000)
            offset = 0
            clip = bytearray()
            for pcm in pcm_chunks():
                left = max(0, begin - offset)
                right = min(len(pcm), finish - offset)
                if left < right:
                    clip.extend(pcm[left:right])
                offset += len(pcm)
                if offset >= finish:
                    break
            if not clip:
                raise ValueError("Requested clip has no decoded samples")
            write_wav(Path(target), clip)
            print(json.dumps({"durationSeconds": len(clip) / 32000}))
            return

        if operation != "split":
            raise ValueError("Unknown media operation")
        target, seconds = options
        frames_per_segment = 16000 * int(seconds)
        chunk_bytes = frames_per_segment * 2
        output = Path(target)
        pending = bytearray()
        segment = 0

        def write_pcm(data):
            nonlocal segment
            if segment >= 96:
                raise ValueError("Decoded media exceeds the segment limit")
            write_wav(output / f"segment-{segment:04d}.wav", data)
            segment += 1

        for pcm in pcm_chunks():
            pending.extend(pcm)
            while len(pending) >= chunk_bytes:
                write_pcm(pending[:chunk_bytes])
                del pending[:chunk_bytes]
        if pending:
            write_pcm(pending)
        print(json.dumps({"segments": segment}))


if __name__ == "__main__":
    main()
