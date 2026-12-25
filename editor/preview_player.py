import argparse
import json
import os
import pathlib
import platform
import sys
import time


PROJECT_ROOT = pathlib.Path(__file__).resolve().parents[1]
DLL_DIR = PROJECT_ROOT / "native" / "fluidsynth" / "bin"

system = platform.system()
if system == "Windows":
    DLL_DIR = PROJECT_ROOT / "native" / "windows" / "fluidsynth" / "bin"
elif system == "Linux":
    DLL_DIR = PROJECT_ROOT / "native" / "linux" / "fluidsynth" / "lib"
else:
    raise RuntimeError(f"Unsupported platform: {system}")

if DLL_DIR.is_dir():
    os.environ["PATH"] = str(DLL_DIR) + os.pathsep + os.environ.get("PATH", "")
    if hasattr(os, "add_dll_directory"):
        os.add_dll_directory(str(DLL_DIR))

import fluidsynth


NATURAL_TO_SEMITONE = {"C": 0, "D": 2, "E": 4, "F": 5, "G": 7, "A": 9, "B": 11}


def note_to_midi(name: str) -> int | None:
    if not name or name == "R":
        return None
    letter = name[0].upper()
    if letter not in NATURAL_TO_SEMITONE:
        return None

    index = 1
    accidental = 0
    while index < len(name) and name[index] in ("#", "b"):
        accidental += 1 if name[index] == "#" else -1
        index += 1

    try:
        octave = int(name[index:])
    except ValueError:
        return None

    return 12 * (octave + 1) + NATURAL_TO_SEMITONE[letter] + accidental


def load_score(path: pathlib.Path) -> tuple[float, list[dict]]:
    with path.open("r", encoding="utf-8") as handle:
        data = json.load(handle)
    if isinstance(data, dict):
        return float(data.get("bpm", 120.0)), data.get("score", [])
    return 120.0, data


def start_synth(gain: float, sf2_path: pathlib.Path) -> fluidsynth.Synth:
    synth = fluidsynth.Synth(gain=gain, samplerate=44100)
    # 和主播放器一致：避免默认 64 帧缓冲把 PipeWire quantum 拉低导致 xrun
    synth.setting("audio.period-size", 512)
    synth.setting("audio.periods", 3)

    system = platform.system()
    if system == "Windows":
        drivers = ("dsound",)
    elif system == "Darwin":
        drivers = ("coreaudio",)
    else:
        drivers = ("alsa", "pipewire", "pulseaudio", "jack")

    last_error = None
    for driver in drivers:
        try:
            synth.start(driver=driver)
            break
        except Exception as error:
            last_error = error
    else:
        raise RuntimeError(f"FluidSynth cannot open audio device: {last_error}")

    sfid = synth.sfload(str(sf2_path))
    if sfid == -1:
        raise FileNotFoundError(f"SF2 load failed: {sf2_path}")

    # 自动找第一个可用预设：很多 SF2（例如 Arianna's Violin）的预设不在 bank 0 / preset 0
    chosen = None
    for bank in range(0, 129):
        for preset in range(0, 129):
            try:
                name = synth.sfpreset_name(sfid, bank, preset)
            except Exception:
                continue
            if name:
                chosen = (bank, preset, name)
                break
        if chosen:
            break
    if chosen is None:
        raise RuntimeError(f"SoundFont 里找不到任何预设: {sf2_path}")
    bank, preset, name = chosen
    result = synth.program_select(0, sfid, bank, preset)
    if result == -1:
        raise RuntimeError(f"program_select failed: bank={bank} preset={preset}")
    print(f"[preview] preset: bank={bank} preset={preset} {name}", flush=True)

    # 与主播放器一致的混响设置
    try:
        import tomllib
        with open(PROJECT_ROOT / "config.toml", "rb") as handle:
            player = tomllib.load(handle).get("player", {})
        level = max(0.0, min(1.0, float(player.get("reverb_level", 0.35))))
        if level > 0:
            synth.set_reverb(
                float(player.get("reverb_roomsize", 0.65)),
                float(player.get("reverb_damping", 0.35)),
                float(player.get("reverb_width", 0.8)),
                level,
            )
            print(f"[preview] reverb: level={level} room={player.get('reverb_roomsize', 0.65)}", flush=True)
    except Exception as error:
        print(f"[preview] reverb skipped: {error}", flush=True)

    synth.cc(0, 64, 0)
    return synth


def play(score: list[dict], synth: fluidsynth.Synth, bpm: float, start_beat: float, release_multiplier: float) -> None:
    beat_seconds = 60.0 / max(1.0, bpm)
    cursor_beat = 0.0
    playback_clock = start_beat
    active = []

    def release_due_notes() -> None:
        nonlocal active
        now = time.monotonic()
        remaining = []
        for off_time, notes in active:
            if off_time <= now:
                for midi in notes:
                    synth.noteoff(0, midi)
            else:
                remaining.append((off_time, notes))
        active = remaining

    for event in score:
        duration = float(event.get("duration", 1.0))
        event_start = float(event.get("start", cursor_beat))
        cursor_beat = max(cursor_beat, event_start + duration)

        if event_start + duration <= start_beat:
            continue

        delay = max(0.0, event_start - playback_clock) * beat_seconds
        if delay:
            time.sleep(delay)
            playback_clock = event_start
            release_due_notes()

        playable_duration = event_start + duration - max(event_start, start_beat)
        if playable_duration <= 0:
            continue

        if event.get("type") == "phrase_break":
            continue

        names = event.get("notes", [])
        if not names or names[0] == "R":
            continue

        velocity = max(1, min(127, int(event.get("velocity", 100))))
        midi_notes = [note_to_midi(name) for name in names]
        midi_notes = [note for note in midi_notes if note is not None]
        for midi in midi_notes:
            synth.noteon(0, midi, velocity)

        note_seconds = playable_duration * beat_seconds
        off_at = time.monotonic() + note_seconds * release_multiplier
        active.append((off_at, midi_notes))

    for off_time, notes in active:
        delay = max(0.0, off_time - time.monotonic())
        if delay:
            time.sleep(delay)
        for midi in notes:
            synth.noteoff(0, midi)


def play_single_note(note_name: str, synth: fluidsynth.Synth, duration: float) -> None:
    midi = note_to_midi(note_name)
    if midi is None:
        raise ValueError(f"Invalid note: {note_name}")
    synth.noteon(0, midi, 100)
    time.sleep(max(0.05, duration))
    synth.noteoff(0, midi)


def main() -> int:
    parser = argparse.ArgumentParser(description="Preview a Toccata score with pyfluidsynth.")
    parser.add_argument("score_json", type=pathlib.Path, nargs="?")
    parser.add_argument("sf2_path", type=pathlib.Path)
    parser.add_argument("--start-beat", type=float, default=0.0)
    parser.add_argument("--bpm", type=float, default=None)
    parser.add_argument("--gain", type=float, default=0.8)
    parser.add_argument("--release-multiplier", type=float, default=1.5)
    parser.add_argument("--single-note", type=str, default=None)
    parser.add_argument("--duration", type=float, default=0.55)
    args = parser.parse_args()

    synth = start_synth(args.gain, args.sf2_path)
    try:
        if args.single_note:
            play_single_note(args.single_note, synth, args.duration)
        else:
            if args.score_json is None:
                raise ValueError("score_json is required unless --single-note is used")
            detected_bpm, score = load_score(args.score_json)
            bpm = args.bpm if args.bpm is not None else detected_bpm
            play(score, synth, bpm, max(0.0, args.start_beat), args.release_multiplier)
    finally:
        synth.delete()
    return 0


if __name__ == "__main__":
    sys.exit(main())
