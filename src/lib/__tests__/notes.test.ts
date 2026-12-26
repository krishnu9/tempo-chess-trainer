import { describe, expect, it } from 'vitest'
import { notesFor, setNote } from '../notes'
import { toPgn } from '../pgn'
import { mergeGames, readPgn } from '../pgn-import'
import { addLine, emptyRoot, getNode } from '../tree'

const build = (...lines: string[][]) => lines.reduce((root, line) => addLine(root, line).root, emptyRoot())

describe('move notes', () => {
  it('sets, trims and clears a note without changing the old tree', () => {
    const root = build(['e4', 'e5'])
    const noted = setNote(root, ['e2e4'], '  Take the centre \n')
    expect(getNode(noted, ['e2e4'])?.note).toBe('Take the centre')
    expect(getNode(root, ['e2e4'])?.note).toBeUndefined()
    expect(getNode(setNote(noted, ['e2e4'], ' '), ['e2e4'])).not.toHaveProperty('note')
  })

  it('returns the same tree for the root, a missing move or an unchanged note', () => {
    const root = setNote(build(['e4']), ['e2e4'], 'Centre')
    expect(setNote(root, [], 'x')).toBe(root)
    expect(setNote(root, ['d2d4'], 'x')).toBe(root)
    expect(setNote(root, ['e2e4'], 'Centre ')).toBe(root)
  })

  it('keeps notes when a line is added through the move', () => {
    const root = setNote(build(['e4']), ['e2e4'], 'Centre')
    expect(getNode(addLine(root, ['e4', 'c5']).root, ['e2e4'])?.note).toBe('Centre')
  })

  it('finds a note written in another move order, for the wanted moves only', () => {
    let root = build(['d4', 'd5', 'c4', 'e6', 'Nc3'], ['c4', 'e6', 'd4', 'd5', 'Nc3'], ['c4', 'e6', 'd4', 'd5', 'Nf3'])
    root = setNote(root, ['c2c4', 'e7e6', 'd2d4', 'd7d5', 'b1c3'], 'Pressure d5')
    root = setNote(root, ['c2c4', 'e7e6', 'd2d4', 'd7d5', 'g1f3'], 'Other move')
    const { fen } = getNode(root, ['d2d4', 'd7d5', 'c2c4', 'e7e6'])!
    expect(notesFor(root, fen, ['b1c3'])).toEqual([{ uci: 'b1c3', san: 'Nc3', note: 'Pressure d5' }])
  })

  it('exports notes as PGN comments that still parse', () => {
    let root = build(['e4', 'e5', 'Nf3'])
    root = setNote(root, ['e2e4'], 'Open {fast}\nlines')
    const pgn = toPgn(root, 'Notes')
    expect(pgn).toContain('1. e4 {Open (fast) lines} 1... e5 2. Nf3 *')
    const { games } = readPgn(pgn)
    const back = mergeGames(emptyRoot(), 'white', games, { variations: true, notes: true }).root
    expect(back).toEqual(setNote(build(['e4', 'e5', 'Nf3']), ['e2e4'], 'Open (fast) lines'))
  })
})
