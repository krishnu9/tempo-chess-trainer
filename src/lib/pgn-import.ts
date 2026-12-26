import { START_FEN, epd, other, playSan, turn } from './chess'
import { clone, emptyRoot } from './tree'
import type { Side, TreeNode } from './types'

/** `mistake` marks a move annotated ? or ??. The first child is always the mainline. */
export type PgnNode = Omit<TreeNode, 'children'> & { mistake?: boolean; children: PgnNode[] }

export type PgnGame = { name: string; orientation?: Side; root: PgnNode }

export type PgnFile = {
  games: PgnGame[]
  /** Whole games or chapters that were left out. */
  skipped: { name: string; reason: string }[]
  /** Lines that stop early because a move could not be played. */
  cut: { name: string; move: string }[]
}

type Frame = {
  node: PgnNode
  /** Position before the last move, where a variation branches off. */
  before: PgnNode | null
  /** Set after an unreadable move. The rest of the line is ignored. */
  dead: boolean
  /** Comment written before the first move of a variation. */
  lead: string
}

const TOKEN = new RegExp(
  [
    String.raw`(?<escape>^%.*$)`,
    String.raw`(?<lineComment>;.*$)`,
    String.raw`\{(?<comment>[^}]*)(?:\}|$(?![\s\S]))`,
    String.raw`\[\s*(?<tag>\w+)\s+"(?<value>(?:\\.|[^"\\\n])*)"\s*\]`,
    String.raw`^\[\s*(?<looseTag>\w+)\s+"(?<looseValue>.*)"\s*\]\s*$`,
    String.raw`(?<open>\()`,
    String.raw`(?<close>\))`,
    String.raw`\$(?<nag>\d+)`,
    String.raw`(?<result>1-0|0-1|1\/2-1\/2|½-½|\*)(?![^\s(){}\[\];])`,
    String.raw`(?<castle>[O0]-[O0](?:-[O0])?)[+#]?`,
    String.raw`(?<pass>--|Z0)`,
    String.raw`(?<number>\d+[.…]*|[.…]+)`,
    String.raw`(?<glyph>[!?]+)`,
    String.raw`(?<word>[^\s(){}\[\];$!?]+)`,
  ].join('|'),
  'gm',
)

/** Annotation words that some editors leave in the movetext. */
const NOT_MOVES = new Set(['N', 'D', 'e.p.', 'ep'])

const PASS = new Set(['--', 'Z0'])

const cleanComment = (text: string) =>
  text
    .replace(/\[%[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

const joinNotes = (a: string | undefined, b: string) => [a, b].filter(Boolean).join(' ')

function gameName(tags: Record<string, string>, index: number): string {
  const known = (value?: string) => (value && !/^\?*$/.test(value) ? value : '')
  if (known(tags.ChapterName)) return tags.ChapterName
  if (known(tags.White) && known(tags.Black)) return `${tags.White} – ${tags.Black}`
  return known(tags.Event) || `Game ${index}`
}

function unsupported(tags: Record<string, string>): string | null {
  const variant = tags.Variant?.toLowerCase()
  if (variant && !['standard', 'chess', 'normal', 'from position'].includes(variant)) {
    return `uses ${tags.Variant} rules`
  }
  if (tags.FEN && epd(tags.FEN) !== epd(START_FEN)) return 'starts from a custom position'
  return null
}

/** Reads every game in a PGN file with its variations, comments and mistake marks. */
export function readPgn(text: string): PgnFile {
  const file: PgnFile = { games: [], skipped: [], cut: [] }
  let index = 0
  let tags: Record<string, string> = {}
  let root: PgnNode = emptyRoot()
  let stack: Frame[] = []
  let sawMove = false
  let blocked: string | null = null

  const reset = () => {
    tags = {}
    root = emptyRoot()
    stack = [{ node: root, before: null, dead: false, lead: '' }]
    sawMove = false
    blocked = null
  }

  const finish = () => {
    if (sawMove || Object.keys(tags).length) {
      index++
      const name = gameName(tags, index)
      blocked ??= unsupported(tags)
      if (blocked) file.skipped.push({ name, reason: blocked })
      else if (root.children.length) {
        const orientation = tags.Orientation?.toLowerCase()
        file.games.push({
          name,
          root,
          ...(orientation === 'white' || orientation === 'black' ? { orientation } : {}),
        })
      } else file.skipped.push({ name, reason: sawMove ? 'has no readable moves' : 'has no moves' })
    }
    reset()
  }

  const play = (san: string) => {
    if (!sawMove) {
      sawMove = true
      blocked = unsupported(tags)
      if (blocked) stack[0].dead = true
    }
    const frame = stack[stack.length - 1]
    if (frame.dead) return
    // chess.js accepts a pass, but a repertoire has no use for one.
    const move = PASS.has(san) ? null : playSan(frame.node.fen, san)
    if (!move) {
      frame.dead = true
      file.cut.push({ name: gameName(tags, index + 1), move: san })
      return
    }
    let child = frame.node.children.find((c) => c.uci === move.uci)
    if (!child) {
      child = { ...move, children: [] }
      frame.node.children.push(child)
    }
    if (frame.lead) child.note = joinNotes(child.note, frame.lead)
    frame.lead = ''
    frame.before = frame.node
    frame.node = child
  }

  const comment = (raw: string) => {
    const frame = stack[stack.length - 1]
    const value = cleanComment(raw)
    if (!value || frame.dead) return
    if (frame.before) frame.node.note = joinNotes(frame.node.note, value)
    // An introduction before move 1 describes the whole game, not a move, so it is not kept.
    else if (stack.length > 1) frame.lead = joinNotes(frame.lead, value)
  }

  const markMistake = () => {
    const frame = stack[stack.length - 1]
    if (!frame.dead && frame.before) frame.node.mistake = true
  }

  reset()
  for (const { groups } of text.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').matchAll(TOKEN)) {
    const g = groups as Record<string, string | undefined>
    const tag = g.tag ?? g.looseTag
    if (tag) {
      // A tag after moves starts the next game, even when a variation was never closed.
      if (sawMove || (tag === 'Event' && tags.Event !== undefined)) finish()
      tags[tag] = (g.value ?? g.looseValue ?? '').replace(/\\(["\\])/g, '$1')
    } else if (g.comment !== undefined) comment(g.comment)
    else if (g.lineComment) comment(g.lineComment.slice(1))
    else if (g.open) {
      const parent = stack[stack.length - 1]
      stack.push({
        node: parent.before ?? parent.node,
        before: null,
        dead: parent.dead || !parent.before,
        lead: '',
      })
    } else if (g.close) {
      if (stack.length > 1) stack.pop()
    } else if (g.nag) {
      if (g.nag === '2' || g.nag === '4') markMistake()
    } else if (g.glyph) {
      if (g.glyph === '?' || g.glyph === '??') markMistake()
    } else if (g.result) {
      if (stack.length === 1) finish()
    } else if (g.castle) play(g.castle.replace(/0/g, 'O'))
    else if (g.pass) play(g.pass)
    // Symbols such as = and +- are evaluations. Any other word should be a move.
    else if (g.word && /[a-z]/i.test(g.word) && !NOT_MOVES.has(g.word)) play(g.word)
  }
  finish()
  return file
}

export type MergeOptions = { variations: boolean; notes: boolean }

export type MergeResult = {
  root: TreeNode
  /** New moves in the tree. */
  added: number
  /** Notes written on moves that had none. */
  notes: number
  /** Notes left out because the move already had a different one. */
  notesKept: number
  /** Your own moves marked ? or ??, left out with their continuations. */
  mistakes: number
}

/** Adds games to a tree. Existing moves and notes are never changed or removed. */
export function mergeGames(
  root: TreeNode,
  side: Side,
  games: PgnGame[],
  { variations, notes }: MergeOptions,
): MergeResult {
  const result: MergeResult = { root: clone(root), added: 0, notes: 0, notesKept: 0, mistakes: 0 }

  const visit = (target: TreeNode, source: PgnNode) => {
    for (const from of variations ? source.children : source.children.slice(0, 1)) {
      if (from.mistake && other(turn(from.fen)) === side) {
        result.mistakes++
        continue
      }
      let to = target.children.find((c) => c.uci === from.uci)
      if (!to) {
        to = { san: from.san, uci: from.uci, fen: from.fen, children: [] }
        target.children.push(to)
        result.added++
      }
      if (notes && from.note) {
        if (!to.note) {
          to.note = from.note
          result.notes++
        } else if (to.note !== from.note) result.notesKept++
      }
      visit(to, from)
    }
  }

  for (const game of games) visit(result.root, game.root)
  return result
}
