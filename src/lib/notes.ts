import { epd } from './chess'
import { clone, getNode, walk } from './tree'
import type { TreeNode } from './types'

export type MoveNote = { uci: string; san: string; note: string }

/** Sets the note on the move that ends the path. A blank note removes it. */
export function setNote(root: TreeNode, path: string[], text: string): TreeNode {
  const note = text.trim()
  const current = path.length ? getNode(root, path) : null
  if (!current || (current.note ?? '') === note) return root
  const next = clone(root)
  const node = getNode(next, path)!
  if (note) node.note = note
  else delete node.note
  return next
}

/**
 * Notes on the given moves in a position. Cards are shared by transpositions,
 * so a note is found whichever move order it was written in.
 */
export function notesFor(root: TreeNode, fen: string, ucis: string[]): MoveNote[] {
  const position = epd(fen)
  const wanted = new Set(ucis)
  const notes: MoveNote[] = []
  walk(root, (node) => {
    if (epd(node.fen) !== position) return
    for (const { uci, san, note } of node.children) {
      if (!note || !wanted.has(uci)) continue
      if (notes.some((n) => n.uci === uci && n.note === note)) continue
      notes.push({ uci, san, note })
    }
  })
  return notes
}
