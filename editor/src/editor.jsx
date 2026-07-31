import { useCallback, useEffect, useMemo, useRef, useState } from "react";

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
    if (names[0] !== "R") {
      for (const name of names) {
        const midi = noteNameToMidi(name);
        if (midi !== null && midi >= PITCH_MIN && midi <= PITCH_MAX) {
          notes.push({
            id: id++,
            name,
            midi,
            start,
            duration,
            velocity: clamp(Number(event.velocity ?? 80), 1, 127),
          });
        }
      }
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
    const duration = Math.max(...group.notes.map((note) => note.duration));
    const velocity = Math.round(
      group.notes.reduce((sum, note) => sum + note.velocity, 0) / group.notes.length,
    );
    events.push({
      notes: group.notes.map((note) => note.name).sort((a, b) => noteNameToMidi(a) - noteNameToMidi(b)),
      start: roundBeat(group.start),
      duration: roundBeat(duration),
      velocity,
    });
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
  const [livePlayback, setLivePlayback] = useState(null);
  const [undoStack, setUndoStack] = useState([]);
  const [redoStack, setRedoStack] = useState([]);
  const [rotation, setRotation] = useState(0);
  const [playheadFixed, setPlayheadFixed] = useState(false);
  const [themeName, setThemeName] = useState("amber");
  const [customTheme, setCustomTheme] = useState(() => ({ ...THEME_PRESETS.amber, name: "Custom" }));

  Object.assign(C, themeName === "custom" ? customTheme : THEME_PRESETS[themeName]);

  const scrollRef = useRef(null);
  const canvasAreaRef = useRef(null);
  const playbackRef = useRef({ startBeat: 0, startedAt: 0 });
  const notesRef = useRef(notes);
  const lastRotationRef = useRef(rotation);

  const beatW = BASE_BEAT_W * zoom;
  const canvasH = PITCH_COUNT * ROW_H;
  const scoreDuration = useMemo(() => getScoreDuration(notesToScore(notes)), [notes]);
  const totalBeats = useMemo(() => Math.max(16, Math.ceil(Math.max(scoreDuration, ...notes.map((n) => n.start + n.duration), playheadBeat) + 4)), [notes, playheadBeat, scoreDuration]);
  const canvasW = totalBeats * beatW;
  const sheetW = KEY_W + canvasW;
  const sheetH = HEADER_H + canvasH;
  const rotated = rotation === 90 || rotation === 270;
  const visualW = rotated ? sheetH : sheetW;
  const visualH = rotated ? sheetW : sheetH;
  const selectedNotes = notes.filter((note) => selected.has(note.id));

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
        setPlayStatus("本地 API 未启动，播放和文件列表不可用");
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
        setConfigStatus("无法读取 config.toml");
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
      if (nextBeat >= totalBeats) {
        setPlayheadBeat(totalBeats);
        setIsPlaying(false);
        setPlayStatus("");
        return;
      }
      setPlayheadBeat(nextBeat);
      frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [bpm, isPlaying, totalBeats]);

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
      setDragging({ mode: "playhead" });
      setPlayheadBeat(beat);
      return;
    }
    const snapped = snapBeat(beat);
    setSelectionRange({ start: snapped, end: snapped, active: true });
    setDragging({ mode: "range", startBeat: snapped });
    selectTimeRange(snapped, snapped);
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
    setDragging(null);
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
    setSelectedScorePath(path);
    if (!path) return;
    try {
      const response = await fetch(`/api/score?path=${encodeURIComponent(path)}`);
      if (!response.ok) throw new Error("load failed");
      const data = await response.json();
      const score = data.score ?? data;
      setBpm(Number(data.bpm ?? 120));
      replaceNotes(scoreToNotes(score), false);
      setSelected(new Set());
      setPlayheadBeat(0);
      setPlayStatus("");
    } catch {
      setPlayStatus("读取乐谱失败");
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
    try {
      const response = await fetch("/api/config", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ config: configData }),
      });
      if (!response.ok) throw new Error("save failed");
      const data = await response.json();
      setConfigData(data.config);
      setConfigStatus("已保存 config.toml");
    } catch {
      setConfigStatus("保存失败");
    }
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
      setPlayStatus("请选择一个 .sf2 音色");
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
      setPlayStatus("试听音高失败");
    }
  }

  async function startPreview(startBeat = playheadBeat) {
    if (!selectedFontPath) {
      setPlayStatus("请选择一个 .sf2 音色");
      return;
    }
    await stopPreview();
    const body = {
      score: exportedScore(),
      sf2Path: selectedFontPath,
      startBeat,
      bpm,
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
      setPlayStatus("正在预览");
    } catch (error) {
      setPlayStatus(`播放失败：${error.message}`);
    }
  }

  function handleExport() {
    setExportText(JSON.stringify(exportedScore(), null, 2));
    setShowExport(true);
  }

  function handleImport() {
    try {
      const data = JSON.parse(importText);
      const score = data.score ?? data;
      setBpm(Number(data.bpm ?? 120));
      replaceNotes(scoreToNotes(score), false);
      setSelected(new Set());
      setPlayheadBeat(0);
      setShowImport(false);
      setImportText("");
    } catch {
      setPlayStatus("JSON 格式无效");
    }
  }

  return (
    <div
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
        <Divider />
        {activeView === "editor" && (
          <>
            <ToolbarButton active={tool === "select"} onClick={() => setTool("select")}>Select</ToolbarButton>
            <ToolbarButton active={tool === "draw"} onClick={() => setTool("draw")}>Draw</ToolbarButton>
            <ToolbarButton active={tool === "erase"} onClick={() => setTool("erase")}>Erase</ToolbarButton>
            <button onClick={undo} disabled={!undoStack.length} style={btnStyle(undoStack.length ? C.gridBeat : C.grid, undoStack.length ? C.text : C.textDim)}>Undo</button>
            <button onClick={redo} disabled={!redoStack.length} style={btnStyle(redoStack.length ? C.gridBeat : C.grid, redoStack.length ? C.text : C.textDim)}>Redo</button>
          </>
        )}
        <Divider />
        {activeView === "editor" && (
          <>
            <button onClick={() => (isPlaying ? stopPreview() : startPreview(playheadBeat))} style={btnStyle(isPlaying ? C.danger : C.play, C.bg)}>
              {isPlaying ? "Stop" : "Play"}
            </button>
            <button onClick={() => startPreview(playheadBeat)} style={btnStyle(C.gridBeat, C.text)}>From Line</button>
            <button
              onClick={() => rotateScore(90)}
              onContextMenu={(event) => {
                event.preventDefault();
                rotateScore(-90);
              }}
              title="Left click: counterclockwise. Right click: clockwise."
              style={btnStyle(C.gridBeat, C.text)}
            >
              Rotate {rotation}°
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
              Fixed Line
            </label>
          </>
        )}
        <label style={labelStyle}>BPM</label>
        <input
          type="number"
          min={30}
          max={320}
          value={bpm}
          onChange={(event) => setBpm(Number(event.target.value))}
          style={inputStyle(58)}
        />
        <label style={labelStyle}>SF2</label>
        <select value={selectedFontPath} onChange={(event) => setSelectedFontPath(event.target.value)} style={selectStyle(220)}>
          <option value="">选择音色</option>
          {fontFiles.map((font) => (
            <option key={font.path} value={font.path}>{font.name}</option>
          ))}
        </select>
        <label style={labelStyle}>Score</label>
        <select value={selectedScorePath} onChange={(event) => handleLoadScore(event.target.value)} style={selectStyle(220)}>
          <option value="">选择乐谱</option>
          {scoreFiles.map((score) => (
            <option key={score.path} value={score.path}>{score.name}</option>
          ))}
        </select>
        <Divider />
        <label style={labelStyle}>Zoom</label>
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
        <label style={labelStyle}>Theme</label>
        <select
          value={themeName}
          onChange={(event) => setThemeName(event.target.value)}
          style={selectStyle(150)}
        >
          {Object.entries(THEME_PRESETS).map(([key, theme]) => (
            <option key={key} value={key}>{theme.name}</option>
          ))}
          <option value="custom">Custom</option>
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
            <button onClick={copySelection} style={btnStyle(C.gridBeat, C.text)}>Copy</button>
            <button onClick={deleteSelected} style={btnStyle("#3a1a1a", C.danger)}>Delete ({selected.size})</button>
          </>
        )}
        <button onClick={() => setShowImport(true)} style={outlineButtonStyle}>Import JSON</button>
        <button onClick={handleExport} style={btnStyle(C.accent, C.bg)}>Export JSON</button>
      </div>

      {activeView === "home" && (
        <ConfigHome
          config={configData}
          status={configStatus}
          scoreFiles={scoreFiles}
          fontFiles={fontFiles}
          onChange={updateConfig}
          onSave={saveConfig}
          onOpenEditor={() => setActiveView("editor")}
        />
      )}

      {activeView === "editor" && (
      <>
      <div style={{ flex: 1, display: "flex", minHeight: 0 }}>
        <div style={{ flex: 1, display: "flex", flexDirection: "column", minWidth: 0 }}>
          <div ref={scrollRef} style={{ flex: 1, overflow: "auto", position: "relative", background: C.bg }}>
            <div
              ref={canvasAreaRef}
              onWheel={handleHeaderWheel}
              onMouseDown={handleMouseDown}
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
                  PITCH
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
                            fill={live ? C.live : isSelected ? C.noteSelect : C.noteFill}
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
                      x1={playheadBeat * beatW}
                      y1={0}
                      x2={playheadBeat * beatW}
                      y2={canvasH}
                      stroke={C.play}
                      strokeWidth={2}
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
        <span>{notes.length} notes</span>
        <span>{roundBeat(totalBeats)} beats</span>
        <span>BPM {bpm}</span>
        <span>Line {roundBeat(playheadBeat)}b</span>
        <span>Rotation {rotation}°</span>
        <span>{playheadFixed ? "Fixed line" : "Auto jump"}</span>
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
        <Modal title="Export JSON" onClose={() => setShowExport(false)}>
          <textarea readOnly value={exportText} style={textareaStyle} />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
            <button onClick={() => navigator.clipboard.writeText(exportText)} style={btnStyle(C.grid, C.text)}>Copy</button>
            <button onClick={() => setShowExport(false)} style={btnStyle(C.accent, C.bg)}>Done</button>
          </div>
        </Modal>
      )}

      {showImport && (
        <Modal title="Import JSON" onClose={() => setShowImport(false)}>
          <textarea
            value={importText}
            onChange={(event) => setImportText(event.target.value)}
            placeholder='{ "bpm": 120, "score": [...] }'
            style={textareaStyle}
          />
          <div style={{ display: "flex", justifyContent: "flex-end", gap: 8, marginTop: 8 }}>
            <button onClick={() => setShowImport(false)} style={btnStyle(C.grid, C.text)}>Cancel</button>
            <button onClick={handleImport} style={btnStyle(C.accent, C.bg)}>Load</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

function ConfigHome({ config, status, scoreFiles, fontFiles, onChange, onSave, onOpenEditor }) {
  if (!config) {
    return (
      <div style={homeShellStyle}>
        <div style={homeHeroStyle}>
          <h1 style={homeTitleStyle}>Toccata</h1>
          <p style={homeSubtitleStyle}>正在读取项目配置...</p>
        </div>
      </div>
    );
  }

  const player = config.player ?? {};
  const transcription = config.transcription ?? {};
  const filter = config.filter ?? {};
  const normalize = config.normalize ?? {};

  return (
    <div style={homeShellStyle}>
      <div style={homeHeroStyle}>
        <div>
          <h1 style={homeTitleStyle}>Toccata</h1>
          <p style={homeSubtitleStyle}>调整演奏、转录和清洗参数，然后进入可视化编辑器预览当前乐谱。</p>
        </div>
        <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
          <span style={{ color: status.includes("失败") || status.includes("无法") ? C.danger : C.play, fontSize: 12, minWidth: 120 }}>
            {status}
          </span>
          <button onClick={onSave} style={btnStyle(C.accent, C.bg)}>Save Config</button>
          <button onClick={onOpenEditor} style={btnStyle(C.play, C.bg)}>Open Editor</button>
        </div>
      </div>

      <div style={configGridStyle}>
        <section style={configSectionStyle}>
          <SectionTitle title="Player" />
          <SelectRow
            label="Score"
            value={player.score_path ?? ""}
            options={scoreFiles.map((score) => ({ label: score.name, value: `scores/${score.path}` }))}
            onChange={(value) => onChange("player", "score_path", value)}
          />
          <SelectRow
            label="Sound Font"
            value={player.sf2_path ?? ""}
            options={fontFiles.map((font) => ({ label: font.name, value: `fonts/${font.path}` }))}
            onChange={(value) => onChange("player", "sf2_path", value)}
          />
          <SliderRow label="Release" value={Number(player.release_multiplier ?? 1.5)} min={0.5} max={4} step={0.1} onChange={(value) => onChange("player", "release_multiplier", value)} />
          <SliderRow label="Gain" value={Number(player.gain ?? 0.8)} min={0.1} max={1.5} step={0.05} onChange={(value) => onChange("player", "gain", value)} />
          <SliderRow label="BPM Override" value={Number(player.bpm_override ?? 120)} min={40} max={240} step={1} onChange={(value) => onChange("player", "bpm_override", value)} />
        </section>

        <section style={configSectionStyle}>
          <SectionTitle title="Transcription" />
          <TextRow label="MIDI Path" value={transcription.midi_path ?? ""} onChange={(value) => onChange("transcription", "midi_path", value)} />
          <TextRow label="Raw Output" value={transcription.output_raw_path ?? ""} onChange={(value) => onChange("transcription", "output_raw_path", value)} />
          <TextRow label="Output" value={transcription.output_path ?? ""} onChange={(value) => onChange("transcription", "output_path", value)} />
          <SelectRow
            label="Voice"
            value={transcription.voice_mode ?? "both"}
            options={[
              { label: "Both", value: "both" },
              { label: "Treble", value: "treble" },
              { label: "Bass", value: "bass" },
            ]}
            onChange={(value) => onChange("transcription", "voice_mode", value)}
          />
          <SliderRow label="Split Pitch" value={Number(transcription.split_pitch ?? 60)} min={36} max={84} step={1} onChange={(value) => onChange("transcription", "split_pitch", value)} />
          <SliderRow label="Subdivisions" value={Number(transcription.subdivisions ?? 16)} min={4} max={32} step={1} onChange={(value) => onChange("transcription", "subdivisions", value)} />
          <SliderRow label="Chord Window" value={Number(transcription.chord_tolerance_beats ?? 0.12)} min={0.02} max={0.5} step={0.01} onChange={(value) => onChange("transcription", "chord_tolerance_beats", value)} />
          <SliderRow label="Rest Gap" value={Number(transcription.rest_threshold_beats ?? 0.25)} min={0.05} max={2} step={0.05} onChange={(value) => onChange("transcription", "rest_threshold_beats", value)} />
        </section>

        <section style={configSectionStyle}>
          <SectionTitle title="Filter" />
          <SliderRow label="Min Velocity" value={Number(filter.min_velocity ?? 50)} min={1} max={127} step={1} onChange={(value) => onChange("filter", "min_velocity", value)} />
          <SliderRow label="Decay Window" value={Number(filter.decay_window_sec ?? 0.8)} min={0.1} max={4} step={0.1} onChange={(value) => onChange("filter", "decay_window_sec", value)} />
          <SliderRow label="Drop Ratio" value={Number(filter.velocity_drop_ratio ?? 0.72)} min={0.1} max={1} step={0.01} onChange={(value) => onChange("filter", "velocity_drop_ratio", value)} />
          <SliderRow label="Ghost Floor" value={Number(filter.min_velocity_abs ?? 65)} min={1} max={127} step={1} onChange={(value) => onChange("filter", "min_velocity_abs", value)} />
          <SliderRow label="Merge Gap" value={Number(filter.max_gap_sec ?? 0.25)} min={0.01} max={1.5} step={0.01} onChange={(value) => onChange("filter", "max_gap_sec", value)} />
        </section>

        <section style={configSectionStyle}>
          <SectionTitle title="Normalize" />
          <SliderRow label="Short Rest" value={Number(normalize.short_rest_threshold ?? 0.5)} min={0.05} max={2} step={0.05} onChange={(value) => onChange("normalize", "short_rest_threshold", value)} />
          <SliderRow label="Long Rest" value={Number(normalize.long_rest_threshold ?? 2)} min={0.5} max={8} step={0.1} onChange={(value) => onChange("normalize", "long_rest_threshold", value)} />
          <SliderRow label="Min Note" value={Number(normalize.min_note_duration ?? 0.2)} min={0.02} max={1} step={0.01} onChange={(value) => onChange("normalize", "min_note_duration", value)} />
        </section>
      </div>
    </div>
  );
}

function SectionTitle({ title }) {
  return <h2 style={{ margin: "0 0 12px", color: C.accent, fontSize: 14, letterSpacing: "0.08em" }}>{title}</h2>;
}

function SliderRow({ label, value, min, max, step, onChange }) {
  return (
    <label style={controlRowStyle}>
      <span style={controlLabelStyle}>{label}</span>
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

function SelectRow({ label, value, options, onChange }) {
  return (
    <label style={controlRowStyle}>
      <span style={controlLabelStyle}>{label}</span>
      <select value={value} onChange={(event) => onChange(event.target.value)} style={{ ...selectStyle(260), flex: 1, maxWidth: "none" }}>
        <option value={value}>{value || "Select"}</option>
        {options.map((option) => (
          <option key={option.value} value={option.value}>{option.label}</option>
        ))}
      </select>
    </label>
  );
}

function TextRow({ label, value, onChange }) {
  return (
    <label style={controlRowStyle}>
      <span style={controlLabelStyle}>{label}</span>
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

function ToolbarButton({ active, onClick, children }) {
  return (
    <button onClick={onClick} style={btnStyle(active ? C.accent : C.gridBeat, active ? C.bg : C.text)}>
      {children}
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
      <div style={{ width: 540, maxWidth: "92vw", background: C.surface, border: `1px solid ${C.gridBeat}`, borderRadius: 8, padding: 18 }}>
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
  transition: "transform 160ms ease, border-color 160ms ease",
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
