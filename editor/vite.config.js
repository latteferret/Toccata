import { spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const projectRoot = path.resolve(__dirname, '..')
const scoresRoot = path.join(projectRoot, 'scores')
const fontsRoot = path.join(projectRoot, 'fonts')
const configPath = path.join(projectRoot, 'config.toml')
const playbackPath = path.join(projectRoot, '.toccata_playback.json')
const runtimePath = path.join(projectRoot, '.toccata_backend.json')
const controlPath = path.join(projectRoot, '.toccata_control.json')
const previewScript = path.join(__dirname, 'preview_player.py')
const previewScorePath = path.join(os.tmpdir(), 'toccata-editor-preview-score.json')
const previewNoteScorePath = path.join(os.tmpdir(), 'toccata-editor-preview-note-score.json')
const runtimeHeartbeatTimeoutSeconds = 1.2

let previewProcess = null
let previewNoteProcess = null
let keyboardProcess = null
let keyboardSignature = null

function toWebPath(filePath) {
  return filePath.split(path.sep).join('/')
}

function listFiles(root, extension) {
  if (!fs.existsSync(root)) return []
  const files = []
  const visit = (dir) => {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        visit(fullPath)
      } else if (entry.isFile()
        && entry.name.toLowerCase().endsWith(extension)
        && !/\.(source|edits)\.json$/i.test(entry.name)) {   // 旁挂文件不算乐谱
        const relativePath = toWebPath(path.relative(root, fullPath))
        files.push({ name: entry.name, path: relativePath })
      }
    }
  }
  visit(root)
  return files.sort((a, b) => a.path.localeCompare(b.path))
}

function safeJoin(root, relativePath) {
  const resolved = path.resolve(root, relativePath ?? '')
  if (resolved !== root && !resolved.startsWith(root + path.sep)) {
    throw new Error('Path is outside project root')
  }
  return resolved
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', (chunk) => {
      body += chunk
      if (body.length > 20 * 1024 * 1024) {
        reject(new Error('Request body is too large'))
        req.destroy()
      }
    })
    req.on('end', () => resolve(body ? JSON.parse(body) : {}))
    req.on('error', reject)
  })
}

function sendJson(res, status, data) {
  res.statusCode = status
  res.setHeader('Content-Type', 'application/json; charset=utf-8')
  res.end(JSON.stringify(data))
}

function stopPreviewProcess() {
  if (previewProcess && !previewProcess.killed) {
    previewProcess.kill()
  }
  previewProcess = null
  stopKeyboardProcess()
}

function stopPreviewNoteProcess() {
  if (previewNoteProcess && !previewNoteProcess.killed) {
    previewNoteProcess.kill()
  }
  previewNoteProcess = null
}

// The piano keys share one long-lived synth. Spawning a player for every
// pointermove costs hundreds of milliseconds and was the reason dragging felt
// heavy compared with pressing a key once.
function stopKeyboardProcess() {
  const child = keyboardProcess
  keyboardProcess = null
  keyboardSignature = null
  if (!child || child.exitCode !== null) return
  try {
    child.stdin.write(`${JSON.stringify({ action: 'quit' })}\n`)
    child.stdin.end()
  } catch {
    // The process may have exited between the check and the write.
  }
  const timer = setTimeout(() => {
    if (child.exitCode === null) child.kill()
  }, 300)
  timer.unref?.()
}

function ensureKeyboardProcess(sf2Path, gain) {
  const signature = `${path.resolve(sf2Path)}|${gain}`
  if (keyboardProcess && keyboardProcess.exitCode === null
    && !keyboardProcess.killed && keyboardSignature === signature) {
    return keyboardProcess
  }
  stopKeyboardProcess()
  const child = spawn(findPython(), [
    previewScript,
    previewScorePath,
    sf2Path,
    '--keyboard',
    '--gain',
    String(gain),
  ], {
    cwd: projectRoot,
    stdio: ['pipe', 'pipe', 'pipe'],
    windowsHide: true,
  })
  keyboardProcess = child
  keyboardSignature = signature
  child.stdout.on('data', (chunk) => console.log(chunk.toString().trim()))
  child.stderr.on('data', (chunk) => console.error(chunk.toString().trim()))
  child.stdin.on('error', () => {})
  child.on('exit', () => {
    if (keyboardProcess === child) {
      keyboardProcess = null
      keyboardSignature = null
    }
  })
  return child
}

function sendKeyboardCommand(command) {
  const child = keyboardProcess
  if (!child || child.exitCode !== null || child.killed || !child.stdin.writable) return false
  child.stdin.write(`${JSON.stringify(command)}\n`)
  return true
}

function readBackendRuntime() {
  try {
    const state = JSON.parse(fs.readFileSync(runtimePath, 'utf8'))
    const age = Date.now() / 1000 - Number(state.time ?? 0)
    const active = state.running === true && Number.isFinite(age) && age >= -1 && age <= runtimeHeartbeatTimeoutSeconds
    return { ...state, active }
  } catch {
    return null
  }
}

function requestBackendStop() {
  const temporary = `${controlPath}.${process.pid}.tmp`
  const request = {
    action: 'stop',
    requested_at: Date.now() / 1000,
    request_id: `${Date.now()}-${Math.random().toString(16).slice(2)}`,
  }
  try {
    fs.writeFileSync(temporary, JSON.stringify(request), 'utf8')
    fs.renameSync(temporary, controlPath)
  } finally {
    try {
      if (fs.existsSync(temporary)) fs.unlinkSync(temporary)
    } catch {}
  }
}

function findPython() {
  const candidates = [
    path.join(projectRoot, '.venv', 'bin', 'python'),          // Linux / macOS
    path.join(projectRoot, '.venv', 'Scripts', 'python.exe'),  // Windows
  ]
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) return candidate
  }
  return process.env.PYTHON ?? 'python'
}

function runPreviewTranscribe(midiRel, overrides) {
  return new Promise((resolve, reject) => {
    const stamp = `${Date.now()}-${Math.random().toString(16).slice(2)}`
    const paramsPath = path.join(os.tmpdir(), `toccata-preview-${stamp}.json`)
    const outPath = path.join(os.tmpdir(), `toccata-preview-${stamp}.out.json`)
    fs.writeFileSync(paramsPath, JSON.stringify({
      midi: safeJoin(projectRoot, midiRel),
      out: outPath,
      overrides: overrides ?? {},
    }), 'utf8')

    const child = spawn(findPython(), [path.join(projectRoot, 'preview_transcribe.py'), paramsPath], {
      cwd: projectRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let message = ''
    child.stdout.on('data', (chunk) => { message += chunk.toString() })
    child.stderr.on('data', (chunk) => { message += chunk.toString() })
    child.on('error', reject)
    child.on('exit', (code) => {
      try {
        if (code !== 0) throw new Error(message.trim() || `preview exited with ${code}`)
        resolve(JSON.parse(fs.readFileSync(outPath, 'utf8')))
      } catch (error) {
        reject(error)
      } finally {
        try { fs.unlinkSync(paramsPath) } catch {}
        try { fs.unlinkSync(outPath) } catch {}
      }
    })
  })
}

function runTranscription() {
  return new Promise((resolve, reject) => {
    const child = spawn(findPython(), [path.join(projectRoot, 'transcription.py')], {
      cwd: projectRoot,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    })
    let output = ''
    child.stdout.on('data', (chunk) => { output += chunk.toString() })
    child.stderr.on('data', (chunk) => { output += chunk.toString() })
    child.on('error', reject)
    child.on('exit', (code) => resolve({ code, output }))
  })
}

function parseTomlValue(value) {
  const trimmed = value.trim()
  if ((trimmed.startsWith('"') && trimmed.endsWith('"')) || (trimmed.startsWith("'") && trimmed.endsWith("'"))) {
    return trimmed.slice(1, -1)
  }
  if (trimmed === 'true') return true
  if (trimmed === 'false') return false
  const number = Number(trimmed)
  return Number.isFinite(number) ? number : trimmed
}

function readConfigToml() {
  const text = fs.readFileSync(configPath, 'utf8')
  const config = {}
  let section = null
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (!line || line.startsWith('#')) continue
    const sectionMatch = line.match(/^\[([^\]]+)\]$/)
    if (sectionMatch) {
      section = sectionMatch[1]
      config[section] = config[section] ?? {}
      continue
    }
    const equals = line.indexOf('=')
    if (section && equals > -1) {
      const key = line.slice(0, equals).trim()
      const value = line.slice(equals + 1).split('#')[0].trim()
      config[section][key] = parseTomlValue(value)
    }
  }
  return config
}

function formatTomlValue(value) {
  if (typeof value === 'number') return String(value)
  if (typeof value === 'boolean') return value ? 'true' : 'false'
  return JSON.stringify(String(value))
}

function writeConfigToml(config) {
  // 保持已知段的顺序，但必须把任意未知/新增段（如 performance、segment）也写回去，
  // 否则前端保存一次就会把它们整段丢掉。
  const preferred = ['player', 'performance', 'transcription', 'transcription_points', 'segment', 'segment_points', 'filter', 'filter_points', 'normalize', 'normalize_points']
  // 旧标签页保存时可能还没加载到新字段：用磁盘上已有配置补齐缺失的段/键，
  // 避免一次保存把新加的配置项（如 score_path_points、*_points）抹掉。
  try {
    const existing = readConfigToml()
    for (const [section, values] of Object.entries(existing)) {
      if (!config[section]) config[section] = { ...values }
      else {
        for (const [key, value] of Object.entries(values)) {
          if (!(key in config[section])) config[section][key] = value
        }
      }
    }
  } catch {}

  const order = [
    ...preferred.filter((section) => config[section]),
    ...Object.keys(config).filter((section) => !preferred.includes(section)),
  ]

  const lines = []
  for (const section of order) {
    lines.push(`[${section}]`)
    for (const [key, value] of Object.entries(config[section])) {
      lines.push(`${key} = ${formatTomlValue(value)}`)
    }
    lines.push('')
  }
  // 先写临时文件再原子替换：正在运行的 Toccata 轮询配置时不会读到半份 TOML。
  const tempPath = `${configPath}.${process.pid}.tmp`
  try {
    fs.writeFileSync(tempPath, lines.join('\n'), 'utf8')
    fs.renameSync(tempPath, configPath)
  } finally {
    try {
      if (fs.existsSync(tempPath)) fs.unlinkSync(tempPath)
    } catch {}
  }
}

function toccataApiPlugin() {
  return {
    name: 'toccata-editor-api',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = new URL(req.url, 'http://localhost')
        try {
          if (req.method === 'GET' && url.pathname === '/api/scores') {
            sendJson(res, 200, { scores: listFiles(scoresRoot, '.json') })
            return
          }

          if (req.method === 'GET' && url.pathname === '/api/fonts') {
            sendJson(res, 200, { fonts: listFiles(fontsRoot, '.sf2') })
            return
          }

          if (req.method === 'GET' && url.pathname === '/api/score') {
            const scorePath = safeJoin(scoresRoot, url.searchParams.get('path'))
            const data = JSON.parse(fs.readFileSync(scorePath, 'utf8'))
            sendJson(res, 200, data)
            return
          }

          // 原始 MIDI 旁挂数据：给编辑器做"对照补音"
          if (req.method === 'GET' && url.pathname === '/api/source') {
            const scorePath = safeJoin(scoresRoot, url.searchParams.get('path'))
            const sourcePath = scorePath.replace(/\.json$/i, '.source.json')
            if (!fs.existsSync(sourcePath)) {
              sendJson(res, 404, {
                error: 'source sidecar not found',
                hint: '重新运行 transcription.py 会生成 scores/xxx.source.json',
                expected: path.relative(projectRoot, sourcePath),
              })
              return
            }
            sendJson(res, 200, JSON.parse(fs.readFileSync(sourcePath, 'utf8')))
            return
          }

          if (req.method === 'GET' && url.pathname === '/api/config') {
            sendJson(res, 200, { config: readConfigToml() })
            return
          }

          if (req.method === 'GET' && url.pathname === '/api/playback') {
            let playback = null
            if (fs.existsSync(playbackPath)) {
              try {
                playback = JSON.parse(fs.readFileSync(playbackPath, 'utf8'))
              } catch {
                // 下一个轮询周期再读；后端用原子替换写快照。
              }
            }
            sendJson(res, 200, { playback, backend: readBackendRuntime() })
            return
          }

          if (req.method === 'POST' && url.pathname === '/api/backend/stop') {
            const running = readBackendRuntime()?.active === true
            if (running) requestBackendStop()
            sendJson(res, 200, { ok: true, stopping: running })
            return
          }

          // 手工补音：把"添加音符"的操作存成 sidecar，下次重新解析时自动套用
          if (req.method === 'POST' && url.pathname === '/api/edits') {
            const body = await readBody(req)
            const scorePath = safeJoin(scoresRoot, body.path)
            const editsPath = scorePath.replace(/\.json$/i, '.edits.json')
            let edits = { add: [] }
            if (fs.existsSync(editsPath)) {
              edits = JSON.parse(fs.readFileSync(editsPath, 'utf8'))
              edits.add = edits.add ?? []
            }
            const edit = body.edit ?? {}
            if (!edit.pitch && !(edit.notes && edit.notes.length)) {
              sendJson(res, 400, { error: 'edit 需要 pitch 或 notes' })
              return
            }
            edits.add.push({
              start: Number(edit.start ?? 0),
              pitch: edit.pitch,
              notes: edit.notes,
              duration: Number(edit.duration ?? 1),
              velocity: Number(edit.velocity ?? 80),
            })
            fs.writeFileSync(editsPath, JSON.stringify(edits, null, 2), 'utf8')
            sendJson(res, 200, { ok: true, path: path.relative(root, editsPath), count: edits.add.length })
            return
          }

          if (req.method === 'POST' && url.pathname === '/api/config') {
            const body = await readBody(req)
            writeConfigToml(body.config ?? {})
            sendJson(res, 200, { ok: true, config: readConfigToml() })
            return
          }

          // 解析预览：用给定参数重跑一次，返回乐谱（不写 scores/）
          if (req.method === 'POST' && url.pathname === '/api/preview/transcribe') {
            const body = await readBody(req)
            const midiRel = body.midi ?? readConfigToml().transcription?.midi_path
            try {
              const score = await runPreviewTranscribe(midiRel, body.overrides ?? {})
              sendJson(res, 200, score)
            } catch (error) {
              sendJson(res, 500, { error: String(error?.message ?? error) })
            }
            return
          }

          // 运行 transcription.py：前端一键转谱
          if (req.method === 'POST' && url.pathname === '/api/transcribe') {
            try {
              const result = await runTranscription()
              sendJson(res, result.code === 0 ? 200 : 500, {
                ok: result.code === 0,
                code: result.code,
                output: result.output,
              })
            } catch (error) {
              sendJson(res, 500, { ok: false, error: String(error?.message ?? error), output: '' })
            }
            return
          }

          if (req.method === 'POST' && url.pathname === '/api/preview/stop') {
            stopPreviewProcess()
            sendJson(res, 200, { ok: true })
            return
          }

          if (req.method === 'POST' && url.pathname === '/api/preview/play') {
            const body = await readBody(req)
            if (readBackendRuntime()?.active) {
              sendJson(res, 409, { error: 'PyCharm 正在演奏，请先停止后端播放' })
              return
            }
            const sf2Path = safeJoin(fontsRoot, body.sf2Path)
            fs.writeFileSync(previewScorePath, JSON.stringify(body.score, null, 2), 'utf8')
            stopPreviewProcess()

            previewProcess = spawn(findPython(), [
              previewScript,
              previewScorePath,
              sf2Path,
              '--start-beat',
              String(Number(body.startBeat ?? 0)),
              '--bpm',
              String(Number(body.bpm ?? body.score?.bpm ?? 120)),
              '--gain',
              String(Number(body.gain ?? 0.8)),
              '--release-multiplier',
              String(Number(body.releaseMultiplier ?? 1.5)),
            ], {
              cwd: projectRoot,
              stdio: ['ignore', 'pipe', 'pipe'],
              windowsHide: true,
            })

            previewProcess.stdout.on('data', (chunk) => server.config.logger.info(chunk.toString().trim()))
            previewProcess.stderr.on('data', (chunk) => server.config.logger.error(chunk.toString().trim()))
            previewProcess.on('exit', () => {
              previewProcess = null
            })

            sendJson(res, 200, { ok: true })
            return
          }

          if (req.method === 'POST' && url.pathname === '/api/preview/note') {
            const body = await readBody(req)
            if (readBackendRuntime()?.active) {
              sendJson(res, 409, { error: 'PyCharm 正在演奏，请先停止后端播放' })
              return
            }
            const sf2Path = safeJoin(fontsRoot, body.sf2Path)
            fs.writeFileSync(previewNoteScorePath, JSON.stringify({ bpm: 120, score: [] }), 'utf8')
            stopPreviewNoteProcess()

            previewNoteProcess = spawn(findPython(), [
              previewScript,
              previewNoteScorePath,
              sf2Path,
              '--single-note',
              String(body.note ?? 'C4'),
              '--duration',
              String(Number(body.duration ?? 0.55)),
            ], {
              cwd: projectRoot,
              stdio: ['ignore', 'pipe', 'pipe'],
              windowsHide: true,
            })

            previewNoteProcess.stdout.on('data', (chunk) => server.config.logger.info(chunk.toString().trim()))
            previewNoteProcess.stderr.on('data', (chunk) => server.config.logger.error(chunk.toString().trim()))
            previewNoteProcess.on('exit', () => {
              previewNoteProcess = null
            })

            sendJson(res, 200, { ok: true })
            return
          }

          if (req.method === 'POST' && url.pathname === '/api/preview/key') {
            const body = await readBody(req)
            const action = String(body.action ?? '')
            if (['panic', 'all-off'].includes(action)) {
              stopKeyboardProcess()
              sendJson(res, 200, { ok: true })
              return
            }
            if (action === 'up') {
              sendKeyboardCommand({ action: 'up', midi: Math.round(Number(body.midi)) })
              sendJson(res, 200, { ok: true })
              return
            }
            if (!['down', 'move'].includes(action)) {
              sendJson(res, 400, { error: 'Unknown keyboard action' })
              return
            }
            if (readBackendRuntime()?.active) {
              sendJson(res, 409, { error: 'PyCharm 正在演奏，请先停止后端播放' })
              return
            }
            const midi = Math.round(Number(action === 'move' ? body.from : body.midi))
            const target = Math.round(Number(body.to))
            if (!Number.isFinite(midi)) {
              sendJson(res, 400, { error: 'Invalid MIDI note' })
              return
            }
            if (!Number.isFinite(target) && action === 'move') {
              sendKeyboardCommand({ action: 'up', midi })
              sendJson(res, 200, { ok: true })
              return
            }
            const sf2Path = safeJoin(fontsRoot, body.sf2Path)
            if (!fs.existsSync(sf2Path)) {
              sendJson(res, 404, { error: 'SF2 文件不存在' })
              return
            }
            const gain = Math.max(0.05, Math.min(2, Number(body.gain ?? 0.8)))
            ensureKeyboardProcess(sf2Path, gain)
            const velocity = Math.max(1, Math.min(127, Math.round(Number(body.velocity ?? 100))))
            const sent = sendKeyboardCommand(action === 'move'
              ? { action: 'move', from: midi, to: target, velocity }
              : { action: 'down', midi, velocity })
            sendJson(res, sent ? 200 : 503, sent ? { ok: true } : { error: '键盘合成器尚未准备好' })
            return
          }
        } catch (error) {
          sendJson(res, 500, { error: error.message })
          return
        }
        next()
      })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), toccataApiPlugin()],
})
