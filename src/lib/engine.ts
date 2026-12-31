import { epd } from './chess'

/** Result of one search. `cp` is from the side to move; mates are mapped to large values. */
export type Analysis = {
  cp: number
  mate: number | null
  best: string
  depth: number
  /** The expected line in UCI moves. It starts with `best`. */
  pv: string[]
}

export type AnalyseOptions = { nodes: number; move?: string }

export type Analyse = (fen: string, options: AnalyseOptions) => Promise<Analysis>

export type Judgement = {
  /** Centipawns, side to move, after the move that was judged. */
  cp: number
  best: string
  bestCp: number
  /** Win chance given up compared with the best move, in percentage points. */
  loss: number
}

export type Judge = (fen: string, uci: string) => Promise<Judgement>

const ENGINE_JS = '/engine/stockfish-19-lite-single.js'
const ENGINE_WASM = '/engine/stockfish-19-lite-single.wasm'
const START_TIMEOUT = 30_000
export const MATE_CP = 10_000

/** About depth 15 in opening positions. */
export const QUICK_NODES = 60_000
/** Used before a move is called weak, so a shallow search cannot condemn it alone. */
export const CONFIRM_NODES = 300_000

/** Same cut-offs as Lichess: inaccuracy, mistake and blunder. */
export const WEAK_LOSS = 5
export const MISTAKE_LOSS = 10
export const BLUNDER_LOSS = 15

/** Win chance in percent, using the curve Lichess fitted to its own games. */
export const winChance = (cp: number) => {
  const capped = Math.max(-1000, Math.min(1000, cp))
  return 100 / (1 + Math.exp(-0.00368208 * capped))
}

export const severity = (loss: number) =>
  loss >= BLUNDER_LOSS ? 'blunder' : loss >= MISTAKE_LOSS ? 'mistake' : loss >= WEAK_LOSS ? 'inaccuracy' : null

/** Formats a score from White's point of view, as chess sites do. */
export function formatEval(cp: number, whiteToMove: boolean): string {
  const white = whiteToMove ? cp : -cp
  if (Math.abs(white) >= MATE_CP - 1000) return `${white > 0 ? '' : '−'}M${MATE_CP - Math.abs(white)}`
  const text = (Math.abs(white) / 100).toFixed(1)
  if (text === '0.0') return text
  return `${white > 0 ? '+' : '−'}${text}`
}

export function parseSearch(lines: string[]): Analysis | null {
  const best = lines[lines.length - 1]?.match(/^bestmove (\S+)/)?.[1]
  if (!best || best === '(none)') return null
  for (let i = lines.length - 2; i >= 0; i--) {
    const m = lines[i].match(/^info .*?\bdepth (\d+)\b.*\bscore (cp|mate) (-?\d+)(?! (?:lower|upper)bound)\b/)
    if (!m) continue
    const value = Number(m[3])
    const mate = m[2] === 'mate' ? value : null
    const cp = mate === null ? value : mate > 0 ? MATE_CP - mate : -MATE_CP - mate
    const pv = lines[i].match(/ pv (.+)$/)?.[1].trim().split(/\s+/) ?? []
    return { cp, mate, best, depth: Number(m[1]), pv: pv[0] === best ? pv : [best] }
  }
  return null
}

/** Judges moves against the best one. Results are cached by position. */
export function createJudge(analyse: Analyse): Judge {
  const searches = new Map<string, Promise<Analysis>>()
  const search = (fen: string, nodes: number, move?: string) => {
    const key = `${epd(fen)}|${nodes}|${move ?? ''}`
    let found = searches.get(key)
    if (!found) {
      found = analyse(fen, { nodes, move })
      searches.set(key, found)
    }
    return found
  }
  const compare = async (fen: string, uci: string, nodes: number): Promise<Judgement> => {
    const best = await search(fen, nodes)
    if (best.best === uci) return { cp: best.cp, best: uci, bestCp: best.cp, loss: 0 }
    const played = await search(fen, nodes, uci)
    return {
      cp: played.cp,
      best: best.best,
      bestCp: best.cp,
      loss: Math.max(0, winChance(best.cp) - winChance(played.cp)),
    }
  }
  return async (fen, uci) => {
    const quick = await compare(fen, uci, QUICK_NODES)
    return quick.loss < WEAK_LOSS ? quick : compare(fen, uci, CONFIRM_NODES)
  }
}

type Job = {
  fen: string
  options: AnalyseOptions
  resolve: (a: Analysis) => void
  reject: (e: Error) => void
}

export type Engine = { analyse: Analyse; close: () => void }

export const aborted = (e: unknown) => e instanceof DOMException && e.name === 'AbortError'

/** Half the cores, so the page stays responsive. */
export const poolSize = () => Math.max(1, Math.min(4, Math.floor((navigator.hardwareConcurrency || 2) / 2)))

/** Starts Stockfish in `size` web workers. Call `close` to stop them and reject unfinished work. */
export function startEngine(size = 1): Engine {
  const queue: Job[] = []
  const running = new Set<Job>()
  const workers: Worker[] = []
  const idle: ((job: Job) => void)[] = []
  let failure: Error | null = null

  const stop = (error: Error) => {
    if (failure) return
    failure = error
    clearTimeout(timer)
    workers.forEach((w) => w.terminate())
    for (const job of [...queue, ...running]) job.reject(error)
    queue.length = 0
    running.clear()
  }

  const timer = setTimeout(() => stop(new Error('Stockfish did not start.')), START_TIMEOUT)

  const next = () => {
    while (queue.length && idle.length) idle.pop()!(queue.shift()!)
  }

  const spawn = () => {
    const worker = new Worker(ENGINE_JS)
    workers.push(worker)
    let job: Job | null = null
    let lines: string[] = []

    const run = (value: Job) => {
      job = value
      lines = []
      running.add(value)
      // A clean hash table makes every result repeatable.
      worker.postMessage('ucinewgame')
      worker.postMessage(`position fen ${value.fen}`)
      const only = value.options.move ? ` searchmoves ${value.options.move}` : ''
      worker.postMessage(`go nodes ${value.options.nodes}${only}`)
    }

    worker.onerror = () => stop(new Error('Stockfish stopped unexpectedly.'))
    worker.onmessage = (event: MessageEvent<unknown>) => {
      if (typeof event.data !== 'string') return
      const line = event.data
      if (line === 'uciok') {
        clearTimeout(timer)
        idle.push(run)
        next()
        return
      }
      if (!job) return
      lines.push(line)
      if (!line.startsWith('bestmove')) return
      const done = job
      job = null
      running.delete(done)
      const result = parseSearch(lines)
      if (result) done.resolve(result)
      else done.reject(new Error('Stockfish found no move in this position.'))
      idle.push(run)
      next()
    }
    worker.postMessage('uci')
  }

  // The worker cannot report a failed download, so fetch the engine here first. It is then cached.
  fetch(ENGINE_WASM)
    .then(async (res) => {
      if (!res.ok) throw new Error(String(res.status))
      await res.arrayBuffer()
      if (failure) return
      for (let i = 0; i < size; i++) spawn()
    })
    .catch(() => stop(new Error('Stockfish could not be loaded. Check your connection and try again.')))

  return {
    analyse: (fen, options) =>
      new Promise((resolve, reject) => {
        if (failure) {
          reject(failure)
          return
        }
        queue.push({ fen, options, resolve, reject })
        next()
      }),
    close: () => stop(new DOMException('Stopped', 'AbortError')),
  }
}
