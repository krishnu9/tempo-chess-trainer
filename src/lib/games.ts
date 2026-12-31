import { Chess } from 'chess.js'
import { START_FEN, epd, turn } from './chess'
import { walk } from './tree'
import type { Repertoire, Side, TreeNode } from './types'

export type Site = 'lichess' | 'chesscom'
export type Speed = 'bullet' | 'blitz' | 'rapid' | 'classical' | 'daily'
export type Outcome = 'win' | 'draw' | 'loss'

export type PlayedGame = {
  id: string
  site: Site
  url: string
  ts: number
  speed: Speed
  side: Side
  opponent: string
  opponentRating?: number
  outcome: Outcome
  sans: string[]
  /** False or missing on games saved by older versions, which kept 40 plies only. */
  full?: boolean
}

/** How far into a game the comparison with your repertoire looks. */
export const MAX_PLIES = 40

/** Which speeds each filter keeps. */
export const SPEEDS = {
  all: { label: 'All time controls', keep: () => true },
  blitz: { label: 'Blitz and slower', keep: (g: PlayedGame) => g.speed !== 'bullet' },
  rapid: { label: 'Rapid and slower', keep: (g: PlayedGame) => g.speed !== 'bullet' && g.speed !== 'blitz' },
}

/** A place where the same thing happened in one or more games. */
export type Finding = {
  key: string
  /**
   * mistake: you had a prepared move and played another one.
   * gap: the opponent played a move your repertoire does not answer.
   * end: your line stops here, and the opponent played on.
   */
  kind: 'mistake' | 'gap' | 'end'
  side: Side
  repId: string
  /** Path in the repertoire to the last prepared position. */
  path: string[]
  /** Position to decide on, always with you to move. */
  fen: string
  /** The opponent move to add before your reply, when the tree lacks it. */
  opponentMove: { uci: string; san: string } | null
  /** Your moves from `fen` in these games, most frequent first. */
  played: { uci: string; san: string; count: number }[]
  /** Your prepared moves. Empty unless kind is "mistake". */
  expected: { uci: string; san: string }[]
  games: PlayedGame[]
}

export type Report = {
  findings: Finding[]
  /** Games compared with a repertoire. */
  checked: number
  /** Games that ended, or reached MAX_PLIES, inside the repertoire. */
  stayed: number
  /** Games for a side that has no repertoire. */
  noRepertoire: Record<Side, number>
  /** Average number of your own moves played from the repertoire. */
  averageDepth: number
}

type Step = { uci: string; san: string; fen: string }
type Ref = { repId: string; path: string[]; node: TreeNode }
type Index = { refs: Map<string, Ref[]>; limit: number }

const replays = new Map<string, Step[]>()

function steps(game: PlayedGame, limit: number): Step[] {
  const key = `${game.id}:${limit}`
  const cached = replays.get(key)
  if (cached) return cached
  const out: Step[] = []
  const chess = new Chess()
  for (const san of game.sans.slice(0, limit)) {
    try {
      const m = chess.move(san)
      out.push({ uci: m.from + m.to + (m.promotion ?? ''), san: m.san, fen: chess.fen() })
    } catch {
      break
    }
  }
  replays.set(key, out)
  return out
}

/** Every position prepared for one side, across all repertoires of that side. */
function indexSide(reps: Repertoire[], side: Side): Index | null {
  const index = new Map<string, Ref[]>()
  let depth = 0
  for (const rep of reps) {
    if (rep.side !== side || !rep.root.children.length) continue
    walk(rep.root, (node, path) => {
      depth = Math.max(depth, path.length)
      const key = epd(node.fen)
      const refs = index.get(key)
      if (refs) refs.push({ repId: rep.id, path, node })
      else index.set(key, [{ repId: rep.id, path, node }])
    })
  }
  if (!index.size) return null
  // Replaying is slow, so stop soon after the deepest line. The margin leaves
  // room for the reply and for transpositions that lose a move. Rounding keeps
  // replays cached while lines are being added.
  return { refs: index, limit: Math.min(MAX_PLIES, Math.ceil((depth + 6) / 10) * 10) }
}

/**
 * Finds the last position of each game that is in the repertoire, and groups
 * games that left it in the same way. Positions are matched, not move orders,
 * so a game that transposes back into the repertoire still counts as prepared.
 */
export function findDeviations(games: PlayedGame[], reps: Repertoire[]): Report {
  const indexes = { white: indexSide(reps, 'white'), black: indexSide(reps, 'black') }
  const findings = new Map<string, Finding>()
  const noRepertoire = { white: 0, black: 0 }
  let checked = 0
  let stayed = 0
  let ownMoves = 0

  for (const game of games) {
    const prepared = indexes[game.side]
    if (!prepared) {
      noRepertoire[game.side]++
      continue
    }
    const index = prepared.refs
    const played = steps(game, prepared.limit)
    if (!played.length) continue
    checked++

    let last = played.length
    while (last > 0 && !index.has(epd(played[last - 1].fen))) last--
    ownMoves += game.side === 'white' ? Math.ceil(last / 2) : Math.floor(last / 2)
    if (last === played.length) {
      stayed++
      continue
    }

    const fen = last ? played[last - 1].fen : START_FEN
    const refs = index.get(epd(fen)) ?? []
    // The fullest branch is the best place to add to when transpositions meet.
    const ref = refs.reduce((a, b) => (b.node.children.length > a.node.children.length ? b : a))
    const mine = turn(fen) === game.side
    const next = played[last]
    const hasMoves = ref.node.children.length > 0

    const kind = mine ? (hasMoves ? 'mistake' : 'gap') : hasMoves ? 'gap' : 'end'
    // Missing when the game stopped right after the opponent's move.
    const reply = mine ? next : played[last + 1]
    const decision = mine ? fen : next.fen
    const key = `${game.side}:${kind}:${epd(decision)}`

    let finding = findings.get(key)
    if (!finding) {
      const expected = new Map<string, { uci: string; san: string }>()
      if (kind === 'mistake') {
        for (const { node } of refs) {
          for (const c of node.children) expected.set(c.uci, { uci: c.uci, san: c.san })
        }
      }
      finding = {
        key,
        kind,
        side: game.side,
        repId: ref.repId,
        path: ref.path,
        fen: decision,
        opponentMove: mine ? null : { uci: next.uci, san: next.san },
        played: [],
        expected: [...expected.values()],
        games: [],
      }
      findings.set(key, finding)
    }
    finding.games.push(game)
    if (reply) {
      const seen = finding.played.find((p) => p.uci === reply.uci)
      if (seen) seen.count++
      else finding.played.push({ uci: reply.uci, san: reply.san, count: 1 })
    }
  }

  const list = [...findings.values()]
  for (const f of list) {
    f.played.sort((a, b) => b.count - a.count)
    f.games.sort((a, b) => b.ts - a.ts)
  }
  list.sort((a, b) => b.games.length - a.games.length || b.games[0].ts - a.games[0].ts)

  return {
    findings: list,
    checked,
    stayed,
    noRepertoire,
    averageDepth: checked ? ownMoves / checked : 0,
  }
}

export function score(games: PlayedGame[]) {
  const count = (o: Outcome) => games.filter((g) => g.outcome === o).length
  return { win: count('win'), draw: count('draw'), loss: count('loss') }
}
