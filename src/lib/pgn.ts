import { Chess } from 'chess.js'
import type { TreeNode } from './types'

export type PgnImport = { lines: string[][]; skipped: number }

/**
 * Reads the mainline of every game in a PGN file. Variations are ignored.
 * Splits on [Event] tags so a multi-game file loads one game at a time.
 */
export function parsePgn(text: string): PgnImport {
  const chunks = /^\s*\[Event\s/m.test(text) ? text.split(/(?=^\s*\[Event\s)/m) : [text]
  const lines: string[][] = []
  let skipped = 0
  for (const chunk of chunks) {
    if (!chunk.trim()) continue
    try {
      const game = new Chess()
      game.loadPgn(chunk)
      if (game.getHeaders().FEN) {
        skipped++
        continue
      }
      const history = game.history()
      if (history.length) lines.push(history)
      else skipped++
    } catch {
      skipped++
    }
  }
  return { lines, skipped }
}

/** Movetext with notes as comments. Braces would end a comment early, so they become parentheses. */
function movetext(line: TreeNode[]): string {
  return line
    .map(({ san }, i) => {
      const number = `${Math.floor(i / 2) + 1}.`
      const prefix = i % 2 === 0 ? `${number} ` : line[i - 1].note ? `${number}.. ` : ''
      const comment = line[i].note?.replace(/\s+/g, ' ').replace(/{/g, '(').replace(/}/g, ')')
      return `${prefix}${san}${comment ? ` {${comment}}` : ''}`
    })
    .join(' ')
}

/** One game per leaf path. Opening trees with shared moves repeat the shared prefix. */
export function toPgn(root: TreeNode, name: string, date = new Date()): string {
  const games: TreeNode[][] = []
  const collect = (node: TreeNode, line: TreeNode[]) => {
    if (!node.children.length) {
      if (line.length) games.push(line)
      return
    }
    for (const child of node.children) collect(child, [...line, child])
  }
  collect(root, [])
  if (!games.length) return ''

  const pad = (n: number) => String(n).padStart(2, '0')
  const dateTag = `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`
  const event = name.replace(/"/g, "'")

  return `${games
    .map((line) => {
      const headers = [
        `[Event "${event}"]`,
        '[Site "Tempo"]',
        `[Date "${dateTag}"]`,
        '[Round "-"]',
        '[White "?"]',
        '[Black "?"]',
        '[Result "*"]',
      ].join('\n')
      return `${headers}\n\n${movetext(line)} *`
    })
    .join('\n\n')}\n`
}
