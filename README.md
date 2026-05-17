# 🎹 Toccata

**Toccata** is a lightweight background keyboard instrument that advances through a musical score one note at a time with every keypress. Load any piano piece, press any key at your own rhythm, and let the music follow your touch.

---

## Requirements

### Python package

```bash
pip install keyboard pyfluidsynth pretty_midi basic-pitch
```

***Note: It's pyfluidsynth, not fluidsynth. The names of the two packages are quite similar, so be careful not to confuse them.***

### Sound font

The resources utilized in this project are sourced from [this](https://github.com/draconian9908/RadialSynth).

---

## Usage

### 1. Quick Start

If you already have a score JSON file:

```bash
python toccata.py
```

Press any key to advance one note/chord. Press `ESC` to quit.

---

### 2. Transcribe a new piece

#### Step 1 -- Convert audio to MIDI using Basic Pitch

Use the On-line tool at [Basic Pitch](https://basicpitch.spotify.com/) and save the `.mid` file to `midis/`

#### Step 2 -- Run the transcription pipeline

```bash
python transcription.py
```

Output is written to `scores/your_piece.json` with embedded BPM.

---

### 3. Score JSON format

```json
{
  "bpm": 95.0,
  "score": [
    {"notes": ["F#4"],        "duration": 2.0,  "velocity": 85},
    {"notes": ["A4"],         "duration": 0.938,"velocity": 82},
    {"notes": ["C#5", "F#4"],"duration": 4.25, "velocity": 79},
    {"notes": ["R"],          "duration": 4.25, "type": "phrase_break"},
    {"notes": ["E4"],         "duration": 1.5,  "velocity": 88}
  ]
}
```

- `notes` — list of note names; `["R"]` is a rest
- `duration` — length in beats (1.0 = one quarter note at the file's BPM)
- `velocity` — MIDI velocity 1–127; preserved from the original performance
- `type: "phrase_break"` — structural pause; skipped automatically during playback

---

## Configuration Reference



## How it works

```
Audio file (WAV / MP3)
        │
        ▼
  Basic Pitch (Spotify)
  neural AMT model → MIDI
        │
        ▼
  analysis_midi.py
  ├─ filter_noise          (dynamic velocity floor by pitch register)
  ├─ remove_decay_ghosts   (cluster-anchor OR-condition ghost removal)
  ├─ merge_same_pitch      (MIDI-level fragment fusion before quantization)
  ├─ separate_voices       (treble / bass split by pitch)
  ├─ quantize_to_grid      (snap to rhythmic grid)
  ├─ group_into_chords     (tolerance-window chord clustering)
  ├─ insert_rests          (quantized rest detection)
  └─ normalize_score       (merge duplicates, classify rests, filter shorts)
        │
        ▼
  score.json  {"bpm": x, "score": [...]}
        │
        ▼
  toccata.py
  ├─ global keyboard hook  (runs in background, no focus required)
  ├─ phrase_break skip      (auto-advance over structural pauses)
  ├─ _play_note             (noteon + timer-based noteoff with release tail)
  ├─ active timer tracking  (prevents same-pitch noteoff collision)
  └─ FluidSynth engine      (SF2 synthesis, real ADSR envelopes)
        │
        ▼
  🎹  keypress → note
```

---

