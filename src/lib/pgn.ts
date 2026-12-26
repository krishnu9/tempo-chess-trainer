import type { TreeNode } from './types'

/** One game per leaf path. Opening trees with shared moves repeat the shared prefix. */
export function toPgn(root: TreeNode, name: string, date = new Date()): string {
  const games: string[][] = []
  const collect = (node: TreeNode, sans: string[]) => {
    if (!node.children.length) {
      if (sans.length) games.push(sans)
      return
    }
    for (const child of node.children) collect(child, [...sans, child.san])
  }
  collect(root, [])
  if (!games.length) return ''

  const pad = (n: number) => String(n).padStart(2, '0')
  const dateTag = `${date.getFullYear()}.${pad(date.getMonth() + 1)}.${pad(date.getDate())}`
  const event = name.replace(/"/g, "'")

  return `${games
    .map((sans) => {
      const headers = [
        `[Event "${event}"]`,
        '[Site "Tempo"]',
        `[Date "${dateTag}"]`,
        '[Round "-"]',
        '[White "?"]',
        '[Black "?"]',
        '[Result "*"]',
      ].join('\n')
      const moves = sans.map((san, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${san}` : san)).join(' ')
      return `${headers}\n\n${moves} *`
    })
    .join('\n\n')}\n`
}
