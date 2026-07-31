# 🎹 Toccata

[English](README_EN.md) | [简体中文](README_CN.md)

**Toccata** is an interactive music playback and visualization tool that turns musical scores into a playable, editable experience.

Instead of following a fixed playback timeline, Toccata allows you to **play through a score one note at a time with keyboard input**. It combines MIDI transcription, score processing, real-time synthesis, and a visual score editor into a single workflow.

------

## ✨ Features

### 🎹 Interactive Playback

- Advance through a score one note or chord at a time with keyboard input.
- Global keyboard hook allows playback without requiring the application to have focus.
- Real-time MIDI synthesis through **FluidSynth**.
- Automatic handling of rests and phrase breaks.
- Velocity and timing information are preserved from the source performance.
- Active notes are synchronized with the visual editor during playback.

### 🎼 Score Editor

Toccata includes a browser-based visual score editor for inspecting and editing generated scores.

- Visual piano-roll style score editing.
- Select and move individual notes.
- Scroll through the score and pitch range.
- Undo / redo support:
  - `Ctrl + Z` — Undo
  - `Ctrl + Shift + Z` — Redo
- Click the pitch axis to audition the corresponding pitch using the current instrument.
- Notes currently being played are highlighted in real time.

### 🔄 Flexible Playback Orientation

The score can be rotated to support different performance directions.

- Left-click the rotation control to rotate counter-clockwise by 90°.
- Right-click to rotate clockwise by 90°.
- Supports both horizontal and vertical playback orientations.
- Time and pitch axes automatically adapt to the current orientation.
- Zooming remains associated with the time axis regardless of orientation.

### 📍 Playhead & View Following

Two playback modes are available:

**Free Playhead**

The playhead moves through the score normally. When playback reaches the edge of the visible area, the editor automatically scrolls to keep the playhead within view.

**Fixed Playhead**

The playhead remains fixed at the starting edge of the viewport while notes move toward it.

This allows the same score to be performed using either a conventional scrolling timeline or a fixed-point reading interface.

### 🎨 Themes

The editor includes a customizable theme system with multiple visual styles.

Themes are designed to provide:

- More expressive color combinations.
- High-contrast interfaces.
- Professional music-production inspired layouts.
- More dynamic and visually distinctive alternatives to the default theme.

------

## 🧩 Requirements

### Python

Python 3.x is required.

Install the Python dependencies with:

```bash
pip install keyboard pyfluidsynth pretty_midi basic-pitch
```

> **Note:** The Python package is `pyfluidsynth`, not `fluidsynth`.
> The names are similar, but they are different packages.

### SoundFont

Toccata uses SoundFont resources from:

[RadialSynth](https://github.com/draconian9908/RadialSynth?utm_source=chatgpt.com)

You can also use other reliable musical SoundFont resources from:
[musical-artifacts](https://musical-artifacts.com/)

------

## 🚀 Usage

### 1. Play an Existing Score

If you already have a generated score JSON file:

```bash
python toccata.py
```

Press any key to advance to the next note or chord.

Press:

```text
ESC
```

to quit.

------

### 2. Transcribe a New Piece

#### Step 1 — Convert Audio to MIDI

Use ai-midi:

[ai-midi](https://ai-midi.com/)

Convert your audio file into MIDI and place the resulting `.mid` file in:

```text
midis/
```

#### Step 2 — Run the Transcription Pipeline

```bash
python transcription.py
```

The resulting score is written to:

```text
scores/your_piece.json
```

with BPM information embedded in the file.

------

## 📝 Score Format

Toccata uses a lightweight JSON representation for musical scores.

```json
{
  "bpm": 95.0,
  "score": [
    {
      "notes": ["F#4"],
      "duration": 2.0,
      "velocity": 85
    },
    {
      "notes": ["A4"],
      "duration": 0.938,
      "velocity": 82
    },
    {
      "notes": ["C#5", "F#4"],
      "duration": 4.25,
      "velocity": 79
    },
    {
      "notes": ["R"],
      "duration": 4.25,
      "type": "phrase_break"
    },
    {
      "notes": ["E4"],
      "duration": 1.5,
      "velocity": 88
    }
  ]
}
```

### Fields

| Field      | Description                                            |
| ---------- | ------------------------------------------------------ |
| `bpm`      | Tempo of the score                                     |
| `notes`    | List of note names; `["R"]` represents a rest          |
| `duration` | Duration in beats                                      |
| `velocity` | MIDI velocity, from 1 to 127                           |
| `type`     | Optional structural information such as `phrase_break` |

A duration of `1.0` represents one quarter note at the score's BPM.

`phrase_break` entries represent structural pauses and are skipped automatically during playback.

------

## 🏗️ Architecture

The current workflow can be summarized as:

```text
                    Audio File
                 WAV / MP3 / etc.
                        │
                        ▼
              ┌───────────────────┐
              │    	AI-MIDI    	  │
              │   Neural AMT      │
              └─────────┬─────────┘
                        │
                        ▼
                       MIDI
                        │
                        ▼
              ┌───────────────────┐
              │  Score Analysis   │
              │                   │
              │ • Noise filtering │
              │ • Ghost removal   │
              │ • Note merging    │
              │ • Voice separation│
              │ • Quantization    │
              │ • Chord grouping  │
              │ • Rest detection  │
              │ • Normalization   │
              └─────────┬─────────┘
                        │
                        ▼
                    score.json
                        │
             ┌──────────┴──────────┐
             │                     │
             ▼                     ▼
      ┌──────────────┐      ┌──────────────┐
      │   Toccata    │      │ Score Editor │
      │   Backend    │◄────►│   Frontend   │
      └──────┬───────┘      └──────────────┘
             │
             ▼
       Global Keyboard
             │
             ▼
        FluidSynth / SF2
             │
             ▼
          🎹 Audio
```

### Score Processing

The transcription pipeline performs several stages of processing:

```text
MIDI
 │
 ├─ filter_noise
 ├─ remove_decay_ghosts
 ├─ merge_same_pitch
 ├─ separate_voices
 ├─ quantize_to_grid
 ├─ group_into_chords
 ├─ insert_rests
 └─ normalize_score
 │
 ▼
score.json
```

The goal is to transform noisy automatic MIDI transcription into a compact score representation suitable for interactive playback.

### Playback

The playback engine handles:

- Global keyboard input.
- Score progression.
- Phrase-break skipping.
- MIDI `noteon` / `noteoff`.
- Note release tails.
- Active timer tracking.
- FluidSynth SoundFont synthesis.

------

## 🖥️ Editor

The visual editor is currently developed as a frontend application under:

```text
editor/
```

The development version can currently be launched with:

```bash
npm run dev
```

The editor is presently usable through a local browser during development.

The long-term goal is to package the editor as a **standalone desktop application** rather than requiring a browser window.

### Desktop Application

The project is evaluating **Tauri** as the desktop application framework.

Tauri is currently preferred as a potential solution because it can provide:

- A lightweight standalone application.
- Native desktop integration.
- A smaller application footprint than Electron in many configurations.
- A path toward future Linux distribution.

Desktop packaging is currently part of the project's development roadmap rather than the current default workflow.

------

## 🛠️ Development Status

Toccata is currently under active development.

### Implemented

-  Audio → MIDI transcription workflow
-  MIDI → normalized score conversion
-  JSON score format
-  Interactive keyboard playback
-  FluidSynth-based synthesis
-  Visual score editor
-  Note selection and editing
-  Undo / redo
-  Real-time playback highlighting
-  Pitch-axis audition
-  Horizontal / vertical score orientation
-  Playhead following
-  Fixed playhead mode
-  Automatic viewport scrolling
-  Customizable editor themes

### Planned

-  Tauri desktop application
-  Native Windows packaging
-  Linux packaging
-  More advanced score editing tools
-  Expanded theme system
-  Improved MIDI / score import and export
-  More configurable instruments and synthesis options

------

## 📁 Project Structure

```text
Toccata/
├── toccata.py              # Interactive playback engine
├── transcription.py        # MIDI transcription pipeline
├── editor/                 # Visual score editor
│   └── src/
│       └── editor.jsx
├── midis/                  # Source MIDI files
├── scores/                 # Generated score JSON files
└── ...
```

------

## 📄 License

License information will be added as the project approaches its first public release.
