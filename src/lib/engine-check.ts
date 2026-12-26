import { epd, playUci, turn } from './chess'
import { WEAK_LOSS, type Judge, type Judgement } from './engine'
import { clone, myPositions, type Lookup } from './tree'
import type { Side, TreeNode } from './types'

type Progress = (done: number, total: number) => void

export type WeakMove = Judgement & {
  fen: string
  /** Every place in the tree where this position occurs, as paths to the position. */
  paths: string[][]
  uci: string
  san: string
  bestSan: string
}

const sanOf = (fen: string, uci: string) => playUci(fen, uci)?.san ?? uci

/** Finds your own moves that Stockfish thinks give up too much, worst first. */
export async function checkMoves(
  root: TreeNode,
  side: Side,
  judge: Judge,
  onProgress?: Progress,
): Promise<{ checked: number; weak: WeakMove[] }> {
  const moves = new Map<string, { fen: string; uci: string; san: string; paths: string[][] }>()
  for (const { node, path } of myPositions(root, side)) {
    for (const child of node.children) {
      const key = `${epd(node.fen)}|${child.uci}`
      const seen = moves.get(key)
      if (seen) seen.paths.push(path)
      else moves.set(key, { fen: node.fen, uci: child.uci, san: child.san, paths: [path] })
    }
  }
  let done = 0
  onProgress?.(0, moves.size)
  const judged = await Promise.all(
    [...moves.values()].map(async (move) => {
      const result = await judge(move.fen, move.uci)
      onProgress?.(++done, moves.size)
      return { ...move, ...result, bestSan: sanOf(move.fen, result.best) }
    }),
  )
  return {
    checked: moves.size,
    weak: judged.filter((m) => m.loss >= WEAK_LOSS).sort((a, b) => b.loss - a.loss),
  }
}

export type Swap = { path: string[]; popular: string; chosen: string; loss: number }

/** How many popular moves to try before falling back to Stockfish's own choice. */
const CANDIDATES = 4

/**
 * Same shape as `draftFromPopular`, but each new reply of yours must be sound:
 * the most popular move that Stockfish accepts, or its best move if none is.
 * Works one ply at a time, so positions on the same ply can be searched in parallel.
 */
export async function draftSound(
  root: TreeNode,
  side: Side,
  lookup: Lookup,
  judge: Judge,
  { target = 0.85, maxPly = 8, limit = 600, onProgress }: {
    target?: number
    maxPly?: number
    limit?: number
    onProgress?: Progress
  } = {},
): Promise<{ root: TreeNode; added: number; swaps: Swap[] }> {
  const next = clone(root)
  const swaps: Swap[] = []
  let added = 0
  let done = 0
  let total = 0

  const popular = (fen: string) => {
    const stats = lookup(fen)
    return stats ? { total: stats.total, moves: [...stats.moves].sort((a, b) => b.games - a.games) } : null
  }

  const ensureChild = (node: TreeNode, uci: string) => {
    const existing = node.children.find((c) => c.uci === uci)
    if (existing) return existing
    const move = playUci(node.fen, uci)
    if (!move) return null
    const child: TreeNode = { ...move, children: [] }
    node.children.push(child)
    added++
    return child
  }

  const choose = async (fen: string, path: string[]) => {
    const moves = popular(fen)?.moves.slice(0, CANDIDATES) ?? []
    if (!moves.length) return null
    const first = await judge(fen, moves[0].uci)
    if (first.loss < WEAK_LOSS) return moves[0].uci
    let chosen = first.best
    for (const move of moves.slice(1)) {
      if ((await judge(fen, move.uci)).loss < WEAK_LOSS) {
        chosen = move.uci
        break
      }
    }
    swaps.push({ path, popular: moves[0].san, chosen: sanOf(fen, chosen), loss: first.loss })
    return chosen
  }

  let level: { node: TreeNode; path: string[] }[] = [{ node: next, path: [] }]
  for (let ply = 0; level.length; ply++) {
    if (turn(level[0].node.fen) === side) {
      const open = level.filter(({ node }) => !node.children.length).slice(0, Math.max(0, limit - added))
      total += open.length
      onProgress?.(done, total)
      const replies = await Promise.all(
        open.map(async ({ node, path }) => {
          const uci = await choose(node.fen, path)
          onProgress?.(++done, total)
          return uci
        }),
      )
      open.forEach(({ node }, i) => {
        const uci = replies[i]
        if (uci) ensureChild(node, uci)
      })
      level = level.flatMap(({ node, path }) =>
        node.children.map((child) => ({ node: child, path: [...path, child.uci] })),
      )
      continue
    }
    if (ply >= maxPly) break
    const following: typeof level = []
    for (const { node, path } of level) {
      const stats = popular(node.fen)
      if (!stats?.total) continue
      let seen = 0
      for (const move of stats.moves) {
        if (seen / stats.total >= target || added >= limit) break
        seen += move.games
        const child = ensureChild(node, move.uci)
        if (child) following.push({ node: child, path: [...path, child.uci] })
      }
    }
    level = following
  }

  swaps.sort((a, b) => b.loss - a.loss)
  return { root: next, added, swaps }
}
