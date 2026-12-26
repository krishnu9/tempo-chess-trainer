import { describe, expect, it } from 'vitest'
import { epd, replay } from '../chess'
import { readChesscomGame, readLichessGame } from '../game-sources'
import { findDeviations, type PlayedGame } from '../games'
import { addLine, emptyRoot, sanPath } from '../tree'
import type { Repertoire, Side } from '../types'

const rep = (side: Side, lines: string[], id = `${side}-rep`): Repertoire => ({
  id,
  name: id,
  side,
  root: lines.reduce((root, line) => addLine(root, line.split(' ')).root, emptyRoot()),
  createdAt: 0,
  updatedAt: 0,
})

let next = 0
const game = (side: Side, line: string, extra: Partial<PlayedGame> = {}): PlayedGame => ({
  id: `g${++next}`,
  site: 'lichess',
  url: '',
  ts: next,
  speed: 'blitz',
  side,
  opponent: 'rival',
  outcome: 'win',
  sans: line.split(' '),
  ...extra,
})

const fenAfter = (line: string) => epd(replay(line.split(' ')).at(-1)!.fen)

describe('findDeviations', () => {
  it('reports a move you played instead of the prepared one', () => {
    const report = findDeviations([game('white', 'e4 e5 Bc4 Nc6')], [rep('white', ['e4 e5 Nf3 Nc6'])])
    expect(report.findings).toHaveLength(1)
    const [f] = report.findings
    expect(f.kind).toBe('mistake')
    expect(f.expected.map((m) => m.san)).toEqual(['Nf3'])
    expect(f.played).toEqual([{ uci: 'f1c4', san: 'Bc4', count: 1 }])
    expect(epd(f.fen)).toBe(fenAfter('e4 e5'))
  })

  it('reports an opponent move with no answer, ready for your reply', () => {
    const report = findDeviations([game('white', 'e4 c5 Nf3 d6')], [rep('white', ['e4 e5 Nf3'])])
    const [f] = report.findings
    expect(f.kind).toBe('gap')
    expect(f.opponentMove?.san).toBe('c5')
    expect(f.path).toEqual(['e2e4'])
    expect(f.played[0].san).toBe('Nf3')
    expect(epd(f.fen)).toBe(fenAfter('e4 c5'))
  })

  it('treats a prepared opponent move without a reply as a gap', () => {
    const [f] = findDeviations([game('white', 'e4 c5 Nf3')], [rep('white', ['e4 c5'])]).findings
    expect(f.kind).toBe('gap')
    expect(f.opponentMove).toBeNull()
    expect(f.path).toEqual(['e2e4', 'c7c5'])
  })

  it('separates the end of a line from a gap', () => {
    const [f] = findDeviations([game('black', 'e4 c6 d4 d5')], [rep('black', ['e4 c6'])]).findings
    expect(f.kind).toBe('end')
    expect(f.opponentMove?.san).toBe('d4')
  })

  it('counts a game that stays in the repertoire', () => {
    const report = findDeviations([game('white', 'e4 e5 Nf3')], [rep('white', ['e4 e5 Nf3 Nc6'])])
    expect(report).toMatchObject({ checked: 1, stayed: 1, findings: [], averageDepth: 2 })
  })

  it('follows transpositions back into the repertoire', () => {
    const black = rep('black', ['d4 d5 c4 e6 Nc3 Nf6'])
    const [f] = findDeviations([game('black', 'c4 e6 Nc3 d5 d4 c6')], [black]).findings
    expect(f.kind).toBe('mistake')
    expect(f.expected.map((m) => m.san)).toEqual(['Nf6'])
    expect(sanPath(black.root, f.path)).toEqual(['d4', 'd5', 'c4', 'e6', 'Nc3'])
  })

  it('accepts a move prepared in any repertoire for that side', () => {
    const reps = [rep('white', ['e4 e5 Nf3'], 'a'), rep('white', ['d4 d5 c4'], 'b')]
    const report = findDeviations([game('white', 'd4 d5 Bf4')], reps)
    expect(report.findings[0]).toMatchObject({ kind: 'mistake', repId: 'b' })
  })

  it('groups the same deviation and puts the most frequent first', () => {
    const report = findDeviations(
      [
        game('white', 'e4 c5 Nf3'),
        game('white', 'e4 e5 Bc4'),
        game('white', 'e4 e5 Nc3'),
        game('white', 'e4 e5 Bc4'),
      ],
      [rep('white', ['e4 e5 Nf3'])],
    )
    expect(report.findings.map((f) => f.games.length)).toEqual([3, 1])
    expect(report.findings[0].played.map((p) => [p.san, p.count])).toEqual([
      ['Bc4', 2],
      ['Nc3', 1],
    ])
  })

  it('sets aside games for a side without a repertoire', () => {
    const report = findDeviations([game('black', 'e4 e5')], [rep('white', ['e4']), rep('black', [''])])
    expect(report).toMatchObject({ checked: 0, noRepertoire: { white: 0, black: 1 } })
  })
})

describe('reading games', () => {
  const lichess = {
    id: 'abcd1234',
    variant: 'standard',
    speed: 'rapid',
    createdAt: 1000,
    status: 'resign',
    winner: 'white' as const,
    players: {
      white: { user: { id: 'rival', name: 'Rival' }, rating: 1800 },
      black: { user: { id: 'someone', name: 'SomeOne' }, rating: 1700 },
    },
    moves: 'e4 c6 d4 d5',
  }

  it('reads a Lichess game from the player’s side', () => {
    expect(readLichessGame(lichess, 'SomeOne')).toMatchObject({
      side: 'black',
      outcome: 'loss',
      opponent: 'Rival',
      speed: 'rapid',
      url: 'https://lichess.org/abcd1234/black',
      sans: ['e4', 'c6', 'd4', 'd5'],
    })
  })

  it('skips Lichess variants and aborted games', () => {
    expect(readLichessGame({ ...lichess, variant: 'chess960' }, 'someone')).toBeNull()
    expect(readLichessGame({ ...lichess, status: 'aborted' }, 'someone')).toBeNull()
  })

  const chesscom = {
    url: 'https://www.chess.com/game/live/1',
    pgn: '[Event "Live Chess"]\n[White "SomeOne"]\n[ECOUrl "https://www.chess.com/openings/x-1.e4"]\n\n1. e4 {[%clk 0:03:00]} 1... c5 {[%clk 0:02:59.1]} 2. Nf3 {[%clk 0:02:58]} 1/2-1/2\n',
    end_time: 2,
    rules: 'chess',
    time_class: 'blitz',
    white: { username: 'SomeOne', rating: 1500, result: 'agreed' },
    black: { username: 'Rival', rating: 1510, result: 'agreed' },
  }

  it('reads a Chess.com game and drops clocks and headers', () => {
    expect(readChesscomGame(chesscom, 'someone')).toMatchObject({
      side: 'white',
      outcome: 'draw',
      ts: 2000,
      sans: ['e4', 'c5', 'Nf3'],
    })
  })

  it('skips Chess.com variants and custom start positions', () => {
    expect(readChesscomGame({ ...chesscom, rules: 'chess960' }, 'someone')).toBeNull()
    expect(readChesscomGame({ ...chesscom, pgn: `[FEN "x"]\n${chesscom.pgn}` }, 'someone')).toBeNull()
  })
})
