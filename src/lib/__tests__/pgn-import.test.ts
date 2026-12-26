import { describe, expect, it } from 'vitest'
import { mergeGames, readPgn, type PgnNode } from '../pgn-import'
import { parseStudyLink, studyUrl } from '../study'
import { addLine, emptyRoot, getNode } from '../tree'

/** Every path from the root to a leaf, as text. */
const lines = (node: PgnNode, sans: string[] = []): string[] =>
  node.children.length ? node.children.flatMap((c) => lines(c, [...sans, c.san])) : [sans.join(' ')]

const only = (pgn: string) => {
  const file = readPgn(pgn)
  expect(file.games).toHaveLength(1)
  return { ...file, root: file.games[0].root }
}

const ALL = { variations: true, notes: true }

describe('reading PGN', () => {
  it('keeps side variations, mainline first', () => {
    expect(lines(only('1. e4 e5 (1... c5 2. Nf3 d6) 2. Nf3 *').root)).toEqual(['e4 e5 Nf3', 'e4 c5 Nf3 d6'])
  })

  it('keeps nested and sibling variations', () => {
    const { root } = only('1. e4 e5 (1... c5 2. Nf3 (2. c3 d5) 2... d6) (1... e6 2. d4) 2. Nf3 Nc6 (2... Nf6) 3. Bb5 *')
    expect(lines(root)).toEqual([
      'e4 e5 Nf3 Nc6 Bb5',
      'e4 e5 Nf3 Nf6',
      'e4 c5 Nf3 d6',
      'e4 c5 c3 d5',
      'e4 e6 d4',
    ])
  })

  it('splits games by tags, by results, and after an unclosed variation', () => {
    const pgn = `[Event "One"]\n\n1. e4 (1. d4 d5\n\n[Event "Two"]\n[White "A"]\n[Black "B"]\n\n1. c4 *\n\n1. Nf3 1-0`
    const { games } = readPgn(pgn)
    expect(games.map((g) => g.name)).toEqual(['One', 'A – B', 'Game 3'])
    expect(games.map((g) => lines(g.root))).toEqual([['e4', 'd4 d5'], ['c4'], ['Nf3']])
  })

  it('reads comments without board commands, and ignores the introduction', () => {
    const { root } = only(
      `{ About this game } 1. e4 { [%cal Ge2e4,Rd1h5] [%eval 0.3] Best by\ntest } e5 ({ The Sicilian } 1... c5 { [%csl Gd4] }) 2. Nf3 ; attacks (e5)\nNc6 *`,
    )
    const e4 = root.children[0]
    expect(root.note).toBeUndefined()
    expect(e4.note).toBe('Best by test')
    expect(e4.children.map((c) => c.note)).toEqual([undefined, 'The Sicilian'])
    expect(lines(root)).toEqual(['e4 e5 Nf3 Nc6', 'e4 c5'])
    expect(e4.children[0].children[0].note).toBe('attacks (e5)')
  })

  it('reads castling with zeros, glyphs, NAGs and compact move numbers', () => {
    const { root, cut } = only('1.e4! e5 $1 2.Nf3 Nc6 3.Bc4 Bc5 4.0-0 Nf6?! = 5.d3 0-0 1/2-1/2')
    expect(cut).toEqual([])
    expect(lines(root)).toEqual(['e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6 d3 O-O'])
  })

  it('cuts only the broken line and reports it', () => {
    const { root, cut } = only('1. e4 e5 (1... c5 2. Zz9 Nf3) (1... Kd4 2. d4) (1... d5 2. -- d4) 2. Nf3 *')
    expect(lines(root)).toEqual(['e4 e5 Nf3', 'e4 c5', 'e4 d5'])
    expect(cut.map((c) => c.move)).toEqual(['Zz9', 'Kd4', '--'])
  })

  it('says why a whole game was skipped', () => {
    const pgn = `[Event "Endgame"]
[FEN "8/8/8/8/8/8/4k3/7K w - - 0 1"]

1. Kh2 *

[Event "Zh"]
[Variant "Crazyhouse"]

1. e4 *

[Event "Study: Welcome"]
[ChapterName "Welcome"]

{ Hello } *

[Event "Ok"]
[Variant "From Position"]
[FEN "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1"]

1. e4 *`
    const { games, skipped, cut } = readPgn(pgn)
    expect(skipped).toEqual([
      { name: 'Endgame', reason: 'starts from a custom position' },
      { name: 'Zh', reason: 'uses Crazyhouse rules' },
      { name: 'Welcome', reason: 'has no moves' },
    ])
    expect(cut).toEqual([])
    expect(games.map((g) => g.name)).toEqual(['Ok'])
  })

  it('skips a game whose first move cannot be played', () => {
    expect(readPgn('1. Zz9 *').skipped).toEqual([{ name: 'Game 1', reason: 'has no readable moves' }])
  })

  it('finds nothing in other text', () => {
    expect(readPgn('')).toEqual({ games: [], skipped: [], cut: [] })
    expect(readPgn('  \n')).toEqual({ games: [], skipped: [], cut: [] })
  })
})

describe('merging games', () => {
  const merge = (pgn: string, side: 'white' | 'black' = 'white', options = ALL, root = emptyRoot()) =>
    mergeGames(root, side, readPgn(pgn).games, options)

  it('counts only new moves and leaves the original tree alone', () => {
    const start = addLine(emptyRoot(), ['e4', 'e5']).root
    const result = merge('1. e4 e5 (1... c5) 2. Nf3 *', 'white', ALL, start)
    expect(result.added).toBe(2)
    expect(start.children[0].children).toHaveLength(1)
  })

  it('can leave out variations and notes', () => {
    const result = merge('1. e4 {x} e5 (1... c5) 2. Nf3 *', 'white', { variations: false, notes: false })
    expect(result).toMatchObject({ added: 3, notes: 0 })
    expect(result.root.children[0].note).toBeUndefined()
  })

  it('never overwrites a note', () => {
    const start = addLine(emptyRoot(), ['e4']).root
    start.children[0].note = 'mine'
    const result = merge('1. e4 {theirs} e5 {new} *', 'white', ALL, start)
    expect(result).toMatchObject({ notes: 1, notesKept: 1 })
    expect(result.root.children[0].note).toBe('mine')
  })

  it('leaves out my marked mistakes but keeps the opponent’s', () => {
    const pgn = '1. e4 e5 2. Nf3 (2. Qh5? Nc6) 2... f6? 3. Nxe5 *'
    const white = merge(pgn, 'white')
    expect(white.mistakes).toBe(1)
    expect(getNode(white.root, ['e2e4', 'e7e5', 'g1f3', 'f7f6', 'f3e5'])).not.toBeNull()
    expect(getNode(white.root, ['e2e4', 'e7e5', 'd1h5'])).toBeNull()

    const black = merge(pgn, 'black')
    expect(getNode(black.root, ['e2e4', 'e7e5', 'g1f3', 'f7f6'])).toBeNull()
    expect(getNode(black.root, ['e2e4', 'e7e5', 'd1h5', 'b8c6'])).not.toBeNull()
  })
})

describe('study links', () => {
  it('reads study and chapter addresses', () => {
    expect(parseStudyLink('https://lichess.org/study/abcd1234')).toEqual({ studyId: 'abcd1234' })
    const both = { studyId: 'abcd1234', chapterId: 'WXYZ5678' }
    expect(parseStudyLink(' lichess.org/study/abcd1234/WXYZ5678#12 ')).toEqual(both)
    expect(parseStudyLink('https://lichess.org/study/embed/abcd1234/WXYZ5678')).toEqual(both)
    expect(parseStudyLink('https://lichess.org/api/study/abcd1234.pgn')).toEqual({ studyId: 'abcd1234' })
    expect(studyUrl(both)).toContain('/api/study/abcd1234/WXYZ5678.pgn?')
  })

  it('rejects other addresses', () => {
    for (const link of ['', 'abcd1234', 'https://lichess.org/abcd1234', 'https://lichess.org/study/by/someone', 'https://evil.example/lichess.org/study/abcd1234']) {
      expect(parseStudyLink(link)).toBeNull()
    }
  })
})
