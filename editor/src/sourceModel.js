// 解析预览的"即时层"模型：把 transcription.py 的过滤规则镜像到前端。
//
// 为什么要镜像：拖动滑块时不可能每次都跑 Python（≥0.5s），但过滤阶段对每个音
// 是**独立判定**——只依赖它自己的力度、时值、音区——所以前端可以立刻算出
// 每个音的生死，做淡入淡出；松开滑块后再调 /api/preview/transcribe 拿精确结果。
//
// ★ 这里的规则必须和 transcription.py 保持一致，改一边要同步改另一边：
//   pitch_floor()            ↔ pitchFloor()
//   velocity_normalize       ↔ normalizeVelocities()
//   filter_noise()           ↔ passesFilter()

export const DEFAULT_FILTER = {
  minVelocity: 40,          // config.toml: [filter] min_velocity
  usePitchWeightedFloor: true,
  longNoteSec: 0.5,         // noise_long_note_sec
  longNoteVelocityRatio: 0.6,
  longNoteMinVelocity: 18,
  longNoteHardSec: 1.0,
  velocityNormalize: true,  // velocity_normalize
  velocityNormalizeTarget: 80,
}

/** 各音区的最低力度（对应 transcription.pitch_floor） */
export function pitchFloor(pitch, minVelocity = 40, weighted = true) {
  if (!weighted) return minVelocity
  if (pitch < 48) return 60      // C1~B2
  if (pitch < 60) return 55      // C3~B3
  if (pitch < 84) return minVelocity  // C4~B5
  return 40                      // C6+
}

/** 按全曲力度中位数缩放到固定基准（对应 velocity_normalize） */
export function normalizeVelocities(notes, target = 80) {
  const values = notes.map((n) => n.velocity).slice().sort((a, b) => a - b)
  if (!values.length) return notes
  const mid = values.length >> 1
  const median = values.length % 2 ? values[mid] : (values[mid - 1] + values[mid]) / 2
  if (!median) return notes
  const scale = target / median
  return notes.map((n) => ({ ...n, velocity: Math.max(1, Math.min(127, Math.round(n.velocity * scale))) }))
}

/**
 * 单个音能否通过噪声过滤。
 * 返回 { pass, reason } —— reason 用于 UI 提示"为什么这个音消失了"。
 */
export function passesFilter(note, filter = DEFAULT_FILTER, beatDuration = 0.5) {
  const durationSec = (note.duration ?? 0) * beatDuration
  const floor = pitchFloor(note.midi ?? 60, filter.minVelocity, filter.usePitchWeightedFloor)

  if (durationSec < 0.05) {
    return { pass: false, reason: 'too-short' }
  }
  if (note.velocity >= floor) {
    return { pass: true, reason: 'velocity' }
  }
  // 长音豁免：长而轻的音是弱奏真音符，不是噪声
  // 超长音（≥ hardSec）：持续这么久只能是真音符，弱到也能保留
  if (durationSec >= (filter.longNoteHardSec ?? 1.0)
      && note.velocity >= (filter.longNoteMinVelocity ?? 18)) {
    return { pass: true, reason: 'very-long' }
  }
  // 长音：按音区下限 × 比例判定（比例滑块在这条上起作用）
  if (durationSec >= filter.longNoteSec
      && note.velocity >= floor * filter.longNoteVelocityRatio) {
    return { pass: true, reason: 'long-note' }
  }
  return { pass: false, reason: 'low-velocity' }
}

/** 原始音是否已被乐谱"覆盖"（同音高 + 时间窗重叠） */
export function isCovered(srcNote, scoreNotes, tolerance = 0.25) {
  const tol = Number(tolerance) || 0
  return scoreNotes.some((n) =>
    n.pitch === srcNote.pitch &&
    srcNote.start >= n.start - tol &&
    srcNote.start <= n.start + n.duration + tol
  )
}

/** 一次性给所有原始音打上判定结果，供 UI 做淡入淡出 */
export function evaluateSource(sourceNotes, filter, beatDuration = 0.5) {
  const normalized = filter.velocityNormalize
    ? normalizeVelocities(sourceNotes, filter.velocityNormalizeTarget)
    : sourceNotes
  return normalized.map((n) => ({ ...n, ...passesFilter(n, filter, beatDuration) }))
}
