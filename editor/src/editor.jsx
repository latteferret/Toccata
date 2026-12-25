import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from "react";
import { evaluateSource, isCovered } from "./sourceModel.js";
import { translate } from "./i18n.js";

const LanguageContext = createContext("zh");

function useI18n() {
  const language = useContext(LanguageContext);
  const t = useCallback((text, vars) => translate(language, text, vars), [language]);
  return { language, t };
}

const PITCH_MIN = 36;
const PITCH_MAX = 96;
const PITCH_COUNT = PITCH_MAX - PITCH_MIN + 1;
const ROW_H = 14;
const BASE_BEAT_W = 80;
const HEADER_H = 44;
const KEY_W = 56;
const SUBDIVISIONS = 4;
const MIN_ZOOM = 0.25;
const MAX_ZOOM = 5;

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];
const NATURAL_TO_SEMITONE = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };
const BLACK_KEYS = new Set([1, 3, 6, 8, 10]);

const DEMO_SCORE = {
  bpm: 92,
  score: [
    { notes: ["E4"], duration: 0.5, velocity: 85 },
    { notes: ["D4"], duration: 0.5, velocity: 78 },
    { notes: ["C4", "E4", "G4"], duration: 1, velocity: 95 },
    { notes: ["R"], duration: 0.5 },
    { notes: ["G4"], duration: 0.5, velocity: 80 },
    { notes: ["A4"], duration: 0.5, velocity: 82 },
    { notes: ["G4"], duration: 0.25, velocity: 75 },
    { notes: ["F4"], duration: 0.25, velocity: 72 },
    { notes: ["E4", "G4", "C5"], duration: 1, velocity: 98 },
  ],
};

const C = {
  bg: "#0f1117",
  surface: "#171b24",
  panel: "#111620",
  grid: "#1e2330",
  gridBeat: "#252d3e",
  gridBar: "#2e3a52",
  keyWhite: "#dfe6f3",
  keyBlack: "#151923",
  keyLabel: "#70809f",
  text: "#c8d4f0",
  textDim: "#69748d",
  accent: "#f0a832",
  noteFill: "#f0a832",
  noteStroke: "#c8841a",
  noteSelect: "#60c8ff",
  danger: "#ff6b6b",
  play: "#7ee787",
  selection: "rgba(96, 200, 255, 0.24)",
  live: "#ff5fd2",
};

const THEME_PRESETS = {
  amber: {
    name: "Obsidian Amber",
    bg: "#0f1117",
    surface: "#171b24",
    panel: "#111620",
    grid: "#1e2330",
    gridBeat: "#252d3e",
    gridBar: "#2e3a52",
    keyWhite: "#dfe6f3",
    keyBlack: "#151923",
    keyLabel: "#70809f",
    text: "#c8d4f0",
    textDim: "#69748d",
    accent: "#f0a832",
    noteFill: "#f0a832",
    noteStroke: "#c8841a",
    noteSelect: "#60c8ff",
    danger: "#ff6b6b",
    play: "#7ee787",
    selection: "rgba(96, 200, 255, 0.24)",
    live: "#ff5fd2",
  },
  aurora: {
    name: "Aurora Pulse",
    bg: "#101214",
    surface: "#18201f",
    panel: "#101918",
    grid: "#25302e",
    gridBeat: "#33413b",
    gridBar: "#526358",
    keyWhite: "#e7efe6",
    keyBlack: "#101918",
    keyLabel: "#7c948d",
    text: "#d4eadc",
    textDim: "#7c918b",
    accent: "#ffcf5a",
    noteFill: "#43d39e",
    noteStroke: "#249469",
    noteSelect: "#ff6f91",
    danger: "#ff6b6b",
    play: "#9cff6e",
    selection: "rgba(255, 111, 145, 0.22)",
    live: "#75f5ff",
  },
  lacquer: {
    name: "Lacquer Neon",
    bg: "#130f14",
    surface: "#211820",
    panel: "#181119",
    grid: "#332331",
    gridBeat: "#4a3042",
    gridBar: "#70505d",
    keyWhite: "#f1e6ef",
    keyBlack: "#1a1118",
    keyLabel: "#a17a91",
    text: "#f2ddec",
    textDim: "#9c788e",
    accent: "#ff4d6d",
    noteFill: "#ffd166",
    noteStroke: "#d09125",
    noteSelect: "#4cc9f0",
    danger: "#ff6b6b",
    play: "#80ffdb",
    selection: "rgba(76, 201, 240, 0.23)",
    live: "#c77dff",
  },
  cobalt: {
    name: "Cobalt Signal",
    bg: "#0d1113",
    surface: "#151d25",
    panel: "#10171d",
    grid: "#22303a",
    gridBeat: "#314450",
    gridBar: "#547078",
    keyWhite: "#e4edf0",
    keyBlack: "#111920",
    keyLabel: "#78909a",
    text: "#d5e7ef",
    textDim: "#77909b",
    accent: "#ffb703",
    noteFill: "#00b4d8",
    noteStroke: "#027895",
    noteSelect: "#fb5607",
    danger: "#ef476f",
    play: "#06d6a0",
    selection: "rgba(251, 86, 7, 0.23)",
    live: "#f15bb5",
  },
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function pitchToName(pitch) {
  const octave = Math.floor(pitch / 12) - 1;
  return `${NOTE_NAMES[((pitch % 12) + 12) % 12]}${octave}`;
}

const NOTE_PALETTE = [
  "#f28b6b", "#f2b66b", "#e6d06b", "#a8d86b",
  "#6bd88f", "#6bd8c8", "#6bbde6", "#6b8fe6",
  "#9a7be6", "#c67be6", "#e67bc4", "#e67b8b",
];

function noteColor(midi) {
  return NOTE_PALETTE[((midi % 12) + 12) % 12];
}

function isBlackKey(pitch) {
  return BLACK_KEYS.has(((pitch % 12) + 12) % 12);
}

function noteNameToMidi(name) {
  if (!name || name === "R") return null;
  const match = String(name).trim().match(/^([A-Ga-g])([#b]*)(-?\d+)$/);
  if (!match) return null;
  const [, rawLetter, accidentals, rawOctave] = match;
  let semitone = NATURAL_TO_SEMITONE[rawLetter.toUpperCase()];
  for (const accidental of accidentals) semitone += accidental === "#" ? 1 : -1;
  return 12 * (Number(rawOctave) + 1) + semitone;
}

function scoreToNotes(score) {
  let beat = 0;
  const notes = [];
  let id = 1;

  for (const event of score ?? []) {
    const duration = Number(event.duration ?? 1);
    const start = Number.isFinite(Number(event.start)) ? Number(event.start) : beat;
    const names = Array.isArray(event.notes) ? event.notes : [];
    const perDurations = Array.isArray(event.durations) ? event.durations : [];
    const perVelocities = Array.isArray(event.velocities) ? event.velocities : [];
    if (names[0] !== "R") {
      names.forEach((name, index) => {
        const midi = noteNameToMidi(name);
        if (midi !== null && midi >= PITCH_MIN && midi <= PITCH_MAX) {
          notes.push({
            id: id++,
            name,
            midi,
            start,
            duration: Number.isFinite(Number(perDurations[index]))
              ? Number(perDurations[index])
              : duration,
            velocity: clamp(
              Number(Number.isFinite(Number(perVelocities[index]))
                ? perVelocities[index]
                : event.velocity ?? 80),
              1, 127,
            ),
            roll: Boolean(event.roll),
          });
        }
      });
    }
    beat = Math.max(beat, start + duration);
  }

  return notes;
}

function notesToScore(notes) {
  if (!notes.length) return [];
  const snap = 1 / SUBDIVISIONS;
  const rounded = notes
    .map((note) => ({
      ...note,
      start: Math.round(note.start / snap) * snap,
      duration: Math.max(snap, Math.round(note.duration / snap) * snap),
    }))
    .sort((a, b) => a.start - b.start || a.midi - b.midi);

  const groups = [];
  for (const note of rounded) {
    const previous = groups.at(-1);
    if (previous && Math.abs(previous.start - note.start) < 0.0001) {
      previous.notes.push(note);
    } else {
      groups.push({ start: note.start, notes: [note] });
    }
  }

  const events = [];
  for (const group of groups) {
    const sorted = group.notes.slice().sort((a, b) => noteNameToMidi(a.name) - noteNameToMidi(b.name));
    const durations = sorted.map((note) => Math.max(snap, roundBeat(note.duration)));
    const velocities = sorted.map((note) => Math.round(clamp(Number(note.velocity ?? 80), 1, 127)));
    const duration = Math.max(...durations);
    const velocity = Math.round(
      velocities.reduce((sum, value) => sum + value, 0) / Math.max(1, velocities.length),
    );
    const entry = {
      notes: sorted.map((note) => note.name),
      start: roundBeat(group.start),
      duration: roundBeat(duration),
      velocity,
    };
    if (new Set(durations).size > 1) entry.durations = durations;
    if (new Set(velocities).size > 1) entry.velocities = velocities;
    if (sorted.some((note) => note.roll)) entry.roll = true;
    events.push(entry);
  }
  return events;
}

function roundBeat(value) {
  return Math.round(value * 1000) / 1000;
}

function getScoreDuration(score) {
  let cursor = 0;
  for (const event of score ?? []) {
    const start = Number.isFinite(Number(event.start)) ? Number(event.start) : cursor;
    cursor = Math.max(cursor, start + Number(event.duration ?? 1));
  }
  return cursor;
}

function rangeIntersects(note, start, end) {
  return note.start < end && note.start + note.duration > start;
}

function PianoKeys({ onPitchDown }) {
  return (
    <div style={{ width: KEY_W, height: PITCH_COUNT * ROW_H, overflow: "hidden", background: C.surface }}>
      <div>
        {Array.from({ length: PITCH_COUNT }, (_, index) => {
          const pitch = PITCH_MAX - index;
          const black = isBlackKey(pitch);
          const octaveMark = pitch % 12 === 0;
          return (
            <div
              key={pitch}
              onMouseDown={(event) => {
                if (event.button === 0) {
                  event.stopPropagation();
                  onPitchDown?.(pitch);
                }
              }}
              style={{
                height: ROW_H,
                display: "flex",
                alignItems: "center",
                justifyContent: "flex-end",
                paddingRight: 5,
                background: black ? C.keyBlack : "transparent",
                borderBottom: `1px solid ${octaveMark ? C.gridBeat : C.grid}`,
                cursor: "pointer",
              }}
            >
              {octaveMark && (
                <span style={{ color: C.keyLabel, fontFamily: "monospace", fontSize: 9 }}>
                  {pitchToName(pitch)}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function BeatHeader({
  totalBeats,
  beatW,
  selectionRange,
  playheadBeat,
  onWheel,
  onPointerDown,
}) {
  const bars = Math.ceil(totalBeats / 4);
  const width = totalBeats * beatW;
  const playheadX = playheadBeat * beatW;
  const selectionLeft = selectionRange ? Math.min(selectionRange.start, selectionRange.end) * beatW : 0;
  const selectionWidth = selectionRange ? Math.abs(selectionRange.end - selectionRange.start) * beatW : 0;

  return (
    <div
      onWheel={(event) => {
        onWheel(event);
        event.stopPropagation();
      }}
      onMouseDown={(event) => {
        onPointerDown(event);
        event.stopPropagation();
      }}
      style={{
        height: HEADER_H,
        position: "relative",
        overflow: "hidden",
        background: C.surface,
        borderBottom: `1px solid ${C.grid}`,
        borderLeft: `1px solid ${C.grid}`,
        cursor: "ew-resize",
      }}
    >
      <div
        style={{
          position: "absolute",
          inset: "0 auto auto 0",
          width,
          height: HEADER_H,
        }}
      >
        <div style={{ height: 12, borderBottom: `1px solid ${C.gridBeat}`, background: C.panel }} />
        {Array.from({ length: bars }, (_, bar) => (
          <div
            key={bar}
            style={{
              position: "absolute",
              left: bar * 4 * beatW,
              top: 12,
              width: 4 * beatW,
              height: HEADER_H - 12,
              borderLeft: `1px solid ${C.gridBar}`,
            }}
          >
            <span style={{ color: C.accent, fontFamily: "monospace", fontSize: 10, paddingLeft: 6 }}>
              {bar + 1}
            </span>
          </div>
        ))}
        {Array.from({ length: Math.ceil(totalBeats) + 1 }, (_, beat) => (
          <div
            key={beat}
            style={{
              position: "absolute",
              left: beat * beatW,
              top: beat % 4 === 0 ? 12 : 25,
              width: 1,
              height: beat % 4 === 0 ? HEADER_H - 12 : HEADER_H - 25,
              background: beat % 4 === 0 ? C.gridBar : C.gridBeat,
            }}
          />
        ))}
      </div>
      {selectionRange && selectionWidth > 1 && (
        <div
          style={{
            position: "absolute",
            left: selectionLeft,
            top: 0,
            width: selectionWidth,
            height: HEADER_H,
            background: C.selection,
            borderLeft: `1px solid ${C.noteSelect}`,
            borderRight: `1px solid ${C.noteSelect}`,
            pointerEvents: "none",
          }}
        />
      )}
      <div
        style={{
          position: "absolute",
          left: playheadX,
          top: 0,
          width: 2,
          height: HEADER_H,
          background: C.play,
          boxShadow: "0 0 0 3px rgba(126, 231, 135, 0.14)",
          pointerEvents: "none",
        }}
      />
    </div>
  );
}

function GridCanvas({ totalBeats, beatW, width, height }) {
  const canvasRef = useRef(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d");
    ctx.clearRect(0, 0, width, height);

    for (let index = 0; index < PITCH_COUNT; index += 1) {
      const pitch = PITCH_MAX - index;
      const y = index * ROW_H;
      if (isBlackKey(pitch)) {
        ctx.fillStyle = "#131722";
        ctx.fillRect(0, y, width, ROW_H);
      }
      ctx.strokeStyle = pitch % 12 === 0 ? C.gridBeat : C.grid;
      ctx.lineWidth = pitch % 12 === 0 ? 1 : 0.5;
      ctx.beginPath();
      ctx.moveTo(0, y + ROW_H);
      ctx.lineTo(width, y + ROW_H);
      ctx.stroke();
    }

    const subdivision = beatW / SUBDIVISIONS;
    for (let step = 0; step <= totalBeats * SUBDIVISIONS; step += 1) {
      const beat = step / SUBDIVISIONS;
      const x = step * subdivision;
      const whole = step % SUBDIVISIONS === 0;
      const bar = whole && beat % 4 === 0;
      ctx.strokeStyle = bar ? C.gridBar : whole ? C.gridBeat : "#191e2a";
      ctx.lineWidth = bar ? 1.5 : 0.5;
      ctx.beginPath();
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
      ctx.stroke();
    }
  }, [beatW, height, totalBeats, width]);

  return <canvas ref={canvasRef} width={width} height={height} style={{ position: "absolute", inset: 0 }} />;
}

export default function ToccataEditor() {
  const [notes, setNotes] = useState(() => scoreToNotes(DEMO_SCORE.score));
  const [selected, setSelected] = useState(new Set());
  const [tool, setTool] = useState("select");
  const [bpm, setBpm] = useState(DEMO_SCORE.bpm);
  const [zoom, setZoom] = useState(1);
  const [dragging, setDragging] = useState(null);
  const [hover, setHover] = useState(null);
  const [playheadBeat, setPlayheadBeat] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [playStatus, setPlayStatus] = useState("");
  const [selectionRange, setSelectionRange] = useState(null);
  const [contextMenu, setContextMenu] = useState(null);
  const [showExport, setShowExport] = useState(false);
  const [exportText, setExportText] = useState("");
  const [importText, setImportText] = useState("");
  const [showImport, setShowImport] = useState(false);
  const [scoreFiles, setScoreFiles] = useState([]);
  const [fontFiles, setFontFiles] = useState([]);
  const [selectedScorePath, setSelectedScorePath] = useState("");
  const [selectedFontPath, setSelectedFontPath] = useState("");
  const [activeView, setActiveView] = useState("home");
  const [configData, setConfigData] = useState(null);
  const [configStatus, setConfigStatus] = useState("");
  const [transcribeLog, setTranscribeLog] = useState("");
  const [livePlayback, setLivePlayback] = useState(null);
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [rotation, setRotation] = useState(0);
  const [playheadFixed, setPlayheadFixed] = useState(false);
  const [themeName, setThemeName] = useState("amber");
  const [language, setLanguage] = useState(() => {
    try {
      return window.localStorage.getItem("toccata-language") || "zh";
    } catch {
      return "zh";
    }
  });
  const t = useCallback((text, vars) => translate(language, text, vars), [language]);

  useEffect(() => {
    try {
      window.localStorage.setItem("toccata-language", language);
    } catch {
      // Language preference is optional; ignore storage failures.
    }
  }, [language]);

  // ---- 解析对照（幽灵层）----
  const [compareOpen, setCompareOpen] = useState(false);
  const [sourceNotes, setSourceNotes] = useState([]);
  const [sourceError, setSourceError] = useState("");
  const [sourceMidi, setSourceMidi] = useState("");
  const [previewScore, setPreviewScore] = useState(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [highlightGhost, setHighlightGhost] = useState(null);
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [filterParams, setFilterParams] = useState({
    minVelocity: 40,
    usePitchWeightedFloor: true,
    longNoteSec: 0.5,
    longNoteVelocityRatio: 0.6,
    longNoteMinVelocity: 18,
    longNoteHardSec: 1.0,
    velocityNormalize: true,
    velocityNormalizeTarget: 80,
  });
  const [customTheme, setCustomTheme] = useState(() => ({ ...THEME_PRESETS.amber, name: "Custom" }));

  Object.assign(C, themeName === "custom" ? customTheme : THEME_PRESETS[themeName]);

  const scrollRef = useRef(null);
  const canvasAreaRef = useRef(null);
  const playbackRef = useRef({ startBeat: 0, startedAt: 0 });
  const notesRef = useRef(notes);
  const lastRotationRef = useRef(rotation);
  const playheadBeatRef = useRef(playheadBeat);
  const resumeAfterScrubRef = useRef(false);

  useEffect(() => {
    playheadBeatRef.current = playheadBeat;
  }, [playheadBeat]);

  const beatW = BASE_BEAT_W * zoom;
  const canvasH = PITCH_COUNT * ROW_H;
  const scoreDuration = useMemo(() => getScoreDuration(notesToScore(notes)), [notes]);
  // 真正用于播放结束的拍子：最后一个可演奏音符结束处，不包含画布末尾的空白 padding。
  const playbackEndBeat = useMemo(
    () => notes.reduce((end, note) => Math.max(end, note.start + note.duration), 0),
    [notes],
  );
  const totalBeats = useMemo(() => Math.max(16, Math.ceil(Math.max(scoreDuration, ...notes.map((n) => n.start + n.duration), playheadBeat) + 4)), [notes, playheadBeat, scoreDuration]);
  const canvasW = totalBeats * beatW;
  const sheetW = KEY_W + canvasW;
  const sheetH = HEADER_H + canvasH;
  const rotated = rotation === 90 || rotation === 270;
  const visualW = rotated ? sheetH : sheetW;
  const visualH = rotated ? sheetW : sheetH;
  const selectedNotes = notes.filter((note) => selected.has(note.id));

  // ---- 解析对照：原始 MIDI 的幽灵音符 ----
  const loadSourceNotes = useCallback(async (path) => {
    if (!path) {
      setSourceNotes([]);
      return;
    }
    try {
      const response = await fetch(`/api/source?path=${encodeURIComponent(path)}`);
      if (!response.ok) {
        let detail = "";
        try {
          const info = await response.json();
          detail = info?.expected ? t("（缺少 {expected}）", { expected: info.expected }) : "";
        } catch {}
        setSourceNotes([]);
        setSourceError(t("这首曲子还没有生成原始 MIDI 旁挂数据{detail}。运行 python make_sidecar.py --all 可以批量生成。", { detail }));
        return;
      }
      const data = await response.json();
      setSourceNotes(Array.isArray(data.notes) ? data.notes : []);
      setSourceMidi(data.midi ?? "");
      setSourceError("");
    } catch (error) {
      setSourceNotes([]);
      setSourceError(String(error?.message ?? error));
    }
  }, [t]);

  useEffect(() => {
    if (compareOpen) loadSourceNotes(selectedScorePath);
  }, [compareOpen, selectedScorePath, loadSourceNotes]);

  // 打开对照时/切换模式时，把当前 mode 的 Filter 段参数同步到面板滑块
  useEffect(() => {
    if (!compareOpen || !configData) return;
    const mode = configData.performance?.mode ?? "step";
    const suffix = mode === "points" ? "_points" : "";
    const f = configData[`filter${suffix}`] ?? configData.filter ?? {};
    setFilterParams({
      minVelocity: Number(f.min_velocity ?? 40),
      usePitchWeightedFloor: Boolean(f.use_pitch_weighted_floor ?? true),
      longNoteSec: Number(f.noise_long_note_sec ?? 0.5),
      longNoteVelocityRatio: Number(f.noise_long_note_velocity_ratio ?? 0.6),
      longNoteMinVelocity: Number(f.noise_long_note_min_velocity ?? 18),
      longNoteHardSec: Number(f.noise_long_note_hard_sec ?? 1.0),
      velocityNormalize: Boolean(f.velocity_normalize ?? true),
      velocityNormalizeTarget: Number(f.velocity_normalize_target ?? 80),
    });
  }, [compareOpen, configData]);

  // 参数一变就用它重算一份乐谱（350ms 防抖），对照才是"按当前参数的结果"
  useEffect(() => {
    if (!compareOpen || !sourceMidi) return undefined;
    const timer = setTimeout(async () => {
      setPreviewBusy(true);
      try {
        const response = await fetch("/api/preview/transcribe", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            midi: sourceMidi,
            overrides: {
              min_velocity: filterParams.minVelocity,
              use_pitch_weighted_floor: filterParams.usePitchWeightedFloor,
              noise_long_note_sec: filterParams.longNoteSec,
              noise_long_note_velocity_ratio: filterParams.longNoteVelocityRatio,
              noise_long_note_min_velocity: filterParams.longNoteMinVelocity,
              noise_long_note_hard_sec: filterParams.longNoteHardSec,
              velocity_normalize: filterParams.velocityNormalize,
              velocity_normalize_target: filterParams.velocityNormalizeTarget,
            },
          }),
        });
        if (response.ok) {
          const data = await response.json();
          setPreviewScore(data.score ?? []);
        }
      } catch {
        // 预览失败时保持上一份结果，不打断操作
      } finally {
        setPreviewBusy(false);
      }
    }, 350);
    return () => clearTimeout(timer);
  }, [compareOpen, sourceMidi, filterParams]);

  const beatSeconds = 60 / Math.max(1, bpm);
  const ghostNotes = useMemo(() => {
    if (!compareOpen || !sourceNotes.length) return [];
    const evaluated = evaluateSource(sourceNotes, filterParams, beatSeconds);
    // 优先用"按当前参数重算的乐谱"做基准；没有预览结果时退回当前编辑器内容
    const scored = previewScore
      ? previewScore
          .filter((event) => event.notes && event.notes[0] !== "R")
          .flatMap((event) => event.notes.map((pitch) => ({
            pitch, start: Number(event.start ?? 0), duration: Number(event.duration ?? 0),
          })))
      : notes.map((note) => ({ pitch: note.name, start: note.start, duration: note.duration }));
    return evaluated.map((note) => ({ ...note, covered: isCovered(note, scored) }));
  }, [compareOpen, sourceNotes, filterParams, previewScore, notes, beatSeconds]);

  const ghostStats = useMemo(() => {
    const missing = ghostNotes.filter((note) => !note.covered).length;
    const filtered = ghostNotes.filter((note) => !note.pass).length;
    return { total: ghostNotes.length, missing, filtered, passed: ghostNotes.length - filtered };
  }, [ghostNotes]);


  const exportedScore = useCallback(() => ({ bpm, score: notesToScore(notes) }), [bpm, notes]);

  useEffect(() => {
    notesRef.current = notes;
  }, [notes]);

  const logicalLayerStyle = useMemo(() => {
    const base = {
      position: "absolute",
      left: 0,
      top: 0,
      width: sheetW,
      height: sheetH,
      transformOrigin: "top left",
    };
    if (rotation === 90) return { ...base, transform: `translateY(${sheetW}px) rotate(-90deg)` };
    if (rotation === 180) return { ...base, transform: `translate(${sheetW}px, ${sheetH}px) rotate(180deg)` };
    if (rotation === 270) return { ...base, transform: `translateX(${sheetH}px) rotate(90deg)` };
    return base;
  }, [rotation, sheetH, sheetW]);

  const visualToLogical = useCallback((x, y) => {
    if (rotation === 90) return { x: clamp(sheetW - y, 0, sheetW), y: clamp(x, 0, sheetH) };
    if (rotation === 180) return { x: clamp(sheetW - x, 0, sheetW), y: clamp(sheetH - y, 0, sheetH) };
    if (rotation === 270) return { x: clamp(y, 0, sheetW), y: clamp(sheetH - x, 0, sheetH) };
    return { x: clamp(x, 0, sheetW), y: clamp(y, 0, sheetH) };
  }, [rotation, sheetH, sheetW]);

  const logicalToVisual = useCallback((x, y, nextSheetW = sheetW, nextSheetH = sheetH) => {
    if (rotation === 90) return { x: y, y: nextSheetW - x };
    if (rotation === 180) return { x: nextSheetW - x, y: nextSheetH - y };
    if (rotation === 270) return { x: nextSheetH - y, y: x };
    return { x, y };
  }, [rotation, sheetH, sheetW]);

  const getPlayheadVisualPosition = useCallback((beat = playheadBeat) => {
    const x = KEY_W + clamp(beat, 0, totalBeats) * beatW;
    if (rotation === 90) return { axis: "y", value: sheetW - x, startSide: "end" };
    if (rotation === 180) return { axis: "x", value: sheetW - x, startSide: "end" };
    if (rotation === 270) return { axis: "y", value: x, startSide: "start" };
    return { axis: "x", value: x, startSide: "start" };
  }, [beatW, playheadBeat, rotation, sheetW, totalBeats]);

  const alignPlayheadToStart = useCallback((beat = playheadBeat) => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    const padding = 28;
    const line = getPlayheadVisualPosition(beat);
    if (line.axis === "x") {
      const target =
        line.startSide === "start" ? line.value - padding : line.value - scroller.clientWidth + padding;
      scroller.scrollLeft = Math.max(0, target);
      return;
    }
    const target =
      line.startSide === "start" ? line.value - padding : line.value - scroller.clientHeight + padding;
    scroller.scrollTop = Math.max(0, target);
  }, [getPlayheadVisualPosition, playheadBeat]);

  const updatePlayheadScroll = useCallback((beat = playheadBeat) => {
    const scroller = scrollRef.current;
    if (!scroller) return;
    if (playheadFixed) {
      alignPlayheadToStart(beat);
      return;
    }

    const padding = 20;
    const line = getPlayheadVisualPosition(beat);
    if (line.axis === "x") {
      const min = scroller.scrollLeft + padding;
      const max = scroller.scrollLeft + scroller.clientWidth - padding;
      if (line.value < min || line.value > max) alignPlayheadToStart(beat);
      return;
    }
    const min = scroller.scrollTop + padding;
    const max = scroller.scrollTop + scroller.clientHeight - padding;
    if (line.value < min || line.value > max) alignPlayheadToStart(beat);
  }, [alignPlayheadToStart, getPlayheadVisualPosition, playheadBeat, playheadFixed]);

  // 对照面板里点"定位"：把播放线移到该音起点，并同时滚动横轴和纵轴把音高行带到视野里
  const jumpToNote = useCallback((note) => {
    const beat = clamp(Number(note?.start) || 0, 0, totalBeats);
    setPlayheadBeat(beat);
    setHighlightGhost(`${note?.midi}:${Number(note?.start).toFixed(3)}`);

    const x = KEY_W + beat * beatW;
    const y = HEADER_H + (PITCH_MAX - Number(note?.midi ?? 60)) * ROW_H;
    // 与 logicalLayerStyle 的旋转保持同一套坐标变换
    let vx = x, vy = y;
    if (rotation === 90) { vx = y; vy = sheetW - x; }
    else if (rotation === 180) { vx = sheetW - x; vy = sheetH - y; }
    else if (rotation === 270) { vx = sheetH - y; vy = x; }

    requestAnimationFrame(() => {
      const scroller = scrollRef.current;
      if (scroller) {
        scroller.scrollLeft = Math.max(0, vx - scroller.clientWidth / 2);
        scroller.scrollTop = Math.max(0, vy - scroller.clientHeight / 2);
      }
    });
  }, [beatW, rotation, sheetH, sheetW, totalBeats, HEADER_H]);

  function rotateScore(delta) {
    setRotation((current) => (current + delta + 360) % 360);
  }

  const commitHistory = useCallback((before, after) => {
    if (JSON.stringify(before) === JSON.stringify(after)) return;
    setUndoStack((current) => [...current.slice(-79), { before, after }]);
    setRedoStack([]);
  }, []);

  const replaceNotes = useCallback((updater, trackHistory = true) => {
    setNotes((current) => {
      const next = typeof updater === "function" ? updater(current) : updater;
      if (trackHistory) commitHistory(current, next);
      return next;
    });
  }, [commitHistory]);

  const undo = useCallback(() => {
    setUndoStack((current) => {
      const entry = current.at(-1);
      if (!entry) return current;
      setRedoStack((redoCurrent) => [...redoCurrent, entry]);
      setNotes(entry.before);
      setSelected(new Set());
      return current.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    setRedoStack((current) => {
      const entry = current.at(-1);
      if (!entry) return current;
      setUndoStack((undoCurrent) => [...undoCurrent, entry]);
      setNotes(entry.after);
      setSelected(new Set());
      return current.slice(0, -1);
    });
  }, []);

  useEffect(() => {
    let cancelled = false;
    async function loadProjectLists() {
      try {
        const [scoresResponse, fontsResponse] = await Promise.all([fetch("/api/scores"), fetch("/api/fonts")]);
        if (!scoresResponse.ok || !fontsResponse.ok) return;
        const scoresData = await scoresResponse.json();
        const fontsData = await fontsResponse.json();
        if (cancelled) return;
        setScoreFiles(scoresData.scores ?? []);
        setFontFiles(fontsData.fonts ?? []);
        const firstScore = scoresData.scores?.[0]?.path ?? "";
        const cleanFont =
          fontsData.fonts?.find((font) => font.name.toLowerCase().includes("clean guitar"))?.path ??
          fontsData.fonts?.[0]?.path ??
          "";
        setSelectedScorePath(firstScore);
        setSelectedFontPath(cleanFont);
        if (firstScore) {
          const scoreResponse = await fetch(`/api/score?path=${encodeURIComponent(firstScore)}`);
          if (scoreResponse.ok) {
            const scoreData = await scoreResponse.json();
            if (cancelled) return;
            const score = scoreData.score ?? scoreData;
            setBpm(Number(scoreData.bpm ?? 120));
            replaceNotes(scoreToNotes(score), false);
            setSelected(new Set());
            setPlayheadBeat(0);
          }
        }
      } catch {
        setPlayStatus(t("本地 API 未启动，播放和文件列表不可用"));
      }
    }
    loadProjectLists();
    return () => {
      cancelled = true;
    };
  }, [replaceNotes]);

  useEffect(() => {
    let cancelled = false;
    async function pollPlayback() {
      try {
        const response = await fetch("/api/playback");
        if (response.ok) {
          const data = await response.json();
          if (!cancelled) setLivePlayback(data.playback ?? null);
        }
      } catch {
        // Playback highlighting is optional; editing should remain quiet if the API is unavailable.
      }
    }
    pollPlayback();
    const timer = window.setInterval(pollPlayback, 120);
    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    async function loadConfig() {
      try {
        const response = await fetch("/api/config");
        if (!response.ok) throw new Error("config unavailable");
        const data = await response.json();
        setConfigData(data.config);
      } catch {
        setConfigStatus(t("无法读取 config.toml"));
      }
    }
    loadConfig();
  }, []);

  useEffect(() => {
    if (!isPlaying) return undefined;
    let frame = 0;
    const tick = () => {
      const elapsedSeconds = (performance.now() - playbackRef.current.startedAt) / 1000;
      const nextBeat = playbackRef.current.startBeat + elapsedSeconds / (60 / Math.max(1, bpm));
      if (nextBeat >= playbackEndBeat) {
        // 最后一个音播完：停止后端预览、播放线回到开头并暂停
        fetch("/api/preview/stop", { method: "POST" }).catch(() => {});
        setIsPlaying(false);
        setPlayheadBeat(0);
        setPlayStatus("");
        requestAnimationFrame(() => alignPlayheadToStart(0));
        return;
      }
      setPlayheadBeat(nextBeat);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [bpm, isPlaying, playbackEndBeat]);

  useEffect(() => {
    if (!isPlaying) return undefined;
    const frame = requestAnimationFrame(() => updatePlayheadScroll(playheadBeat));
    return () => cancelAnimationFrame(frame);
  }, [isPlaying, playheadBeat, rotation, updatePlayheadScroll]);

  useEffect(() => {
    const rotationChanged = lastRotationRef.current !== rotation;
    lastRotationRef.current = rotation;
    if (!rotationChanged && !playheadFixed) return undefined;
    const frame = requestAnimationFrame(() => alignPlayheadToStart(playheadBeat));
    return () => cancelAnimationFrame(frame);
  }, [alignPlayheadToStart, playheadBeat, playheadFixed, rotation]);

  useEffect(() => {
    const onKeyDown = (event) => {
      const editingText = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
      if (editingText) return;
      if ((event.ctrlKey || event.metaKey) && event.shiftKey && event.key.toLowerCase() === "z") {
        event.preventDefault();
        redo();
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "z") {
        event.preventDefault();
        undo();
      } else if (event.key === "Delete" || event.key === "Backspace") {
        deleteSelected();
      } else if (event.key.toLowerCase() === "s" && !event.ctrlKey && !event.metaKey) {
        setTool("select");
      } else if (event.key.toLowerCase() === "d" && !event.ctrlKey && !event.metaKey) {
        setTool("draw");
      } else if (event.key.toLowerCase() === "e" && !event.ctrlKey && !event.metaKey) {
        setTool("erase");
      } else if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "c") {
        copySelection();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  });

  function noteRect(note) {
    return {
      x: note.start * beatW,
      y: (PITCH_MAX - note.midi) * ROW_H,
      w: Math.max(5, note.duration * beatW - 2),
      h: ROW_H - 1,
    };
  }

  function hitTest(px, py) {
    for (let index = notes.length - 1; index >= 0; index -= 1) {
      const note = notes[index];
      const { x, y, w, h } = noteRect(note);
      if (px >= x && px <= x + w && py >= y && py <= y + h) {
        return { note, resize: px > x + w - 8 };
      }
    }
    return null;
  }

  function getCanvasPos(event) {
    const pos = getSheetPos(event);
    return {
      x: pos.x - KEY_W,
      y: pos.y - HEADER_H,
    };
  }

  function getSheetPos(event) {
    const rect = canvasAreaRef.current.getBoundingClientRect();
    return visualToLogical(event.clientX - rect.left, event.clientY - rect.top);
  }

  function getHeaderBeat(event) {
    const pos = getSheetPos(event);
    return clamp((pos.x - KEY_W) / beatW, 0, totalBeats);
  }

  function snapBeat(beat) {
    const snap = 1 / SUBDIVISIONS;
    return Math.round(beat / snap) * snap;
  }

  function snapMidi(y) {
    return clamp(PITCH_MAX - Math.floor(y / ROW_H), PITCH_MIN, PITCH_MAX);
  }

  function selectTimeRange(start, end) {
    const min = Math.min(start, end);
    const max = Math.max(start, end);
    setSelected(new Set(notes.filter((note) => rangeIntersects(note, min, max)).map((note) => note.id)));
  }

  function deleteSelected() {
    replaceNotes((current) => current.filter((note) => !selected.has(note.id)));
    setSelected(new Set());
  }

  function copySelection() {
    if (!selected.size) return;
    const copyBeat = Math.min(...selectedNotes.map((note) => note.start));
    const createdAt = Date.now();
    const duplicates = selectedNotes.map((note, index) => ({
      ...note,
      id: createdAt + index,
      start: snapBeat(note.start - copyBeat + playheadBeat),
    }));
    replaceNotes((current) => [...current, ...duplicates]);
    setSelected(new Set(duplicates.map((note) => note.id)));
  }

  function handleHeaderWheel(event) {
    const logical = getSheetPos(event);
    if (logical.y > HEADER_H || logical.x < KEY_W) return;
    event.preventDefault();
    const scroller = scrollRef.current;
    if (!scroller) return;
    const scrollerRect = scroller.getBoundingClientRect();
    const pointerX = event.clientX - scrollerRect.left;
    const pointerY = event.clientY - scrollerRect.top;
    const anchorBeat = clamp((logical.x - KEY_W) / beatW, 0, totalBeats);
    const nextZoom = clamp(zoom * (event.deltaY < 0 ? 1.12 : 1 / 1.12), MIN_ZOOM, MAX_ZOOM);
    const nextSheetW = KEY_W + totalBeats * BASE_BEAT_W * nextZoom;
    const anchorVisual = logicalToVisual(KEY_W + anchorBeat * BASE_BEAT_W * nextZoom, logical.y, nextSheetW, sheetH);
    setZoom(nextZoom);
    requestAnimationFrame(() => {
      if (!scrollRef.current) return;
      scrollRef.current.scrollLeft = Math.max(0, anchorVisual.x - pointerX);
      scrollRef.current.scrollTop = Math.max(0, anchorVisual.y - pointerY);
    });
  }

  function handleHeaderPointerDown(event) {
    if (event.button !== 0) return;
    const beat = getHeaderBeat(event);
    const logical = getSheetPos(event);
    const nearPlayhead = Math.abs(logical.x - (KEY_W + playheadBeat * beatW)) < 8;
    if (nearPlayhead) {
      if (isPlaying) {
        resumeAfterScrubRef.current = true;
        stopPreview();
      }
      setDragging({ mode: "playhead" });
      setPlayheadBeat(beat);
      return;
    }
    const snapped = snapBeat(beat);
    setSelectionRange({ start: snapped, end: snapped, active: true });
    setDragging({ mode: "range", startBeat: snapped });
    selectTimeRange(snapped, snapped);
  }

  // 双击画布/时间轴：把播放线移动到双击的时间位置；播放中则从新位置继续播放
  function handleDoubleClick(event) {
    if (event.button !== 0) return;
    const sheetPos = getSheetPos(event);
    if (sheetPos.x < KEY_W) return;             // 左侧钢琴键区不处理
    const rawBeat = clamp((sheetPos.x - KEY_W) / beatW, 0, totalBeats);
    setDragging(null);
    if (isPlaying) {
      resumeAfterScrubRef.current = false;
      startPreview(Math.min(rawBeat, playbackEndBeat));
    } else {
      setPlayheadBeat(rawBeat);
    }
  }

  function handleMouseDown(event) {
    if (event.button !== 0) return;
    setContextMenu(null);
    const sheetPos = getSheetPos(event);
    if (sheetPos.y < HEADER_H && sheetPos.x >= KEY_W) {
      handleHeaderPointerDown(event);
      return;
    }
    if (sheetPos.x < KEY_W && sheetPos.y >= HEADER_H) {
      previewPitch(snapMidi(sheetPos.y - HEADER_H));
      return;
    }
    if (sheetPos.x < KEY_W || sheetPos.y < HEADER_H) return;
    const pos = getCanvasPos(event);
    const hit = hitTest(pos.x, pos.y);
    const nearPlayhead = Math.abs(pos.x - playheadBeat * beatW) < 6;

    if (nearPlayhead && tool === "select") {
      if (isPlaying) {
        resumeAfterScrubRef.current = true;
        stopPreview();
      }
      setDragging({ mode: "playhead" });
      setPlayheadBeat(clamp(pos.x / beatW, 0, totalBeats));
      return;
    }

    if (tool === "erase") {
      if (hit) {
        replaceNotes((current) => current.filter((note) => note.id !== hit.note.id));
        setSelected((current) => {
          const next = new Set(current);
          next.delete(hit.note.id);
          return next;
        });
      }
      return;
    }

    if (tool === "draw") {
      if (!hit) {
        const beat = snapBeat(pos.x / beatW);
        const midi = snapMidi(pos.y);
        const note = {
          id: Date.now(),
          name: pitchToName(midi),
          midi,
          start: Math.max(0, beat),
          duration: 1 / SUBDIVISIONS,
          velocity: 80,
        };
        replaceNotes((current) => [...current, note]);
        setSelected(new Set([note.id]));
        setDragging({ mode: "resize", noteId: note.id, startX: pos.x, origDur: note.duration });
      }
      return;
    }

    if (hit) {
      if (event.shiftKey) {
        setSelected((current) => {
          const next = new Set(current);
          if (next.has(hit.note.id)) next.delete(hit.note.id);
          else next.add(hit.note.id);
          return next;
        });
      } else if (!selected.has(hit.note.id)) {
        setSelected(new Set([hit.note.id]));
      }
      const movingIds = new Set(selected.has(hit.note.id) ? selected : [hit.note.id]);
      setDragging({
        mode: hit.resize ? "resize" : "move",
        noteId: hit.note.id,
        startX: pos.x,
        startY: pos.y,
          origDur: hit.note.duration,
          beforeNotes: notes,
        allOrig: notes
          .filter((note) => movingIds.has(note.id))
          .map((note) => ({ id: note.id, start: note.start, midi: note.midi })),
      });
    } else {
      setDragging({
        mode: "pan",
        startClientX: event.clientX,
        startClientY: event.clientY,
        startScrollLeft: scrollRef.current?.scrollLeft ?? 0,
        startScrollTop: scrollRef.current?.scrollTop ?? 0,
        moved: false,
      });
    }
  }

  function handleMouseMove(event) {
    const pos = getCanvasPos(event);
    if (!dragging) {
      setHover(hitTest(pos.x, pos.y)?.note.id ?? null);
      return;
    }

    if (dragging.mode === "pan") {
      const dx = event.clientX - dragging.startClientX;
      const dy = event.clientY - dragging.startClientY;
      if (scrollRef.current) {
        scrollRef.current.scrollLeft = Math.max(0, dragging.startScrollLeft - dx);
        scrollRef.current.scrollTop = Math.max(0, dragging.startScrollTop - dy);
      }
      setDragging({ ...dragging, moved: dragging.moved || Math.abs(dx) + Math.abs(dy) > 4 });
      return;
    }

    if (dragging.mode === "playhead") {
      setPlayheadBeat(clamp(pos.x / beatW, 0, totalBeats));
      return;
    }

    if (dragging.mode === "range") {
      const beat = snapBeat(getHeaderBeat(event));
      setSelectionRange({ start: dragging.startBeat, end: beat, active: true });
      selectTimeRange(dragging.startBeat, beat);
      return;
    }

    const dx = pos.x - dragging.startX;
    const dy = pos.y - dragging.startY;
    const dBeats = dx / beatW;

    if (dragging.mode === "resize") {
      const duration = Math.max(1 / SUBDIVISIONS, snapBeat(dragging.origDur + dBeats));
      setNotes((current) => current.map((note) => (note.id === dragging.noteId ? { ...note, duration } : note)));
      return;
    }

    const dStart = snapBeat(dBeats);
    const dPitch = Math.round(dy / ROW_H);
    setNotes((current) =>
      current.map((note) => {
        const original = dragging.allOrig?.find((item) => item.id === note.id);
        if (!original) return note;
        const midi = clamp(original.midi - dPitch, PITCH_MIN, PITCH_MAX);
        return {
          ...note,
          start: Math.max(0, snapBeat(original.start + dStart)),
          midi,
          name: pitchToName(midi),
        };
      }),
    );
  }

  function handleMouseUp() {
    if (dragging?.beforeNotes && ["move", "resize"].includes(dragging.mode)) {
      commitHistory(dragging.beforeNotes, notesRef.current);
    }
    if (dragging?.mode === "pan" && !dragging.moved) {
      setSelected(new Set());
    }
    if (dragging?.mode === "range") {
      setSelectionRange((range) => (range ? { ...range, active: false } : null));
    }
    const wasPlayheadScrub = dragging?.mode === "playhead";
    setDragging(null);
    if (resumeAfterScrubRef.current) {
      resumeAfterScrubRef.current = false;
      if (wasPlayheadScrub) startPreview(playheadBeatRef.current);
    }
  }

  function handleContextMenu(event) {
    event.preventDefault();
    const sheetPos = getSheetPos(event);
    if (sheetPos.x < KEY_W || sheetPos.y < HEADER_H) return;
    const pos = getCanvasPos(event);
    setContextMenu({
      x: event.clientX,
      y: event.clientY,
      beat: snapBeat(pos.x / beatW),
    });
  }

  function isLiveNote(note) {
    if (!livePlayback || Date.now() / 1000 - Number(livePlayback.time ?? 0) > 1.2) return false;
    const liveNotes = new Set(livePlayback.notes ?? []);
    return Math.abs(note.start - Number(livePlayback.beat ?? -9999)) < 0.001 && liveNotes.has(note.name);
  }

  async function handleLoadScore(path) {
    const wasPlaying = isPlaying;
    setSelectedScorePath(path);
    if (!path) return;
    try {
      const response = await fetch(`/api/score?path=${encodeURIComponent(path)}`);
      if (!response.ok) throw new Error("load failed");
      const data = await response.json();
      const score = data.score ?? data;
      const nextNotes = scoreToNotes(score);
      const nextBpm = Number(data.bpm ?? 120);
      setBpm(nextBpm);
      replaceNotes(nextNotes, false);
      setSelected(new Set());
      setPlayheadBeat(0);
      setPlayStatus("");
      if (wasPlaying) {
        // 播放中换谱：旧音频停掉，从新乐谱开头继续播放
        await startPreview(0, { notes: nextNotes, bpm: nextBpm });
      }
    } catch {
      setPlayStatus(t("读取乐谱失败"));
    }
  }

  function updateConfig(section, key, value) {
    setConfigData((current) => ({
      ...current,
      [section]: {
        ...(current?.[section] ?? {}),
        [key]: value,
      },
    }));
  }

  async function saveConfig() {
    if (!configData) {
      setConfigStatus(t("配置尚未加载"));
      return false;
    }
    return persistConfig(configData, t("已保存 config.toml"));
  }

  async function persistConfig(nextConfig, message = "") {
    try {
      const response = await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: nextConfig }),
      });
      if (!response.ok) throw new Error("save failed");
      const data = await response.json();
      setConfigData(data.config);
      if (message) setConfigStatus(message);
      return true;
    } catch {
      setConfigStatus(t("保存失败"));
      return false;
    }
  }

  async function togglePerformanceMode() {
    if (!configData) {
      setConfigStatus(t("配置尚未加载"));
      return;
    }
    const current = configData.performance?.mode ?? "step";
    const nextMode = current === "points" ? "step" : "points";
    const nextConfig = {
      ...configData,
      performance: { ...(configData.performance ?? {}), mode: nextMode },
    };
    setConfigData(nextConfig);
    const ok = await persistConfig(nextConfig, nextMode === "points" ? t("已切换到积分制（已保存）") : t("已切换到步进模式（已保存）"));
    if (ok) {
      const targetPath = nextMode === "points"
        ? nextConfig.player?.score_path_points
        : nextConfig.player?.score_path;
      if (typeof targetPath === "string" && targetPath.startsWith("scores/")) {
        await handleLoadScore(targetPath.slice("scores/".length));
      }
    }
  }

  async function changePointsPerBar(value) {
    if (!configData) return;
    const next = Math.max(1, Math.round(Number(value) || 1));
    const nextConfig = {
      ...configData,
      performance: { ...(configData.performance ?? {}), points_per_bar: next },
    };
    setConfigData(nextConfig);
    await persistConfig(nextConfig, t("演奏频率: 每 {next} 键演奏 1 小节（已保存）", { next }));
  }

  async function runTranscription() {
    return runTranscriptionWithConfig(configData);
  }

  async function runTranscriptionWithConfig(baseConfig) {
    if (baseConfig) {
      const saved = await persistConfig(baseConfig, "");
      if (!saved) {
        setTranscribeLog(t("配置保存失败，无法开始解析"));
        return;
      }
    }
    setConfigStatus(t("正在运行 transcription.py ..."));
    setTranscribeLog("> python transcription.py\n");
    try {
      const response = await fetch("/api/transcribe", { method: "POST" });
      const data = await response.json().catch(() => ({}));
      const output = data.output || data.error || t("(无输出)");
      setTranscribeLog(`> python transcription.py\n${output}`);
      setConfigStatus(data.ok ? t("解析完成，乐谱已更新") : t("解析失败"));
      if (data.ok) {
        const scoresResponse = await fetch("/api/scores");
        if (scoresResponse.ok) {
          const scoreData = await scoresResponse.json();
          setScoreFiles(scoreData.scores ?? []);
        }
        const activeTrans = (baseConfig?.performance?.mode === "points"
          ? (baseConfig.transcription_points ?? baseConfig.transcription)
          : baseConfig?.transcription);
        const outPath = activeTrans?.output_path;
        if (typeof outPath === "string" && outPath.startsWith("scores/")) {
          await handleLoadScore(outPath.slice("scores/".length));
        }
      }
    } catch (error) {
      setTranscribeLog(t("解析请求失败: {message}", { message: error?.message ?? error }));
      setConfigStatus(t("解析失败"));
    }
  }

  async function applyCompareParams() {
    if (!configData) {
      setConfigStatus(t("配置尚未加载"));
      return null;
    }
    const mode = configData.performance?.mode ?? "step";
    const section = mode === "points" ? "filter_points" : "filter";
    const nextConfig = {
      ...configData,
      [section]: {
        ...(configData[section] ?? {}),
        min_velocity: filterParams.minVelocity,
        use_pitch_weighted_floor: filterParams.usePitchWeightedFloor,
        noise_long_note_sec: filterParams.longNoteSec,
        noise_long_note_velocity_ratio: filterParams.longNoteVelocityRatio,
        noise_long_note_min_velocity: filterParams.longNoteMinVelocity,
        noise_long_note_hard_sec: filterParams.longNoteHardSec,
        velocity_normalize: filterParams.velocityNormalize,
        velocity_normalize_target: filterParams.velocityNormalizeTarget,
      },
    };
    setConfigData(nextConfig);
    const ok = await persistConfig(nextConfig, t("已应用对照参数到 [{section}]（已保存）", { section }));
    return ok ? nextConfig : null;
  }

  async function transcribeWithCompareParams() {
    const nextConfig = await applyCompareParams();
    if (nextConfig) await runTranscriptionWithConfig(nextConfig);
  }

  async function stopPreview() {
    setIsPlaying(false);
    try {
      await fetch("/api/preview/stop", { method: "POST" });
    } catch {
      // The timeline can still stop locally if the dev API is unavailable.
    }
  }

  async function previewPitch(midi) {
    if (!selectedFontPath) {
      setPlayStatus(t("请选择一个 .sf2 音色"));
      return;
    }
    try {
      const response = await fetch("/api/preview/note", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ sf2Path: selectedFontPath, note: pitchToName(midi), duration: 0.55 }),
      });
      if (!response.ok) throw new Error("note preview failed");
    } catch {
      setPlayStatus(t("试听音高失败"));
    }
  }

  async function startPreview(startBeat = playheadBeat, options = {}) {
    const fontPath = options.fontPath ?? selectedFontPath;
    const scoreNotes = options.notes ?? notes;
    const scoreBpm = Number(options.bpm ?? bpm);
    if (!fontPath) {
      setPlayStatus(t("请选择一个 .sf2 音色"));
      return;
    }
    await stopPreview();
    const body = {
      score: { bpm: scoreBpm, score: notesToScore(scoreNotes) },
      sf2Path: fontPath,
      startBeat,
      bpm: scoreBpm,
    };
    try {
      const response = await fetch("/api/preview/play", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      });
      if (!response.ok) {
        const data = await response.json().catch(() => ({}));
        throw new Error(data.error ?? "play failed");
      }
      playbackRef.current = { startBeat, startedAt: performance.now() };
      setPlayheadBeat(startBeat);
      setIsPlaying(true);
      setPlayStatus(t("正在预览"));
    } catch (error) {
      setPlayStatus(t("播放失败：{message}", { message: error.message }));
    }
  }

  function handleFontChange(path) {
    setSelectedFontPath(path);
    if (isPlaying) {
      // 播放中换 SF2：立即从当前播放位置用新音色继续
      startPreview(playheadBeatRef.current, { fontPath: path });
    }
  }

  async function handleRewind() {
    if (isPlaying) await stopPreview();
    setPlayheadBeat(0);
    setPlayStatus("");
    requestAnimationFrame(() => alignPlayheadToStart(0));
  }

  async function handleNextScore() {
    if (!scoreFiles.length) return;
    const isVariant = (path) => /\.points(?:\.raw)?\.json$/i.test(path);
    const primary = scoreFiles.filter((score) => !isVariant(score.path));
    if (!primary.length) return;
    const base = selectedScorePath.replace(/\.points(?:\.raw)?\.json$/i, ".json");
    let index = primary.findIndex((score) => score.path === base);
    if (index < 0) index = primary.findIndex((score) => score.path === selectedScorePath);
    const next = primary[(index + 1) % primary.length];
    await handleLoadScore(next.path);
  }

  function handleExport() {
    setExportText(JSON.stringify(exportedScore(), null, 2));
    setShowExport(true);
  }

  function handleImport() {
    try {
      const wasPlaying = isPlaying;
      const data = JSON.parse(importText);
      const score = data.score ?? data;
      const nextNotes = scoreToNotes(score);
      const nextBpm = Number(data.bpm ?? 120);
      setBpm(nextBpm);
      replaceNotes(nextNotes, false);
      setSelected(new Set());
      setPlayheadBeat(0);
      setShowImport(false);
      setImportText("");
      if (wasPlaying) {
        startPreview(0, { notes: nextNotes, bpm: nextBpm });
      }
    } catch {
      setPlayStatus(t("JSON 格式无效"));
    }
  }

  return (
    <LanguageContext.Provider value={language}>
    <div
      className="app-shell"
      style={{
        display: "flex",
        flexDirection: "column",
        height: "100vh",
        overflow: "hidden",
        background: C.bg,
        color: C.text,
        fontFamily: "'Inter', 'Segoe UI', system-ui, sans-serif",
        userSelect: "none",
      }}
      onMouseMove={handleMouseMove}
      onMouseUp={handleMouseUp}
    >
      <div
        className="app-toolbar"
        style={{
          minHeight: 54,
          display: "flex",
          alignItems: "center",
          gap: 8,
          padding: "0 12px",
          background: C.surface,
          borderBottom: `1px solid ${C.grid}`,
          flexWrap: "wrap",
        }}
      >
        <div style={{ fontWeight: 800, color: C.accent, letterSpacing: "0.12em", marginRight: 4 }}>TOCCATA</div>
        <ToolbarButton active={activeView === "home"} onClick={() => setActiveView("home")}>Home</ToolbarButton>
        <ToolbarButton active={activeView === "editor"} onClick={() => setActiveView("editor")}>Editor</ToolbarButton>
        {configData && (
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 11, color: C.textDim, marginLeft: 2 }}>
            <span>{t("Step")}</span>
            <button
              type="button"
              role="switch"
              aria-checked={(configData.performance?.mode ?? "step") === "points"}
              title={t("切换演奏模式（自动写入 config.toml）")}
              onClick={togglePerformanceMode}
              style={{
                width: 36, height: 18, borderRadius: 9, border: "none", padding: 0, position: "relative",
                cursor: "pointer", background: (configData.performance?.mode ?? "step") === "points" ? C.accent : C.grid,
                transition: "background 120ms ease",
              }}
            >
              <span style={{
                position: "absolute", top: 2, width: 14, height: 14, borderRadius: "50%",
                background: C.bg, transition: "left 120ms ease",
                left: (configData.performance?.mode ?? "step") === "points" ? 20 : 2,
              }} />
            </button>
            <span>{t("Points")}</span>
          </label>
        )}
        {configData && (configData.performance?.mode ?? "step") === "points" && (
          <label style={{ display: "flex", alignItems: "center", gap: 4, fontSize: 11, color: C.textDim, marginLeft: 4 }}>
            <HelpLabel help="积分制下触发自动演奏一小节需要累积的积分（默认 4，相当于每按 4 次键演奏 1 小节）。">演奏频率</HelpLabel>
            <input
              type="number"
              min={1}
              max={64}
              value={configData.performance?.points_per_bar ?? 4}
              onChange={(event) => changePointsPerBar(event.target.value)}
              title={t("每按多少次键自动演奏一小节（写入 config.toml）")}
              style={{ width: 44, padding: "2px 4px", background: C.panel, border: `1px solid ${C.grid}`, borderRadius: 4, color: C.text, fontSize: 11 }}
            />
            <span>{t("键/小节")}</span>
          </label>
        )}
        <Divider />
        {activeView === "editor" && (
          <>
            <ToolbarButton active={tool === "select"} onClick={() => setTool("select")}>Select</ToolbarButton>
            <ToolbarButton active={tool === "draw"} onClick={() => setTool("draw")}>Draw</ToolbarButton>
            <ToolbarButton active={tool === "erase"} onClick={() => setTool("erase")}>Erase</ToolbarButton>
            <button onClick={undo} disabled={!undoStack.length} style={btnStyle(undoStack.length ? C.gridBeat : C.grid, undoStack.length ? C.text : C.textDim)}>{t("Undo")}</button>
            <button onClick={redo} disabled={!redoStack.length} style={btnStyle(redoStack.length ? C.gridBeat : C.grid, redoStack.length ? C.text : C.textDim)}>{t("Redo")}</button>
          </>
        )}
        <Divider />
        {activeView === "editor" && (
          <>
            <IconButton
              title={isPlaying ? "停止" : "播放"}
              onClick={() => (isPlaying ? stopPreview() : startPreview(playheadBeat))}
              background={isPlaying ? C.danger : C.play}
              color={C.bg}
            >
              {isPlaying ? <StopIcon /> : <PlayIcon />}
            </IconButton>
            <IconButton title="回到开头" onClick={handleRewind}>
              <RewindIcon />
            </IconButton>
            <IconButton title="下一首旋律" onClick={handleNextScore}>
              <NextIcon />
            </IconButton>
            <button onClick={() => startPreview(playheadBeat)} style={btnStyle(C.gridBeat, C.text)}>{t("From Line")}</button>
            <button
              onClick={() => rotateScore(90)}
              onContextMenu={(event) => {
                event.preventDefault();
                rotateScore(-90);
              }}
              title={t("Left click: counterclockwise. Right click: clockwise.")}
              style={btnStyle(C.gridBeat, C.text)}
            >
              {t("Rotate")} {rotation}°
            </button>
            <label style={{ ...labelStyle, display: "inline-flex", alignItems: "center", gap: 6, cursor: "pointer" }}>
              <input
                type="checkbox"
                checked={playheadFixed}
                onChange={(event) => {
                  setPlayheadFixed(event.target.checked);
                  requestAnimationFrame(() => alignPlayheadToStart(playheadBeat));
                }}
                style={{ accentColor: C.play }}
              />
              <HelpLabel help="勾选后播放线固定在视野中、谱面向左滚动；不勾选时播放线移动、视图跟随。">Fixed Line</HelpLabel>
            </label>
          </>
        )}
        <label style={labelStyle}><HelpLabel help="编辑器预览播放速度（BPM），只影响试听，不会改写乐谱文件。">BPM</HelpLabel></label>
        <input
          type="number"
          min={30}
          max={320}
          value={bpm}
          onChange={(event) => setBpm(Number(event.target.value))}
          style={inputStyle(58)}
        />
        <label style={labelStyle}><HelpLabel help="编辑器预览播放使用的 SoundFont 音色库。">SF2</HelpLabel></label>
        <WheelSelect
          value={selectedFontPath}
          options={fontFiles.map((font) => ({ label: font.name, value: font.path }))}
          placeholder="选择音色"
          onChange={handleFontChange}
          style={selectStyle(220)}
        />
        <label style={labelStyle}><HelpLabel help="编辑器当前打开的乐谱 JSON 文件。">Score</HelpLabel></label>
        <WheelSelect
          value={selectedScorePath}
          options={scoreFiles.map((score) => ({ label: score.name, value: score.path }))}
          placeholder="选择乐谱"
          onChange={handleLoadScore}
          style={selectStyle(220)}
        />
        <Divider />
        <label style={labelStyle}><HelpLabel help="时间轴缩放倍率，只改变横向显示宽度，不改变音符时值。">Zoom</HelpLabel></label>
        <input
          type="range"
          min={MIN_ZOOM}
          max={MAX_ZOOM}
          step={0.05}
          value={zoom}
          onChange={(event) => setZoom(Number(event.target.value))}
          style={{ width: 96, accentColor: C.accent }}
        />
        <span style={{ color: C.textDim, fontSize: 11, minWidth: 42 }}>{zoom.toFixed(2)}x</span>
        <label style={labelStyle}><HelpLabel help="编辑器的配色主题。">Theme</HelpLabel></label>
        <select
          value={themeName}
          onChange={(event) => setThemeName(event.target.value)}
          style={selectStyle(150)}
        >
          {Object.entries(THEME_PRESETS).map(([key, theme]) => (
            <option key={key} value={key}>{theme.name}</option>
          ))}
          <option value="custom">{t("Custom")}</option>
        </select>
        {["accent", "noteFill", "noteSelect", "play"].map((key) => (
          <input
            key={key}
            type="color"
            title={key}
            value={(themeName === "custom" ? customTheme : THEME_PRESETS[themeName])[key]}
            onChange={(event) => {
              const source = themeName === "custom" ? customTheme : THEME_PRESETS[themeName];
              setCustomTheme({ ...source, name: "Custom", [key]: event.target.value });
              setThemeName("custom");
            }}
            style={{
              width: 24,
              height: 24,
              padding: 0,
              border: `1px solid ${C.gridBeat}`,
              borderRadius: 5,
              background: C.panel,
              cursor: "pointer",
            }}
          />
        ))}
        <div style={{ flex: 1 }} />
        {selected.size > 0 && (
          <>
            <button onClick={copySelection} style={btnStyle(C.gridBeat, C.text)}>{t("Copy")}</button>
            <button onClick={deleteSelected} style={btnStyle("#3a1a1a", C.danger)}>{t("Delete")} ({selected.size})</button>
          </>
        )}
        <button onClick={() => setShowImport(true)} style={outlineButtonStyle}>{t("Import JSON")}</button>
        <button onClick={handleExport} style={btnStyle(C.accent, C.bg)}>{t("Export JSON")}</button>
        <ToolbarButton active={compareOpen} onClick={() => setCompareOpen((open) => !open)}>对照</ToolbarButton>
        <button onClick={runTranscription} style={btnStyle(C.gridBeat, C.text)}>{t("Transcribe")}</button>
        <button
          type="button"
          onClick={() => setLanguage((current) => (current === "zh" ? "en" : "zh"))}
          title={t("切换语言")}
          style={{ ...btnStyle(C.gridBeat, C.text), marginLeft: "auto" }}
        >
          {language === "zh" ? "English" : "中文"}
        </button>
      </div>

      {activeView === "home" && (
        <ConfigHome
          config={configData}
          status={configStatus}
          scoreFiles={scoreFiles}
          fontFiles={fontFiles}
          onChange={updateConfig}
          onSave={saveConfig}
          onTranscribe={runTranscription}
          transcribeLog={transcribeLog}
          onOpenEditor={() => setActiveView("editor")}
        />
      )}

      {activeView === "editor" && (
      <>
      {compareOpen && (
        <div
          className="side-panel"
          style={{
            position: "fixed", right: 16, top: 72, width: 272, zIndex: 60,
            background: C.surface, border: `1px solid ${C.grid}`, borderRadius: 10,
            padding: 12, boxShadow: "0 12px 32px rgba(0,0,0,0.45)",
            maxHeight: "72vh", overflow: "auto", fontSize: 12, color: C.text,
          }}
        >
          <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", marginBottom: 8 }}>
            <strong style={{ letterSpacing: "0.06em" }}>{t("解析对照")}</strong>
            <button onClick={() => setCompareOpen(false)} style={btnStyle(C.grid, C.text)}>×</button>
          </div>

          {sourceError ? (
            <div style={{ color: C.danger, lineHeight: 1.5 }}>{sourceError}</div>
          ) : (
            <>
              <div style={{ display: "flex", gap: 8, marginBottom: 10, color: C.textDim }}>
                <span>{t("原始")} <b style={{ color: C.text }}>{ghostStats.total}</b></span>
                <span>· {t("通过")} <b style={{ color: "#59c8ff" }}>{ghostStats.passed}</b></span>
                <span>· {t("过滤")} <b style={{ color: "#ff6b6b" }}>{ghostStats.filtered}</b></span>
                <span>· {t("缺失")} <b style={{ color: "#ffb457" }}>{ghostStats.missing}</b></span>
                {previewBusy && <span style={{ color: C.accent }}>{t("计算中…")}</span>}
              </div>

              <label style={{ display: "block", marginBottom: 4 }}>
                <HelpLabel help="音符力度低于此值会被过滤；points 模式默认 1 表示几乎不按力度过滤。">力度下限</HelpLabel> <span style={{ color: C.textDim }}>{filterParams.minVelocity}</span>
              </label>
              <input
                type="range" min={0} max={80} step={1}
                value={filterParams.minVelocity}
                onChange={(e) => setFilterParams((p) => ({ ...p, minVelocity: Number(e.target.value) }))}
                style={{ width: "100%", accentColor: C.accent, marginBottom: 10 }}
              />

              <label style={{ display: "block", marginBottom: 4 }}>
                <HelpLabel help="长音豁免阈值（秒）：超过该时值且力度满足条件的弱音不会被普通过滤误删。">长音阈值（秒）</HelpLabel> <span style={{ color: C.textDim }}>{filterParams.longNoteSec.toFixed(2)}</span>
              </label>
              <input
                type="range" min={0} max={2} step={0.05}
                value={filterParams.longNoteSec}
                onChange={(e) => setFilterParams((p) => ({ ...p, longNoteSec: Number(e.target.value) }))}
                style={{ width: "100%", accentColor: C.accent, marginBottom: 10 }}
              />

              <label style={{ display: "block", marginBottom: 4 }}>
                <HelpLabel help="长音豁免的力度比例：长音力度 ≥ 音区力度门槛 × 该比例时保留。">长音力度比例</HelpLabel> <span style={{ color: C.textDim }}>{filterParams.longNoteVelocityRatio.toFixed(2)}</span>
              </label>
              <input
                type="range" min={0} max={1} step={0.05}
                value={filterParams.longNoteVelocityRatio}
                onChange={(e) => setFilterParams((p) => ({ ...p, longNoteVelocityRatio: Number(e.target.value) }))}
                style={{ width: "100%", accentColor: C.accent, marginBottom: 12 }}
              />

              <label style={{ display: "block", marginBottom: 4 }}>
                <HelpLabel help="长音豁免的绝对最低力度。">长音绝对下限</HelpLabel> <span style={{ color: C.textDim }}>{filterParams.longNoteMinVelocity}</span>
              </label>
              <input
                type="range" min={0} max={60} step={1}
                value={filterParams.longNoteMinVelocity}
                onChange={(e) => setFilterParams((p) => ({ ...p, longNoteMinVelocity: Number(e.target.value) }))}
                style={{ width: "100%", accentColor: C.accent, marginBottom: 12 }}
              />

              <label style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}>
                <input type="checkbox" checked={onlyMissing} onChange={(e) => setOnlyMissing(e.target.checked)} />
                <HelpLabel help="只显示通过了过滤但没有进入当前乐谱的候选音，方便定位缺失音符。">只看缺失的音</HelpLabel>
              </label>

              {(() => {
                const bad = ghostNotes
                  .filter((note) => !note.pass || !note.covered)
                  .sort((a, b) => a.start - b.start)
                  .slice(0, 40);
                if (!bad.length) return null;
                return (
                  <div style={{ marginBottom: 10 }}>
                    <div style={{ color: C.textDim, marginBottom: 4 }}>
                      {t("异常音（点一下定位，共 {count} 个）", { count: ghostNotes.filter((note) => !note.pass || !note.covered).length })}
                    </div>
                    <div style={{ maxHeight: 132, overflow: "auto", border: `1px solid ${C.grid}`, borderRadius: 6 }}>
                      {bad.map((note, index) => (
                        <button
                          key={`bad-${index}`}
                          onClick={() => jumpToNote(note)}
                          style={{
                            display: "flex", justifyContent: "space-between", width: "100%",
                            padding: "3px 6px", background: "transparent", border: "none",
                            borderBottom: `1px solid ${C.grid}`, cursor: "pointer",
                            fontSize: 11, fontFamily: "monospace",
                            background: highlightGhost === `${note.midi}:${Number(note.start).toFixed(3)}`
                              ? "rgba(255,216,77,0.16)" : "transparent",
                            color: highlightGhost === `${note.midi}:${Number(note.start).toFixed(3)}`
                              ? "#ffd84d" : C.text,
                          }}
                          title={note.pass ? t("通过过滤但未进乐谱") : t("被过滤：{reason}", { reason: note.reason })}
                        >
                          <span style={{ color: note.pass ? "#59c8ff" : "#ff6b6b" }}>{note.pitch}</span>
                          <span>{t("{value} 拍", { value: Number(note.start).toFixed(1) })}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                );
              })()}

              <div style={{ display: "flex", gap: 8, marginBottom: 10 }}>
                <button
                  onClick={applyCompareParams}
                  style={{ ...btnStyle(C.accent, C.bg), flex: 1 }}
                  title={t("把当前对照参数写入当前模式的 Filter 配置")}
                >
                  {t("应用")}
                </button>
                <button
                  onClick={transcribeWithCompareParams}
                  style={{ ...btnStyle(C.play, C.bg), flex: 1 }}
                  title={t("应用参数并立即运行 transcription.py")}
                >
                  {t("一键转录")}
                </button>
              </div>

              <div style={{ color: C.textDim, lineHeight: 1.6, fontSize: 11 }}>
                <div><span style={{ color: "#ff6b6b" }}>{t("红色实心")}</span> {t("被当前参数过滤掉")}</div>
                <div><span style={{ color: "#59c8ff" }}>{t("蓝色实心")}</span> {t("通过过滤，但没进乐谱（缺音候选）")}</div>
                <div><span style={{ color: "rgba(89,200,255,0.5)" }}>{t("淡蓝轮廓")}</span> {t("通过过滤且已在乐谱里")}</div>
                {ghostStats.filtered === 0 && (
                  <div style={{ marginTop: 4, color: "#ffd84d" }}>
                    {t("当前参数下没有音被过滤（过滤 0），所以画面上没有红色块；")}
                    {" "}{t("把「力度下限」调高就会出现。")}
                  </div>
                )}
                <div style={{ marginTop: 4 }}>
                  {t("滑块停下约 0.3 秒后，会用当前参数重算一份乐谱，再和原始音比对；")}
                  {" "}{t("\"缺失\"才是按这套参数真正没进去的音。")}
                </div>
              </div>
            </>
          )}
        </div>
      )}
      <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
          <div ref={scrollRef} style={{ flex: 1, overflow: "auto", position: "relative", background: C.bg }}>
            <div
              ref={canvasAreaRef}
              onWheel={handleHeaderWheel}
              onMouseDown={handleMouseDown}
              onDoubleClick={handleDoubleClick}
              onContextMenu={handleContextMenu}
              style={{
                width: visualW,
                height: visualH,
                position: "relative",
                cursor: tool === "draw" ? "crosshair" : tool === "erase" ? "not-allowed" : dragging?.mode === "pan" ? "grabbing" : "default",
              }}
            >
              <div style={logicalLayerStyle}>
                <div
                  style={{
                    position: "absolute",
                    left: 0,
                    top: 0,
                    width: KEY_W,
                    height: HEADER_H,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    color: C.textDim,
                    fontSize: 9,
                    letterSpacing: "0.1em",
                    background: C.surface,
                    borderRight: `1px solid ${C.grid}`,
                    borderBottom: `1px solid ${C.grid}`,
                  }}
                >
                  {t("PITCH")}
                </div>
                <div style={{ position: "absolute", left: KEY_W, top: 0, width: canvasW, height: HEADER_H }}>
                  <BeatHeader
                    totalBeats={totalBeats}
                    beatW={beatW}
                    selectionRange={selectionRange}
                    playheadBeat={playheadBeat}
                    onWheel={handleHeaderWheel}
                    onPointerDown={handleHeaderPointerDown}
                  />
                </div>
                <div style={{ position: "absolute", left: 0, top: HEADER_H, width: KEY_W, height: canvasH }}>
                  <PianoKeys onPitchDown={previewPitch} />
                </div>
                <div style={{ position: "absolute", left: KEY_W, top: HEADER_H, width: canvasW, height: canvasH }}>
                  <GridCanvas totalBeats={totalBeats} beatW={beatW} width={canvasW} height={canvasH} />
                  {compareOpen && (
                    <svg
                      style={{
                        position: "absolute", inset: 0, width: canvasW, height: canvasH,
                        pointerEvents: "none", overflow: "visible", zIndex: 1,
                      }}
                    >
                      {ghostNotes.map((note, index) => {
                        if (onlyMissing && note.covered) return null;
                        const x = note.start * beatW;
                        const y = (PITCH_MAX - note.midi) * ROW_H;
                        const w = Math.max(3, note.duration * beatW - 1);
                        // 通过过滤：蓝色描边；被过滤掉：红色 + 半透明填充
                        // 三态：
                        //   被过滤（红实心） / 通过但没进乐谱（蓝实心） / 通过且已进乐谱（极淡）
                        let fill = "rgba(255,107,107,0.30)";
                        let stroke = "#ff6b6b";
                        let strokeWidth = 1.4;
                        let fillOpacity = 1;
                        if (note.pass) {
                          if (note.covered) {
                            fill = "rgba(89,200,255,0.06)";
                            stroke = "rgba(89,200,255,0.25)";
                            strokeWidth = 1;
                          } else {
                            fill = "rgba(89,200,255,0.42)";
                            stroke = "#59c8ff";
                          }
                        }
                        const isHighlighted = highlightGhost === `${note.midi}:${Number(note.start).toFixed(3)}`;
                        if (isHighlighted) {
                          stroke = "#ffd84d";
                          strokeWidth = 2.6;
                          fill = "rgba(255,216,77,0.35)";
                        }
                        return (
                          <rect
                            key={`ghost-${index}`}
                            x={x}
                            y={y}
                            width={w}
                            height={ROW_H - 2}
                            rx={2}
                            fill={fill}
                            fillOpacity={fillOpacity}
                            stroke={stroke}
                            strokeWidth={strokeWidth}
                            strokeOpacity={0.95}
                            style={{
                              transition: "fill 120ms ease, stroke 120ms ease",
                              filter: isHighlighted ? "drop-shadow(0 0 6px rgba(255,216,77,0.95))" : "none",
                            }}
                          />
                        );
                      })}
                    </svg>
                  )}
                  {selectionRange && (
                    <div
                      style={{
                        position: "absolute",
                        left: Math.min(selectionRange.start, selectionRange.end) * beatW,
                        top: 0,
                        width: Math.abs(selectionRange.end - selectionRange.start) * beatW,
                        height: canvasH,
                        background: C.selection,
                        pointerEvents: "none",
                      }}
                    />
                  )}
                  <svg style={{ position: "absolute", inset: 0, width: canvasW, height: canvasH, overflow: "visible", pointerEvents: "none" }}>
                    {notes.map((note) => {
                      const { x, y, w, h } = noteRect(note);
                      const isSelected = selected.has(note.id);
                      const isHovered = hover === note.id;
                      const live = isLiveNote(note);
                      const velocityAlpha = 0.45 + (note.velocity / 127) * 0.55;
                      return (
                        <g key={note.id}>
                          <rect
                            x={x + 1}
                            y={y + 1}
                            width={Math.max(2, w - 1)}
                            height={h - 2}
                            rx={2}
                            fill={live ? C.live : isSelected ? C.noteSelect : noteColor(note.midi)}
                            fillOpacity={live || isSelected ? 0.96 : velocityAlpha}
                            stroke={live ? "#ffd1f4" : isSelected ? "#a0e0ff" : C.noteStroke}
                            strokeWidth={live ? 2 : isSelected ? 1.5 : 0.5}
                            style={{ filter: live ? "drop-shadow(0 0 7px rgba(255, 95, 210, 0.9))" : "none" }}
                          />
                          <rect
                            x={x + 1}
                            y={y + h - 3}
                            width={Math.max(2, (w - 1) * (note.velocity / 127))}
                            height={2}
                            fill="#ffffff"
                            fillOpacity={0.35}
                          />
                          {w > 24 && (
                            <text x={x + 4} y={y + h - 4} fontSize={9} fill={isSelected ? "#001830" : C.bg} fontFamily="monospace">
                              {note.name}
                            </text>
                          )}
                          {(isSelected || isHovered) && w > 12 && (
                            <rect x={x + w - 5} y={y + 2} width={4} height={h - 4} rx={1} fill="#ffffff" fillOpacity={0.28} />
                          )}
                        </g>
                      );
                    })}
                    <line
                      className={`playhead-line${isPlaying ? " is-playing" : ""}`}
                      x1={playheadBeat * beatW}
                      y1={0}
                      x2={playheadBeat * beatW}
                      y2={canvasH}
                      stroke={C.play}
                      strokeWidth={2}
                      style={{ color: C.play }}
                    />
                  </svg>
                </div>
              </div>
            </div>
          </div>
        </div>

        {selectedNotes.length > 0 && (
          <Inspector
            selectedNotes={selectedNotes}
            selected={selected}
            setNotes={replaceNotes}
          />
        )}
      </div>

      <div
        style={{
          minHeight: 26,
          display: "flex",
          alignItems: "center",
          gap: 14,
          padding: "0 12px",
          color: C.textDim,
          fontSize: 11,
          background: C.surface,
          borderTop: `1px solid ${C.grid}`,
        }}
      >
        <span>{t("{count} notes", { count: notes.length })}</span>
        <span>{t("{value} beats", { value: roundBeat(totalBeats) })}</span>
        <span>BPM {bpm}</span>
        <span>{t("Line {value}b", { value: roundBeat(playheadBeat) })}</span>
        <span>{t("Rotation {value}°", { value: rotation })}</span>
        <span>{t(playheadFixed ? "Fixed line" : "Auto jump")}</span>
        {livePlayback?.mode === "points" && (
          <span style={{ color: C.accent }}>
            {t("Points {value}/{total}", { value: livePlayback.points ?? 0, total: livePlayback.points_per_bar ?? 0 })}
          </span>
        )}
        <span>{playStatus}</span>
      </div>
      </>
      )}

      {contextMenu && (
        <div
          style={{
            position: "fixed",
            left: contextMenu.x,
            top: contextMenu.y,
            zIndex: 20,
            background: C.surface,
            border: `1px solid ${C.gridBeat}`,
            borderRadius: 6,
            padding: 6,
            boxShadow: "0 12px 30px rgba(0,0,0,0.35)",
          }}
        >
          <MenuButton onClick={() => { setPlayheadBeat(contextMenu.beat); setContextMenu(null); }}>移动播放线到这里</MenuButton>
          <MenuButton onClick={() => { startPreview(contextMenu.beat); setContextMenu(null); }}>从这里播放</MenuButton>
        </div>
      )}

      {showExport && (
        <Modal title={t("Export JSON")} onClose={() => setShowExport(false)}>
          <textarea readOnly value={exportText} style={textareaStyle} />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
            <button onClick={() => navigator.clipboard.writeText(exportText)} style={btnStyle(C.grid, C.text)}>{t("Copy")}</button>
            <button onClick={() => setShowExport(false)} style={btnStyle(C.accent, C.bg)}>{t("Done")}</button>
          </div>
        </Modal>
      )}

      {showImport && (
        <Modal title={t("Import JSON")} onClose={() => setShowImport(false)}>
          <textarea
            value={importText}
            onChange={(event) => setImportText(event.target.value)}
            placeholder='{ "bpm": 120, "score": [...] }'
            style={textareaStyle}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
            <button onClick={() => setShowImport(false)} style={btnStyle(C.grid, C.text)}>{t("Cancel")}</button>
            <button onClick={handleImport} style={btnStyle(C.accent, C.bg)}>{t("Load")}</button>
          </div>
        </Modal>
      )}
    </div>
    </LanguageContext.Provider>
  );
}

function ConfigHome({ config, status, scoreFiles, fontFiles, onChange, onSave, onTranscribe, transcribeLog, onOpenEditor }) {
  const { t } = useI18n();
  if (!config) {
    return (
      <div style={homeShellStyle}>
        <div style={homeHeroStyle}>
          <h1 style={homeTitleStyle}>Toccata</h1>
          <p style={homeSubtitleStyle}>{t("正在读取项目配置...")}</p>
        </div>
      </div>
    );
  }

  const player = config.player ?? {};
  const performance = config.performance ?? {};
  const ruleMode = (performance.mode ?? "step") === "points" ? "points" : "step";
  const suffix = ruleMode === "points" ? "_points" : "";
  const sec = (base) => `${base}${suffix}`;
  const transcription = config[sec("transcription")] ?? config.transcription ?? {};
  const segment = config[sec("segment")] ?? config.segment ?? {};
  const filter = config[sec("filter")] ?? config.filter ?? {};
  const normalize = config[sec("normalize")] ?? config.normalize ?? {};

  return (
    <div style={homeShellStyle}>
      <div style={homeHeroStyle}>
        <div>
          <h1 style={homeTitleStyle}>Toccata</h1>
          <p style={homeSubtitleStyle}>{t("调整演奏、转录和清洗参数，然后进入可视化编辑器预览当前乐谱。")}</p>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <span style={{ color: /失败|无法|Failed|failed|Unable/.test(status) ? C.danger : C.play, fontSize: 12, minWidth: 120 }}>
            {status}
          </span>
          <button onClick={onSave} style={btnStyle(C.accent, C.bg)}>{t("Save Config")}</button>
          <button onClick={onTranscribe} style={btnStyle(C.gridBeat, C.text)}>{t("Transcribe")}</button>
          <button onClick={onOpenEditor} style={btnStyle(C.play, C.bg)}>{t("Open Editor")}</button>
        </div>
      </div>

      <div className="config-grid" style={configGridStyle}>
        <section style={configSectionStyle}>
          <SectionTitle title="Player" />
          <SelectRow
            wheel
            label="Score" help="step 模式播放的乐谱 JSON 文件（默认模式：每按一次键推进一个事件）。"
            value={player.score_path ?? ""}
            options={scoreFiles.map((score) => ({ label: score.name, value: `scores/${score.path}` }))}
            onChange={(value) => onChange("player", "score_path", value)}
          />
          <SelectRow
            wheel
            label="Score (Points)" help="points（积分制）模式播放的乐谱 JSON 文件；切换模式会读取对应乐谱。"
            value={player.score_path_points ?? ""}
            options={scoreFiles.map((score) => ({ label: score.name, value: `scores/${score.path}` }))}
            onChange={(value) => onChange("player", "score_path_points", value)}
          />
          <SelectRow
            wheel
            label="Sound Font" help="FluidSynth 播放使用的 .sf2 音色库文件。"
            value={player.sf2_path ?? ""}
            options={fontFiles.map((font) => ({ label: font.name, value: `fonts/${font.path}` }))}
            onChange={(value) => onChange("player", "sf2_path", value)}
          />
          <SliderRow label="Release" help="延音倍率：音符实际保持时值 = 谱面时值 × 该倍率。1.0 严格按谱面，1.5 留出自然尾音；钢琴建议 1.0~1.8，弦乐可适当降低。" value={Number(player.release_multiplier ?? 1.5)} min={0.5} max={4} step={0.1} onChange={(value) => onChange("player", "release_multiplier", value)} />
          <SliderRow label="Gain" help="FluidSynth 合成器总增益（音量）。" value={Number(player.gain ?? 0.8)} min={0.1} max={1.5} step={0.05} onChange={(value) => onChange("player", "gain", value)} />
          <SliderRow label="BPM Override" help="覆盖乐谱 JSON 中记录的速度（BPM），用于统一试听或调整演奏速度。" value={Number(player.bpm_override ?? 120)} min={40} max={240} step={1} onChange={(value) => onChange("player", "bpm_override", value)} />
          <SliderRow label="Reverb Level" help="FluidSynth 混响湿声比例，0 为关闭；越大空间感越强。" value={Number(player.reverb_level ?? 0.35)} min={0} max={1} step={0.01} onChange={(value) => onChange("player", "reverb_level", value)} />
          <SliderRow label="Reverb Room" help="混响房间大小，越大尾音越长、空间越开阔。" value={Number(player.reverb_roomsize ?? 0.65)} min={0} max={1} step={0.01} onChange={(value) => onChange("player", "reverb_roomsize", value)} />
          <SliderRow label="Reverb Damp" help="混响高频衰减，越大高频越暗、尾音越闷。" value={Number(player.reverb_damping ?? 0.35)} min={0} max={1} step={0.01} onChange={(value) => onChange("player", "reverb_damping", value)} />
          <SliderRow label="Reverb Width" help="混响立体声宽度。" value={Number(player.reverb_width ?? 0.8)} min={0} max={1} step={0.01} onChange={(value) => onChange("player", "reverb_width", value)} />
        </section>

        <section style={configSectionStyle}>
          <SectionTitle title="Performance" />
          <label style={controlRowStyle}>
            <span style={controlLabelStyle}>
              <HelpLabel help="step：每按一次键推进并立即演奏一个事件；points：按键积攒积分，达到演奏频率后自动演奏下一小节。">Mode</HelpLabel>
            </span>
            <button
              type="button"
              role="switch"
              aria-checked={(performance.mode ?? "step") === "points"}
              onClick={() => onChange("performance", "mode", (performance.mode ?? "step") === "points" ? "step" : "points")}
              style={{
                width: 36, height: 18, borderRadius: 9, border: "none", padding: 0, position: "relative",
                cursor: "pointer", background: (performance.mode ?? "step") === "points" ? C.accent : C.grid,
                transition: "background 120ms ease",
              }}
            >
              <span style={{
                position: "absolute", top: 2, width: 14, height: 14, borderRadius: "50%",
                background: C.bg, transition: "left 120ms ease",
                left: (performance.mode ?? "step") === "points" ? 20 : 2,
              }} />
            </button>
            <span style={{ color: C.textDim, fontSize: 12 }}>
              {t((performance.mode ?? "step") === "points" ? "Points（积分/小节）" : "Step（每键推进）")}
            </span>
          </label>
          <SliderRow label="Points / Press" help="积分制下每按一次键获得的积分数。" value={Number(performance.points_per_press ?? 1)} min={1} max={20} step={1} onChange={(value) => onChange("performance", "points_per_press", value)} />
          <SliderRow label="演奏频率（键/小节）" help="积分制下触发自动演奏一小节需要累积的积分（默认 4，相当于每按 4 次键演奏 1 小节）；每次触发会扣除这么多积分。" value={Number(performance.points_per_bar ?? 4)} min={1} max={64} step={1} onChange={(value) => onChange("performance", "points_per_bar", value)} />
          <SliderRow label="Beats / Bar" help="一小节包含多少拍。积分制按这个固定拍数划分小节并演奏，而不是按固定音符数量。" value={Number(performance.beats_per_bar ?? 4)} min={1} max={8} step={1} onChange={(value) => onChange("performance", "beats_per_bar", value)} />
        </section>

        <section style={configSectionStyle}>
          <SectionTitle title={`Transcription（${ruleMode === "points" ? "Points 保真规则" : "Step 默认规则"}）`} />
          <TextRow label="MIDI Path" help="输入 MIDI 文件路径；转谱流水线从此文件读取原始音符。" value={transcription.midi_path ?? ""} onChange={(value) => onChange(sec("transcription"), "midi_path", value)} />
          <TextRow label="Raw Output" help="流水线第一步写出的原始转谱 JSON（过滤、归一化之前），保留供诊断。" value={transcription.output_raw_path ?? ""} onChange={(value) => onChange(sec("transcription"), "output_raw_path", value)} />
          <TextRow label="Output" help="最终写入的乐谱 JSON 路径；编辑器播放和对照读取的就是这份文件。" value={transcription.output_path ?? ""} onChange={(value) => onChange(sec("transcription"), "output_path", value)} />
          <SelectRow
            label="Voice" help="保留哪个声部范围：both 全部，treble 只保留 Split Pitch 以上，bass 只保留以下。"
            value={transcription.voice_mode ?? "both"}
            options={[
              { label: "Both", value: "both" },
              { label: "Treble", value: "treble" },
              { label: "Bass", value: "bass" },
            ]}
            onChange={(value) => onChange(sec("transcription"), "voice_mode", value)}
          />
          <SliderRow label="Split Pitch" help="高/低音声部的分界 MIDI 音高；60 = C4。" value={Number(transcription.split_pitch ?? 60)} min={36} max={84} step={1} onChange={(value) => onChange(sec("transcription"), "split_pitch", value)} />
          <SliderRow label="Subdivisions" help="每拍的量化网格数。16 = 十六分音符；数值越大节奏越精细、越接近原始 MIDI，points 模式默认 48。" value={Number(transcription.subdivisions ?? 16)} min={4} max={96} step={1} onChange={(value) => onChange(sec("transcription"), "subdivisions", value)} />
          <SliderRow label="Chord Window" help="将起音间隔小于该拍数的音视为同一和弦/事件的窗口（部分路径使用）。" value={Number(transcription.chord_tolerance_beats ?? 0.12)} min={0.02} max={0.5} step={0.01} onChange={(value) => onChange(sec("transcription"), "chord_tolerance_beats", value)} />
          <SliderRow label="Rest Gap" help="两个事件之间间隔超过该拍数时插入休止/句间停顿的阈值。" value={Number(transcription.rest_threshold_beats ?? 0.25)} min={0.05} max={2} step={0.05} onChange={(value) => onChange(sec("transcription"), "rest_threshold_beats", value)} />
        </section>

        <section style={configSectionStyle}>
          <SectionTitle title={`Filter（${ruleMode === "points" ? "Points 保真规则" : "Step 默认规则"}）`} />
          <TextRow label="Audio Path" help="用于回音/混响起音验证的原始音频文件（通常为 mp3/wav）。points 模式填写，缺失时会跳过音频过滤。" value={filter.audio_path ?? ""} onChange={(value) => onChange(sec("filter"), "audio_path", value)} />
          <SliderRow label="Min Velocity" help="音符力度低于此值会被过滤；points 模式默认 1 表示几乎不按力度过滤。" value={Number(filter.min_velocity ?? 50)} min={1} max={127} step={1} onChange={(value) => onChange(sec("filter"), "min_velocity", value)} />
          <SliderRow label="Decay Window" help="衰减幻影判定窗口（秒）：同音高在此时长内且力度明显下降，会被当作前音的衰减残留。" value={Number(filter.decay_window_sec ?? 0.8)} min={0.1} max={4} step={0.1} onChange={(value) => onChange(sec("filter"), "decay_window_sec", value)} />
          <SliderRow label="Drop Ratio" help="衰减幻影的力度阈值比例：后音力度 < 前音力度 × 该比例时视为幻影。" value={Number(filter.velocity_drop_ratio ?? 0.72)} min={0.1} max={1} step={0.01} onChange={(value) => onChange(sec("filter"), "velocity_drop_ratio", value)} />
          <SliderRow label="Ghost Floor" help="短衰减音的绝对最低力度；低于该值且时值很短的音会被删除。" value={Number(filter.min_velocity_abs ?? 65)} min={1} max={127} step={1} onChange={(value) => onChange(sec("filter"), "min_velocity_abs", value)} />
          <SliderRow label="Merge Gap" help="同音高音符之间的最大间隙（秒）；小于该间隙会被粘合成一个持续音。" value={Number(filter.max_gap_sec ?? 0.25)} min={0.01} max={1.5} step={0.01} onChange={(value) => onChange(sec("filter"), "max_gap_sec", value)} />
          <SliderRow label="Long Note Sec" help="长音豁免阈值（秒）：超过该时值且力度满足条件的弱音不会被普通过滤误删。" value={Number(filter.noise_long_note_sec ?? 0.5)} min={0} max={2} step={0.05} onChange={(value) => onChange(sec("filter"), "noise_long_note_sec", value)} />
          <SliderRow label="Long Note Ratio" help="长音豁免的力度比例：长音力度 ≥ 音区力度门槛 × 该比例时保留。" value={Number(filter.noise_long_note_velocity_ratio ?? 0.6)} min={0} max={1} step={0.05} onChange={(value) => onChange(sec("filter"), "noise_long_note_velocity_ratio", value)} />
          <SliderRow label="Long Note Min Vel" help="长音豁免的绝对最低力度。" value={Number(filter.noise_long_note_min_velocity ?? 18)} min={0} max={127} step={1} onChange={(value) => onChange(sec("filter"), "noise_long_note_min_velocity", value)} />
          <SliderRow label="Long Note Hard Sec" help="超长音硬豁免阈值（秒）：达到该时值后，只要力度不低于 Long Note Min Vel 就保留。" value={Number(filter.noise_long_note_hard_sec ?? 1)} min={0} max={4} step={0.1} onChange={(value) => onChange(sec("filter"), "noise_long_note_hard_sec", value)} />
        </section>

        <section style={configSectionStyle}>
          <SectionTitle title={`Normalize（${ruleMode === "points" ? "Points 保真规则" : "Step 默认规则"}）`} />
          <SliderRow label="Short Rest" help="短休止阈值（拍）：短于它的休止会被移除，使乐句更连贯。" value={Number(normalize.short_rest_threshold ?? 0.5)} min={0.05} max={2} step={0.05} onChange={(value) => onChange(sec("normalize"), "short_rest_threshold", value)} />
          <SliderRow label="Long Rest" help="长休止阈值（拍）：区分普通休止与句间停顿的界线。" value={Number(normalize.long_rest_threshold ?? 2)} min={0.5} max={8} step={0.1} onChange={(value) => onChange(sec("normalize"), "long_rest_threshold", value)} />
          <SliderRow label="Min Note" help="归一化时丢弃短于该拍数的音；points 模式默认 0.01 以尽量保留短音。" value={Number(normalize.min_note_duration ?? 0.2)} min={0.005} max={1} step={0.005} onChange={(value) => onChange(sec("normalize"), "min_note_duration", value)} />
        </section>
      </div>
      {transcribeLog && (
        <pre style={{ marginTop: 16, padding: 12, background: C.panel, border: `1px solid ${C.grid}`, borderRadius: 8, color: C.textDim, fontSize: 11, maxHeight: 220, overflow: "auto", whiteSpace: "pre-wrap" }}>
          {transcribeLog}
        </pre>
      )}
    </div>
  );
}

function nextOptionValue(options, value, delta) {
  const values = options
    .map((option) => (typeof option === "string" ? option : option.value))
    .filter((optionValue) => optionValue !== "" && optionValue !== undefined && optionValue !== null);
  if (!values.length) return null;
  const index = values.indexOf(value);
  if (index < 0) return delta > 0 ? values[0] : values[values.length - 1];
  return values[(index + delta + values.length) % values.length];
}

function useWheelCycle(selectRef, value, options, onChange, enabled) {
  const lastWheelRef = useRef(0);
  useEffect(() => {
    const element = selectRef.current;
    if (!element || !enabled) return undefined;
    const handleWheel = (event) => {
      if (!event.deltaY) return;
      const nextValue = nextOptionValue(options, value, event.deltaY > 0 ? 1 : -1);
      if (nextValue === null || nextValue === value) return;
      // 阻止页面随滚轮滚动；滚动选框本身只切换选项
      event.preventDefault();
      const now = performance.now();
      if (now - lastWheelRef.current < 70) return;
      lastWheelRef.current = now;
      onChange(nextValue);
    };
    element.addEventListener("wheel", handleWheel, { passive: false });
    return () => element.removeEventListener("wheel", handleWheel);
  }, [enabled, onChange, options, selectRef, value]);
}

function WheelSelect({ value, options, onChange, placeholder, style }) {
  const { t } = useI18n();
  const selectRef = useRef(null);
  useWheelCycle(selectRef, value, options, onChange, true);
  return (
    <select
      ref={selectRef}
      value={value}
      onChange={(event) => onChange(event.target.value)}
      style={style}
    >
      {placeholder !== undefined && <option value="">{t(placeholder)}</option>}
      {options.map((option) => (
        <option key={option.value} value={option.value}>{t(option.label)}</option>
      ))}
    </select>
  );
}

function HelpLabel({ help, children }) {
  const [show, setShow] = useState(false);
  const { t } = useI18n();
  const helpText = help ? t(help) : "";
  if (!help) return typeof children === "string" ? t(children) : children;
  return (
    <span
      className="help-label"
      style={{ position: "relative", display: "inline-block", cursor: "help", borderBottom: `1px dotted ${C.gridBeat}` }}
      onMouseEnter={() => setShow(true)}
      onMouseLeave={() => setShow(false)}
    >
      {typeof children === "string" ? t(children) : children}
      {show && (
        <span
          role="tooltip"
          className="help-tooltip"
          style={{
            position: "absolute", zIndex: 100, left: 0, top: "calc(100% + 6px)",
            width: 260, padding: "8px 10px", borderRadius: 6,
            background: C.panel, border: `1px solid ${C.gridBeat}`, color: C.text,
            fontSize: 11, lineHeight: 1.55, fontWeight: 400, letterSpacing: 0,
            boxShadow: "0 10px 28px rgba(0,0,0,0.45)", whiteSpace: "normal",
            pointerEvents: "none", textAlign: "left",
          }}
        >
          {helpText}
        </span>
      )}
    </span>
  );
}

function SectionTitle({ title }) {
  const { t } = useI18n();
  return <h2 style={{ margin: "0 0 12px", color: C.accent, fontSize: 14, letterSpacing: "0.08em" }}>{t(title)}</h2>;
}

function SliderRow({ label, value, min, max, step, onChange, help }) {
  return (
    <label style={controlRowStyle}>
      <span style={controlLabelStyle}><HelpLabel help={help}>{label}</HelpLabel></span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        style={{ flex: 1, accentColor: C.accent }}
      />
      <input
        type="number"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        style={inputStyle(76)}
      />
    </label>
  );
}

function SelectRow({ label, value, options, onChange, help, wheel = false }) {
  const { t } = useI18n();
  const selectRef = useRef(null);
  useWheelCycle(selectRef, value, options, onChange, wheel);
  const selected = options.find((option) => option.value === value);
  const selectedLabel = selected?.label ?? value;
  return (
    <label style={controlRowStyle}>
      <span style={controlLabelStyle}><HelpLabel help={help}>{label}</HelpLabel></span>
      <select ref={selectRef} value={value} onChange={(event) => onChange(event.target.value)} style={{ ...selectStyle(260), flex: 1, maxWidth: "none" }}>
        {!selected && <option value={value}>{t(selectedLabel || "Select")}</option>}
        {options.map((option) => (
          <option key={option.value} value={option.value}>{t(option.label)}</option>
        ))}
      </select>
    </label>
  );
}

function TextRow({ label, value, onChange, help }) {
  return (
    <label style={controlRowStyle}>
      <span style={controlLabelStyle}><HelpLabel help={help}>{label}</HelpLabel></span>
      <input value={value} onChange={(event) => onChange(event.target.value)} style={{ ...inputStyle(260), flex: 1 }} />
    </label>
  );
}

function Inspector({ selectedNotes, selected, setNotes }) {
  const one = selectedNotes.length === 1 ? selectedNotes[0] : null;
  const averageVelocity = Math.round(selectedNotes.reduce((sum, note) => sum + note.velocity, 0) / selectedNotes.length);

  return (
    <div
      style={{
        width: 190,
        flexShrink: 0,
        background: C.surface,
        borderLeft: `1px solid ${C.grid}`,
        padding: 12,
        fontSize: 12,
        display: "flex",
        flexDirection: "column",
        gap: 10,
      }}
    >
      <div style={{ color: C.accent, fontWeight: 700, letterSpacing: "0.08em", fontSize: 11 }}>INSPECTOR</div>
      {one ? (
        <>
          <Row label="Pitch" value={one.name} />
          <Row label="MIDI" value={one.midi} />
          <Row label="Start" value={`${roundBeat(one.start)}b`} />
          <Row label="Length" value={`${roundBeat(one.duration)}b`} />
        </>
      ) : (
        <Row label="Selected" value={`${selectedNotes.length} notes`} />
      )}
      <div>
        <div style={{ color: C.textDim, marginBottom: 4 }}>Velocity</div>
        <div style={{ display: "flex", gap: 6, alignItems: "center" }}>
          <input
            type="range"
            min={1}
            max={127}
            value={one ? one.velocity : averageVelocity}
            onChange={(event) => {
              const velocity = Number(event.target.value);
              setNotes((current) => current.map((note) => (selected.has(note.id) ? { ...note, velocity } : note)));
            }}
            style={{ flex: 1, accentColor: C.accent }}
          />
          <span style={{ minWidth: 28, textAlign: "right", fontFamily: "monospace" }}>{one ? one.velocity : averageVelocity}</span>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", gap: 8 }}>
      <span style={{ color: C.textDim }}>{label}</span>
      <span style={{ color: C.text, fontFamily: "monospace" }}>{value}</span>
    </div>
  );
}

function Divider() {
  return <div style={{ width: 1, height: 24, background: C.grid, margin: "0 2px" }} />;
}

function IconButton({ title, onClick, children, background, color, disabled }) {
  const { t } = useI18n();
  const label = t(title);
  return (
    <button
      type="button"
      title={label}
      aria-label={label}
      onClick={onClick}
      disabled={disabled}
      style={{
        ...btnStyle(background ?? C.gridBeat, color ?? C.text),
        width: 34,
        height: 28,
        padding: 0,
        display: "inline-flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      {children}
    </button>
  );
}

function PlayIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M4 2.5v11l9-5.5z" />
    </svg>
  );
}

function StopIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <rect x="3.5" y="3.5" width="9" height="9" rx="1" />
    </svg>
  );
}

function RewindIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M3 3h2v10H3zM14 3v10L6 8z" />
    </svg>
  );
}

function NextIcon() {
  return (
    <svg width="15" height="15" viewBox="0 0 16 16" fill="currentColor" aria-hidden="true">
      <path d="M2 3v10l8-5zM11 3h2v10h-2z" />
    </svg>
  );
}

function ToolbarButton({ active, onClick, children }) {
  const { t } = useI18n();
  return (
    <button onClick={onClick} style={btnStyle(active ? C.accent : C.gridBeat, active ? C.bg : C.text)}>
      {typeof children === "string" ? t(children) : children}
    </button>
  );
}

function MenuButton({ onClick, children }) {
  return (
    <button
      onClick={onClick}
      style={{
        display: "block",
        width: "100%",
        padding: "7px 10px",
        textAlign: "left",
        border: "none",
        borderRadius: 4,
        color: C.text,
        background: "transparent",
        cursor: "pointer",
        whiteSpace: "nowrap",
      }}
    >
      {children}
    </button>
  );
}

function Modal({ title, onClose, children }) {
  return (
    <div
      className="modal-backdrop"
      onClick={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      style={{
        position: "fixed",
        inset: 0,
        zIndex: 30,
        background: "rgba(0,0,0,0.7)",
        display: "flex",
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <div className="modal-card" style={{ width: 540, maxWidth: "92vw", background: C.surface, border: `1px solid ${C.gridBeat}`, borderRadius: 8, padding: 18 }}>
        <div style={{ display: "flex", justifyContent: "space-between", alignItems: "center", marginBottom: 12 }}>
          <span style={{ color: C.accent, fontWeight: 700, letterSpacing: "0.08em", fontSize: 12 }}>{title}</span>
          <button onClick={onClose} style={{ color: C.textDim, background: "none", border: "none", cursor: "pointer", fontSize: 16 }}>
            x
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

const homeShellStyle = {
  flex: 1,
  minHeight: 0,
  overflow: "auto",
  padding: 22,
  background: `linear-gradient(135deg, ${C.bg} 0%, #121620 46%, #16130f 100%)`,
};

const homeHeroStyle = {
  display: "flex",
  alignItems: "center",
  justifyContent: "space-between",
  gap: 16,
  marginBottom: 18,
};

const homeTitleStyle = {
  margin: 0,
  color: C.accent,
  fontSize: 34,
  letterSpacing: "0.08em",
};

const homeSubtitleStyle = {
  margin: "6px 0 0",
  color: C.textDim,
  fontSize: 13,
};

const configGridStyle = {
  display: "grid",
  gridTemplateColumns: "repeat(auto-fit, minmax(320px, 1fr))",
  gap: 14,
};

const configSectionStyle = {
  background: "rgba(23, 27, 36, 0.88)",
  border: `1px solid ${C.gridBeat}`,
  borderRadius: 8,
  padding: 16,
  boxShadow: "0 18px 38px rgba(0,0,0,0.22)",
  transition: "transform 220ms cubic-bezier(0.2, 0.8, 0.2, 1), border-color 220ms ease, box-shadow 260ms ease",
};

const controlRowStyle = {
  display: "flex",
  alignItems: "center",
  gap: 10,
  minHeight: 36,
  marginBottom: 9,
};

const controlLabelStyle = {
  width: 96,
  flexShrink: 0,
  color: C.textDim,
  fontSize: 12,
};

const labelStyle = { color: C.textDim, fontSize: 11 };

function btnStyle(background, color) {
  return {
    padding: "6px 11px",
    border: "none",
    borderRadius: 5,
    background,
    color,
    fontWeight: 700,
    fontSize: 12,
    cursor: "pointer",
  };
}

const outlineButtonStyle = {
  padding: "6px 11px",
  border: `1px solid ${C.gridBeat}`,
  borderRadius: 5,
  background: "transparent",
  color: C.text,
  fontWeight: 700,
  fontSize: 12,
  cursor: "pointer",
};

function inputStyle(width) {
  return {
    width,
    background: C.grid,
    border: `1px solid ${C.gridBeat}`,
    color: C.text,
    borderRadius: 5,
    padding: "5px 7px",
    fontSize: 12,
  };
}

function selectStyle(width) {
  return {
    ...inputStyle(width),
    maxWidth: width,
  };
}

const textareaStyle = {
  width: "100%",
  height: 320,
  background: C.bg,
  color: C.text,
  border: `1px solid ${C.grid}`,
  borderRadius: 5,
  padding: 8,
  fontSize: 11,
  fontFamily: "monospace",
  resize: "vertical",
};
