"""单声部旋律（人声 / 独奏乐器）→ MIDI / 乐谱。

用于把 Demucs 分离出的 vocals stem（或任何单声部录音）变成可演奏的旋律线。

流程（也就是之前讨论的三层里的后两层）：
    wav → CREPE 逐帧基频 → 中值平滑 → 分段（按发声段与音高稳定度）
        → 量化到半音 → 音符事件 → MIDI

关键取舍：
  · 按「音高稳定度」分段，不按「音高变化」分段——否则颤音和滑音会被切成
    几十个半音；
  · 最短音符 60ms，太短的当毛刺丢掉（和降噪同一个道理）；
  · 力度用该段的 RMS 映射到 40~110，保留强弱对比。

用法：
    python vocal_to_midi.py build/stems/htdemucs/xxx/vocals.wav -o midis/vocal.mid
"""
from __future__ import annotations

import argparse

import numpy as np
import pretty_midi
import soundfile as sf

SR = 16000
HOP = 160          # 10ms 一帧


def load_mono(path, sr=SR):
    audio, file_sr = sf.read(path, dtype="float32", always_2d=True)
    audio = audio.mean(axis=1)
    if file_sr != sr:
        import soxr
        audio = soxr.resample(audio, file_sr, sr)
    return audio.astype(np.float32)


def estimate_f0(audio, sr=SR, hop=HOP, fmin=65.0, fmax=1000.0):
    import torch
    import torchcrepe

    tensor = torch.tensor(audio, dtype=torch.float32).unsqueeze(0)
    f0, periodicity = torchcrepe.predict(
        tensor, sr, hop_length=hop, fmin=fmin, fmax=fmax,
        model="full", batch_size=1024, device="cpu", return_periodicity=True,
    )
    return f0[0].numpy(), periodicity[0].numpy()


def hz_to_midi(f0):
    with np.errstate(divide="ignore", invalid="ignore"):
        return 69.0 + 12.0 * np.log2(f0 / 440.0)


def smooth_midi(midi, voiced, win=5):
    """只对发声帧做中值滤波：压掉颤音（5~7Hz）带来的抖动。"""
    out = midi.copy()
    half = win // 2
    for i in range(len(midi)):
        if not voiced[i]:
            continue
        lo, hi = max(0, i - half), min(len(midi), i + half + 1)
        seg = midi[lo:hi][voiced[lo:hi]]
        if len(seg):
            out[i] = float(np.median(seg))
    return out


def notes_from_frames(midi, voiced, times, rms, min_dur=0.06,
                      stability=0.7, min_frames=3):
    """按「发声段 + 音高稳定」切分音符。"""
    notes = []
    i = 0
    n = len(midi)
    while i < n:
        if not voiced[i]:
            i += 1
            continue
        j = i
        # 同一音高的稳定段
        while j + 1 < n and voiced[j + 1] and abs(midi[j + 1] - midi[i]) <= stability:
            j += 1
        if j - i + 1 >= min_frames:
            dur = times[j] - times[i] + HOP / SR
            if dur >= min_dur:
                pitch = int(np.clip(round(float(np.median(midi[i:j + 1]))), 21, 108))
                level = float(np.mean(rms[i:j + 1]))
                # RMS → 力度（对数映射，保留强弱层次）
                velocity = int(np.clip(round(40 + 70 * np.sqrt(level)), 20, 120))
                notes.append((times[i], dur, pitch, velocity))
        i = j + 1
    return notes


def to_midi(notes, path, bpm=120.0):
    pm = pretty_midi.PrettyMIDI(initial_tempo=bpm)
    inst = pretty_midi.Instrument(program=0, name="Melody")
    for start, dur, pitch, vel in notes:
        inst.notes.append(pretty_midi.Note(velocity=vel, pitch=pitch,
                                           start=float(start), end=float(start + dur)))
    pm.instruments.append(inst)
    pm.write(path)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("audio")
    ap.add_argument("-o", "--output", required=True)
    ap.add_argument("--confidence", type=float, default=0.5)
    ap.add_argument("--min-duration", type=float, default=0.06)
    ap.add_argument("--bpm", type=float, default=120.0)
    a = ap.parse_args()

    audio = load_mono(a.audio)
    print(f"[读取] {a.audio}  {len(audio)/SR:.1f}s")

    frame_rms = np.array([
        float(np.sqrt(np.mean(audio[i:i + HOP] ** 2))) if i + HOP <= len(audio) else 0.0
        for i in range(0, len(audio), HOP)
    ])

    f0, periodicity = estimate_f0(audio)
    frames = min(len(f0), len(frame_rms))
    f0, periodicity, rms = f0[:frames], periodicity[:frames], frame_rms[:frames]
    times = np.arange(frames) * HOP / SR

    voiced = periodicity > a.confidence
    midi = hz_to_midi(f0)
    midi = smooth_midi(midi, voiced)

    notes = notes_from_frames(midi, voiced, times, rms, min_dur=a.min_duration)
    to_midi(notes, a.output, bpm=a.bpm)

    if notes:
        pitches = [p for _, _, p, _ in notes]
        names = [pretty_midi.note_number_to_name(p) for p in pitches]
        print(f"[完成] {len(notes)} 个音符 → {a.output}")
        print(f"  音域 {min(pitches)}~{max(pitches)}  前 20 个: {' '.join(names[:20])}")
    else:
        print("[完成] 没有检测到音符（可能不是单声部人声）")


if __name__ == "__main__":
    main()
