import { describe, expect, it } from 'vitest'
import { epd, replay } from '../chess'
import { CONFIRM_NODES, MATE_CP, type Analyse } from '../engine'
import { explain, lineSans, phaseOf } from '../explain'
import { replayGame, reviewGame, type Moment, type Ply } from '../review'

const sans = (line: string) => line.split(' ')

/** Scores by position after the given moves, from the side to move. Everything else is equal. */
const engine = (known: Record<string, { cp: number; pv: string }>): Analyse => {
  const byFen = new Map(
    Object.entries(known).map(([line, v]) => [epd(replay(line ? sans(line) : []).at(-1)?.fen ?? ''), v]),
  )
  return async (fen, { move }) => {
    const found = byFen.get(epd(fen))
    const pv = found ? found.pv.split(' ') : ['a1a1']
    if (move && move !== pv[0]) return { cp: -500, mate: null, best: move, depth: 1, pv: [move, 'd8h4'] }
    return { cp: found?.cp ?? 0, mate: null, best: pv[0], depth: 1, pv }
  }
}

describe('reviewGame', () => {
  const game = { side: 'white' as const, sans: sans('e4 e5 Ke2 a6') }

  it('reports your mistake with both lines, and scores from the side of White', async () => {
    const analyse = engine({
      'e4 e5': { cp: 30, pv: 'g1f3 b8c6' },
      'e4 e5 Ke2': { cp: 500, pv: 'd8h4' },
      'e4 e5 Ke2 a6': { cp: -500, pv: 'e2e1' },
    })
    const review = await reviewGame(game, analyse)
    expect(review.evals).toEqual([0, 0, 30, -500, -500])
    expect(review.moments).toHaveLength(1)
    expect(review.moments[0]).toMatchObject({
      ply: 2,
      bestCp: 30,
      cp: -500,
      best: ['g1f3', 'b8c6'],
      reply: ['d8h4'],
      escaped: false,
    })
  })

  it('drops a mistake that the deeper search clears', async () => {
    const quick = engine({ 'e4 e5': { cp: 30, pv: 'g1f3' }, 'e4 e5 Ke2': { cp: 500, pv: 'd8h4' } })
    const review = await reviewGame(game, async (fen, options) =>
      options.nodes === CONFIRM_NODES
        ? { cp: 20, mate: null, best: options.move ?? 'g1f3', depth: 9, pv: ['g1f3'] }
        : quick(fen, options),
    )
    expect(review.moments).toEqual([])
  })

  it('does not search a finished game, and ignores the mistakes of the opponent', async () => {
    const mate = { side: 'black' as const, sans: sans('f3 e5 g4 Qh4#') }
    const review = await reviewGame(mate, engine({ 'f3 e5 g4': { cp: MATE_CP - 1, pv: 'd8h4' } }))
    expect(review.evals.at(-1)).toBe(-MATE_CP)
    expect(review.moments).toEqual([])
  })

  it('sees a draw by repetition', () => {
    expect(replayGame(sans('Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1 Ng8')).end).toBe('draw')
  })
})

/** Explains one move in a position. Lines are in UCI. */
function describeMove(before: string, uci: string, best: string, reply: string, scores: Partial<Moment> = {}) {
  const [move] = lineSans(before, [uci])
  const ply: Ply = { san: move.san, uci, before, after: move.fen }
  const moment: Moment = {
    ply: 0,
    cp: -300,
    bestCp: 0,
    loss: 25,
    best: best.split(' '),
    reply: reply ? reply.split(' ') : [],
    escaped: false,
    ...scores,
  }
  return explain(moment, [ply])
}

// Most positions are from real Lichess games, with the lines Stockfish gave.
describe('explain', () => {
  it('names a fork that your move allowed', () => {
    const e = describeMove(
      'r2qkb1r/pp3ppp/2n2n2/1B3P2/3pp3/2N5/PPP2PPP/R1BQK2R w KQkq - 0 10',
      'c3e2',
      'b5c6 b7c6 c3e2 f8c5',
      'd8a5 c2c3 a5b5 e2d4 c6d4 d1d4 f8e7',
    )
    expect(e.key).toBe('allowed:fork')
    expect(e.happened).toBe(
      'Qa5+ attacks your king on e1 and bishop on b5 at once. You lose a knight for a pawn. Your knight was protecting b5 before it moved.',
    )
    expect(e.better).toBe('Bxc6+ moves your bishop out of danger.')
  })

  it('names a missed fork that a capture prepares', () => {
    const e = describeMove(
      'r1n2r1k/1ppbqpp1/4p1Bp/p3N3/2PP4/1P2B3/P1Q2PPP/4R1K1 w - - 7 20',
      'd4d5',
      'g6f7 f8f7 e5g6 h8g8 g6e7 c8e7 f2f3',
      'd7e8 g6d3 e6d5 c2c1',
      { bestCp: 503, cp: -76 },
    )
    expect(e.key).toBe('missed:fork')
    expect(e.better).toContain('Ng6+ attacks their king on h8 and queen on e7 at once')
  })

  it('names a removed defender', () => {
    const e = describeMove(
      'r2qr1k1/ppb2pp1/2n4p/2P5/2N2nb1/1P3N2/PB2BPPP/R2QR1K1 w - - 5 15',
      'd1c2',
      'e2f1 e8e1 d1d8 a8d8 f3e1',
      'e8e2 e1e2 g4f3 e2d2 d8g5 g2g3',
    )
    expect(e.key).toBe('allowed:defender')
    expect(e.happened).toContain('Rxe2 removes the bishop that protects your knight on f3')
  })

  it('names a discovered attack', () => {
    const e = describeMove(
      'rn1qkbnr/pp2pppp/2pp4/8/2B1P1b1/5N2/PPPP1PPP/RNBQK2R w KQkq - 2 4',
      'e1g1',
      'c4f7 e8f7 f3g5 f7e8 d1g4 d8d7 g4e6',
      'd6d5 e4d5 c6d5 c4b5',
      { bestCp: 254, cp: 25 },
    )
    expect(e.key).toBe('missed:discovered')
    expect(e.better).toContain('Ng5+ opens the queen on d1 against their bishop on g4')
  })

  it('names a skewer and a pin', () => {
    const skewer = describeMove('4q3/8/4k3/8/8/8/8/K6R w - - 0 1', 'a1a2', 'h1e1 e6d5 e1e8', 'e8a4', { bestCp: 600 })
    expect(skewer.better).toBe('Re1+ skewers their king on e6 against the queen on e8. It wins a queen.')
    const pin = describeMove('4k3/8/8/4n3/8/8/6P1/K6R w - - 0 1', 'a1a2', 'h1e1 e8d7 e1e5', 'e5d3', { bestCp: 600 })
    expect(pin.key).toBe('missed:pin')
    expect(pin.better).toContain('pins their knight on e5 to the king on e8')
  })

  it('reports mates and pieces put where they can be taken', () => {
    const mate = describeMove(
      '1Rb2rk1/3p1pb1/2pP3p/q3n1p1/2P2p2/5N2/PQ4PP/4R1K1 w - - 0 27',
      'f3e5',
      'e1e5 g7e5 b2e5',
      'a5e1',
      { bestCp: -496, cp: -MATE_CP + 1 },
    )
    expect(mate.key).toBe('allowed:mate')
    expect(mate.happened).toBe('Nxe5 allows mate in one, starting with Qxe1#.')

    const loose = describeMove(
      '6k1/5pp1/2q1p2p/8/r7/PQ4P1/5P1P/R5K1 w - - 3 28',
      'a1c1',
      'a1e1 g8h7 b3b1',
      'c6c1 g1g2 c1a3 b3b8',
    )
    expect(loose.key).toBe('allowed:loose')
    expect(loose.happened).toBe('Your rook can simply be taken on c1. You lose a rook and a pawn.')
  })

  it('describes a plan when no material is at stake', () => {
    const start = 'r1bqk2r/pppp1ppp/2n2n2/2b1p3/2B1P3/3P1N2/PPP2PPP/RNBQK2R w KQkq - 0 5'
    expect(describeMove(start, 'h2h3', 'e1g1 d7d6', 'd7d6').key).toBe('missed:king')
    expect(describeMove(start, 'h2h3', 'b1c3 d7d6', 'd7d6').better).toBe('Nc3 brings a new knight into the game.')
    const file = describeMove('6k1/5ppp/8/8/8/8/3P1PPP/R5K1 w - - 0 1', 'h2h3', 'a1c1 g8f8', 'g8f8')
    expect(file.better).toBe('Rc1 puts your rook on the open c-file.')
  })

  it('splits a game into phases', () => {
    expect(phaseOf('r1bqkb1r/pp3ppp/2n2n2/3ppN2/4P3/2N5/PPP2PPP/R1BQKB1R w KQkq - 0 7', 12)).toBe('opening')
    expect(phaseOf('r2qr1k1/p3bppp/5n2/2p1B3/2PP4/P1NQ4/6PP/R4RK1 w - - 0 18', 34)).toBe('middlegame')
    expect(phaseOf('5rk1/p1q2p1p/5Q2/P2P4/2P5/7P/6P1/5R1K w - - 5 37', 72)).toBe('endgame')
  })
})
