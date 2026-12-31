import { readFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import { describe, expect, it } from 'vitest'
import { START_FEN, epd, playSan } from '../chess'
import { CONFIRM_NODES, createJudge, formatEval, parseSearch, severity, winChance, type Judge } from '../engine'
import { checkMoves, draftSound } from '../engine-check'
import { addLine, draftFromPopular, emptyRoot, getNode, sanPath, type Lookup } from '../tree'

const accept: Judge = async (_fen, uci) => ({ cp: 20, best: uci, bestCp: 20, loss: 0 })

/** Rejects the listed moves and names the given best move. */
const reject =
  (bad: string[], best: string): Judge =>
  async (_fen, uci) =>
    bad.includes(uci) ? { cp: -80, best, bestCp: 40, loss: 11 } : { cp: 40, best: uci, bestCp: 40, loss: 0 }

describe('parseSearch', () => {
  it('reads the last exact score and the best move', () => {
    expect(
      parseSearch([
        'info depth 1 seldepth 2 multipv 1 score cp 12 nodes 20 pv d2d4',
        'info depth 9 seldepth 12 multipv 1 score cp 34 nodes 900 pv e2e4 e7e5',
        'info depth 10 seldepth 12 multipv 1 score cp 90 lowerbound nodes 1000 pv e2e4',
        'bestmove e2e4 ponder e7e5',
      ]),
    ).toEqual({ cp: 34, mate: null, best: 'e2e4', depth: 9, pv: ['e2e4', 'e7e5'] })
  })

  it('ranks a quicker mate higher and handles positions with no move', () => {
    const mate = (n: number) => parseSearch([`info depth 5 score mate ${n} pv a1a8`, 'bestmove a1a8'])!.cp
    expect(mate(1)).toBeGreaterThan(mate(3))
    expect(mate(-3)).toBeGreaterThan(mate(-1))
    expect(parseSearch(['info depth 0 score mate 0', 'bestmove (none)'])).toBeNull()
  })
})

describe('scores', () => {
  it('formats from the point of view of White', () => {
    expect(formatEval(40, true)).toBe('+0.4')
    expect(formatEval(40, false)).toBe('−0.4')
    expect(formatEval(-3, true)).toBe('0.0')
    expect(formatEval(9997, true)).toBe('M3')
    expect(formatEval(9997, false)).toBe('−M3')
  })

  it('counts a lost pawn less when the game is already decided', () => {
    expect(winChance(0)).toBe(50)
    expect(severity(winChance(0) - winChance(-100))).toBe('inaccuracy')
    expect(severity(winChance(800) - winChance(700))).toBeNull()
  })
})

describe('createJudge', () => {
  it('does not call a move weak when the deeper search clears it', async () => {
    const calls: number[] = []
    const judge = createJudge(async (_fen, { nodes, move }) => {
      calls.push(nodes)
      const cp = move && nodes < CONFIRM_NODES ? -100 : 30
      return { cp, mate: null, best: 'e2e4', depth: 10, pv: ['e2e4'] }
    })
    expect((await judge(START_FEN, 'a2a4')).loss).toBe(0)
    expect(calls).toHaveLength(4)
    await judge(START_FEN, 'a2a4')
    expect(calls).toHaveLength(4)
  })
})

describe('draftSound', () => {
  const file = new URL('../../../public/opening-stats.json.gz', import.meta.url)
  const { positions } = JSON.parse(gunzipSync(readFileSync(file)).toString())
  const lookup: Lookup = (fen) => {
    const raw = positions[epd(fen)]
    if (!raw) return null
    const moves = raw[4].map(([uci, san, games]: [string, string, number]) => ({ uci, san, games }))
    return { total: raw[0], moves }
  }

  it('matches the popular draft when every move is sound', async () => {
    for (const side of ['white', 'black'] as const) {
      const start = addLine(emptyRoot(), ['e4', 'c5', 'c3']).root
      for (const root of [emptyRoot(), start]) {
        const { root: drafted, swaps } = await draftSound(root, side, lookup, accept)
        expect(drafted).toEqual(draftFromPopular(root, side, lookup))
        expect(swaps).toEqual([])
      }
    }
  })

  it('takes the next popular move, or the best move, when the top one is weak', async () => {
    const next = await draftSound(emptyRoot(), 'white', lookup, reject(['e2e4'], 'g1f3'), { maxPly: 1 })
    expect(next.root.children[0].san).toBe('d4')
    expect(next.swaps).toEqual([{ path: [], popular: 'e4', chosen: 'd4', loss: 11 }])

    const top = lookup(START_FEN)!.moves.map((m) => m.uci)
    const best = await draftSound(emptyRoot(), 'white', lookup, reject(top, 'h2h4'), { maxPly: 1 })
    expect(best.root.children[0].san).toBe('h4')
  })

  it('keeps moves you already chose', async () => {
    const mine = addLine(emptyRoot(), ['a4']).root
    const { root } = await draftSound(mine, 'white', lookup, reject(['a2a4'], 'e2e4'), { maxPly: 1 })
    expect(root.children.map((c) => c.san)).toEqual(['a4'])
  })

  it('stops at the limit', async () => {
    const { added } = await draftSound(emptyRoot(), 'white', lookup, accept, { limit: 25 })
    expect(added).toBe(25)
  })
})

describe('checkMoves', () => {
  it('reports your weak moves once per position, with every path', async () => {
    let root = addLine(emptyRoot(), ['Nf3', 'd5', 'd4', 'Nf6', 'h4']).root
    root = addLine(root, ['d4', 'd5', 'Nf3', 'Nf6', 'h4']).root
    const { checked, weak } = await checkMoves(root, 'white', reject(['h2h4', 'd7d5'], 'c2c4'))
    expect(checked).toBe(5)
    expect(weak).toHaveLength(1)
    expect(weak[0]).toMatchObject({ san: 'h4', bestSan: 'c4', loss: 11 })
    expect(weak[0].paths.map((p) => sanPath(root, p).join(' '))).toEqual(['Nf3 d5 d4 Nf6', 'd4 d5 Nf3 Nf6'])
    for (const path of weak[0].paths) expect(playSan(getNode(root, path)!.fen, 'h4')).not.toBeNull()
  })
})
