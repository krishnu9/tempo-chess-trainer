import { describe, expect, it } from 'vitest'
import { toPgn } from '../pgn'
import { mergeGames, readPgn } from '../pgn-import'
import { addLine, emptyRoot } from '../tree'

describe('PGN export', () => {
  it('writes one game per line and reads it back', () => {
    let root = emptyRoot()
    root = addLine(root, ['e4', 'e5', 'Nf3', 'Nc6']).root
    root = addLine(root, ['e4', 'e5', 'Bc4']).root

    const pgn = toPgn(root, 'Test "rep"')
    expect(pgn).toContain('[Event "Test \'rep\'"]')

    const { games, skipped, cut } = readPgn(pgn)
    expect({ skipped, cut }).toEqual({ skipped: [], cut: [] })
    let copy = emptyRoot()
    copy = mergeGames(copy, 'white', games, { variations: true, notes: true }).root
    expect(copy).toEqual(root)
  })

  it('returns an empty string for an empty tree', () => {
    expect(toPgn(emptyRoot(), 'Empty')).toBe('')
  })
})
