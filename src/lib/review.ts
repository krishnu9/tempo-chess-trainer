import { Chess } from 'chess.js'
import { START_FEN, turn } from './chess'
import { CONFIRM_NODES, MATE_CP, MISTAKE_LOSS, QUICK_NODES, WEAK_LOSS, winChance, type Analyse } from './engine'
import type { PlayedGame } from './games'

/** One of your moves that gave up 10 or more points of win chance. */
export type Moment = {
  /** Index of your move in the game's `sans`. */
  ply: number
  /** Centipawns from your side: after your move, and after the best one. */
  cp: number
  bestCp: number
  loss: number
  /** The line Stockfish wanted, starting with your better move. UCI moves. */
  best: string[]
  /** The expected line after the move you played, starting with the opponent's reply. */
  reply: string[]
  /** True when your opponent's next move gave the advantage back. */
  escaped: boolean
}

/** Kept small, because it is stored for every reviewed game. */
export type Review = {
  /** Centipawns from White's side, before the first move and after each move. */
  evals: number[]
  moments: Moment[]
  inaccuracies: number
}

const LINE = 12

export type Ply = { san: string; uci: string; before: string; after: string }

export function replayGame(sans: string[]) {
  const chess = new Chess()
  const plies: Ply[] = []
  for (const san of sans) {
    const before = chess.fen()
    try {
      const m = chess.move(san)
      plies.push({ san: m.san, uci: m.from + m.to + (m.promotion ?? ''), before, after: chess.fen() })
    } catch {
      break
    }
  }
  // Repetition needs the whole game, so it is read here and not from the last position.
  const end = chess.isCheckmate() ? ('mate' as const) : chess.isDraw() ? ('draw' as const) : null
  return { plies, end }
}

/** Searches every position once, then looks again, deeper, at each of your moves that seems bad. */
export async function reviewGame(
  game: Pick<PlayedGame, 'sans' | 'side'>,
  analyse: Analyse,
  onProgress?: (done: number, total: number) => void,
): Promise<Review> {
  const { plies, end } = replayGame(game.sans)
  const fens = [START_FEN, ...plies.map((p) => p.after)]
  let done = 0
  const quick = await Promise.all(
    fens.map(async (fen, i) => {
      const over = end && i === fens.length - 1
      const found = over
        ? { cp: end === 'mate' ? -MATE_CP : 0, best: '' }
        : await analyse(fen, { nodes: QUICK_NODES })
      onProgress?.(++done, fens.length)
      return { cp: found.cp, best: found.best }
    }),
  )
  const lost = (i: number) =>
    plies[i] && quick[i].best !== plies[i].uci
      ? Math.max(0, winChance(quick[i].cp) - winChance(-quick[i + 1].cp))
      : 0

  let inaccuracies = 0
  const judged = await Promise.all(
    plies.map(async (ply, i): Promise<Moment | null> => {
      if (turn(ply.before) !== game.side || lost(i) < WEAK_LOSS) return null
      if (lost(i) < MISTAKE_LOSS) {
        inaccuracies++
        return null
      }
      const over = end && i === plies.length - 1
      const [best, played] = await Promise.all([
        analyse(ply.before, { nodes: CONFIRM_NODES }),
        over ? null : analyse(ply.before, { nodes: CONFIRM_NODES, move: ply.uci }),
      ])
      const cp = played ? played.cp : -quick[i + 1].cp
      const loss = best.best === ply.uci && !over ? 0 : winChance(best.cp) - winChance(cp)
      if (loss < MISTAKE_LOSS) {
        if (loss >= WEAK_LOSS) inaccuracies++
        return null
      }
      return {
        ply: i,
        cp,
        bestCp: best.cp,
        loss: Math.round(loss),
        best: best.pv.slice(0, LINE),
        reply: played?.pv.slice(1, LINE + 1) ?? [],
        escaped: lost(i + 1) >= MISTAKE_LOSS,
      }
    }),
  )
  return {
    evals: quick.map(({ cp }, i) => (i % 2 ? 0 - cp : cp)),
    moments: judged.filter((m) => m !== null),
    inaccuracies,
  }
}
