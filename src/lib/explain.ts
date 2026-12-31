import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js'
import { MATE_CP } from './engine'
import type { Moment, Ply } from './review'

/**
 * Turns Stockfish's lines into words. Every claim is checked on the board:
 * a fork is only called a fork when the line goes on to win something with it.
 */

export type Theme =
  | 'mate'
  | 'loose'
  | 'fork'
  | 'pin'
  | 'discovered'
  | 'defender'
  | 'trade'
  | 'promotion'
  | 'combination'
  | 'draw'
  | 'king'
  | 'development'
  | 'files'
  | 'outpost'
  | 'passed'
  | 'break'
  | 'plan'

/** missed: you had something better. allowed: your move let your opponent do it. */
export type ThemeKey = `${'missed' | 'allowed'}:${Theme}`

export const THEMES: Record<Theme, { missed: string; allowed: string; tip: string }> = {
  mate: {
    missed: 'Missed checkmates',
    allowed: 'Walked into mate',
    tip: 'When a king is short of squares, look at every check before anything else.',
  },
  loose: {
    missed: 'Free material not taken',
    allowed: 'Pieces left to be taken',
    tip: 'Before each move, look for pieces on both sides that are attacked and not protected.',
  },
  fork: {
    missed: 'Missed forks',
    allowed: 'Allowed forks',
    tip: 'On every move, look for one move by either side that hits two targets, above all with a check.',
  },
  pin: {
    missed: 'Missed pins and skewers',
    allowed: 'Allowed pins and skewers',
    tip: 'Look for two pieces on one line, with a bishop, rook or queen able to reach it.',
  },
  discovered: {
    missed: 'Missed discovered attacks',
    allowed: 'Allowed discovered attacks',
    tip: 'Notice pieces that stand in front of a bishop, rook or queen. Moving them opens a second threat.',
  },
  defender: {
    missed: 'Missed captures of a defender',
    allowed: 'Lost a defender',
    tip: 'Ask what holds a piece in place, and whether that defender can be taken.',
  },
  trade: {
    missed: 'Missed good trades',
    allowed: 'Trades that lost material',
    tip: 'Count what comes off on both sides, down to the last recapture, before you take.',
  },
  promotion: {
    missed: 'Missed promotions',
    allowed: 'Let a pawn promote',
    tip: 'In endgames, count the moves each pawn needs to promote before you do anything else.',
  },
  combination: {
    missed: 'Missed combinations',
    allowed: 'Allowed combinations',
    tip: 'Follow checks, captures and threats two moves further than feels natural.',
  },
  draw: {
    missed: 'Wins that became draws',
    allowed: 'Wins that became draws',
    tip: 'When you are ahead, check each move for stalemate and for repeating the position.',
  },
  king: {
    missed: 'King safety',
    allowed: 'King safety',
    tip: 'Castle early, and keep the pawns in front of your king at home unless you must move them.',
  },
  development: {
    missed: 'Slow development',
    allowed: 'Slow development',
    tip: 'Bring out every knight and bishop before you move a piece twice.',
  },
  files: {
    missed: 'Rooks and open files',
    allowed: 'Rooks and open files',
    tip: 'Put rooks on files without your own pawns, and on the seventh rank.',
  },
  outpost: {
    missed: 'Knight outposts',
    allowed: 'Knight outposts',
    tip: 'Look for squares that a pawn of yours protects and no enemy pawn can attack.',
  },
  passed: {
    missed: 'Passed pawns',
    allowed: 'Passed pawns',
    tip: 'Push passed pawns when their next square is safe. They tie down enemy pieces.',
  },
  break: {
    missed: 'Pawn breaks',
    allowed: 'Pawn breaks',
    tip: 'Look for a pawn move that challenges the enemy pawns and opens lines for your pieces.',
  },
  plan: {
    missed: 'Better plans',
    allowed: 'Better plans',
    tip: 'With no tactic on the board, find your worst-placed piece and improve it.',
  },
}

export const themeLabel = (key: ThemeKey) => {
  const [side, theme] = key.split(':') as ['missed' | 'allowed', Theme]
  return THEMES[theme][side]
}
export const themeTip = (key: ThemeKey) => THEMES[key.split(':')[1] as Theme].tip

export type Phase = 'opening' | 'middlegame' | 'endgame'

export type Explanation = {
  key: ThemeKey
  phase: Phase
  /** What your move allowed. */
  happened: string
  /** What the better move does. */
  better: string
}

const VALUE: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 100 }
const NAME: Record<PieceSymbol, string> = { p: 'pawn', n: 'knight', b: 'bishop', r: 'rook', q: 'queen', k: 'king' }

type Step = { move: Move; before: Chess; after: Chess }

const flip = (c: Color): Color => (c === 'w' ? 'b' : 'w')

function walkLine(fen: string, ucis: string[]): Step[] {
  const steps: Step[] = []
  let at = fen
  for (const uci of ucis) {
    const after = new Chess(at)
    try {
      const move = after.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.slice(4) || undefined })
      steps.push({ move, before: new Chess(at), after })
      at = after.fen()
    } catch {
      break
    }
  }
  return steps
}

const pieces = (chess: Chess) => chess.board().flatMap((rank) => rank.filter((p) => p !== null))
const defended = (chess: Chess, square: Square, by: Color) => chess.attackers(square, by).length > 0

/** Phase as Lichess defines the endgame: six or fewer pieces besides kings and pawns. */
export function phaseOf(fen: string, ply: number): Phase {
  const left = fen.split(' ')[0].replace(/[^nbrq]/gi, '').length
  return left <= 6 ? 'endgame' : ply < 20 ? 'opening' : 'middlegame'
}

/** Number of plies after which no capture is pending, so material can be counted. */
function settledAt(steps: Step[]): number {
  for (let i = Math.min(steps.length, 9); i > 0; i--) {
    const { move, after } = steps[i - 1]
    const next = steps[i]
    if (next ? !next.move.captured : !move.captured || !defended(after, move.to, flip(move.color))) return i
  }
  return 0
}

type Balance = { net: number; won: PieceSymbol[]; lost: PieceSymbol[] }

/** What each side loses in the line. Equal trades are left out. */
function balance(steps: Step[], me: Color): Balance {
  const won: PieceSymbol[] = []
  const lost: PieceSymbol[] = []
  let net = 0
  for (const { move } of steps.slice(0, settledAt(steps))) {
    const sign = move.color === me ? 1 : -1
    if (move.promotion) net += sign * (VALUE[move.promotion] - 1)
    if (!move.captured) continue
    net += sign * VALUE[move.captured]
    const own = sign > 0 ? won : lost
    const other = sign > 0 ? lost : won
    const same = other.findIndex((p) => VALUE[p] === VALUE[move.captured!])
    if (same >= 0) other.splice(same, 1)
    else own.push(move.captured)
  }
  return { net, won, lost }
}

function list(symbols: PieceSymbol[]) {
  const words = [...symbols]
    .sort((a, b) => VALUE[b] - VALUE[a])
    .reduce<{ p: PieceSymbol; n: number }[]>((out, p) => {
      const last = out.at(-1)
      if (last?.p === p) last.n++
      else out.push({ p, n: 1 })
      return out
    }, [])
    .map(({ p, n }) => (n === 1 ? `a ${NAME[p]}` : `${['two', 'three', 'four'][n - 2] ?? n} ${NAME[p]}s`))
  return words.length > 1 ? `${words.slice(0, -1).join(', ')} and ${words.at(-1)}` : (words[0] ?? '')
}

/** "a knight", "the exchange" or "a queen for a rook". */
function haul(got: PieceSymbol[], given: PieceSymbol[]) {
  if (got.length === 1 && got[0] === 'r' && given.length === 1 && VALUE[given[0]] === 3) return 'the exchange'
  return given.length ? `${list(got)} for ${list(given)}` : list(got)
}

type Motif = { theme: Theme; text: string }

const RAYS: Partial<Record<PieceSymbol, number[][]>> = {
  b: [[1, 1], [1, -1], [-1, 1], [-1, -1]],
  r: [[1, 0], [-1, 0], [0, 1], [0, -1]],
}
RAYS.q = [...RAYS.b!, ...RAYS.r!]

const shift = (square: Square, [df, dr]: number[], n: number): Square | null => {
  const file = square.charCodeAt(0) - 97 + df * n
  const rank = Number(square[1]) + dr * n
  return file < 0 || file > 7 || rank < 1 || rank > 8 ? null : (`${String.fromCharCode(97 + file)}${rank}` as Square)
}

/** The first two enemy pieces that a long-range piece meets on each line. */
function lineTargets(chess: Chess, from: Square, type: PieceSymbol, enemy: Color) {
  const out: { front: { square: Square; type: PieceSymbol }; back: { square: Square; type: PieceSymbol } }[] = []
  for (const dir of RAYS[type] ?? []) {
    const met: { square: Square; type: PieceSymbol }[] = []
    for (let n = 1; met.length < 2; n++) {
      const square = shift(from, dir, n)
      if (!square) break
      const piece = chess.get(square)
      if (!piece) continue
      if (piece.color !== enemy) break
      met.push({ square, type: piece.type })
    }
    if (met.length === 2) out.push({ front: met[0], back: met[1] })
  }
  return out
}

/** Names the idea behind a move that wins material. `who` owns the pieces it attacks. */
function motif(steps: Step[], who: 'your' | 'their'): Motif | null {
  const first = steps[0]
  if (!first) return null
  const { move, before, after } = first
  const me = move.color
  const enemy = flip(me)
  const san = move.san
  const later = steps.slice(1).filter((s) => s.move.color === me && s.move.captured)
  const survives = steps[1]?.move.to !== move.to

  if (move.promotion) return { theme: 'promotion', text: `${san} promotes the pawn` }

  if (move.captured) {
    const target = `${who} ${NAME[move.captured]} on ${move.to}`
    if (!defended(after, move.to, enemy)) return { theme: 'loose', text: `${san} takes ${target}, which nothing protects` }
    if (VALUE[move.captured] > VALUE[move.piece]) {
      return { theme: 'loose', text: `${san} takes ${target} with a ${NAME[move.piece]}` }
    }
    const guarded = later.find((s) => {
      const prey = before.get(s.move.to)
      return s.move.to !== move.to && s.move.captured !== 'p' && prey?.color === enemy && before.attackers(s.move.to, enemy).includes(move.to)
    })
    if (guarded) {
      return {
        theme: 'defender',
        text: `${san} removes the ${NAME[move.captured]} that protects ${who} ${NAME[guarded.move.captured!]} on ${guarded.move.to}`,
      }
    }
  }

  if (survives) {
    const targets = pieces(after).filter(
      (p) =>
        p.color === enemy &&
        p.type !== 'p' &&
        after.attackers(p.square, me).includes(move.to) &&
        (VALUE[p.type] > VALUE[move.piece] || !defended(after, p.square, enemy)),
    )
    if (targets.length > 1 && later.some((s) => s.move.from === move.to && targets.some((t) => t.square === s.move.to))) {
      const names = targets
        .sort((a, b) => VALUE[b.type] - VALUE[a.type])
        .slice(0, 3)
        .map((t) => `${NAME[t.type]} on ${t.square}`)
      return { theme: 'fork', text: `${san} attacks ${who} ${names.slice(0, -1).join(', ')} and ${names.at(-1)} at once` }
    }
    for (const { front, back } of lineTargets(after, move.to, move.piece, enemy)) {
      const from = later.filter((s) => s.move.from === move.to)
      const pair = `${who} ${NAME[front.type]} on ${front.square}`
      if (VALUE[front.type] > VALUE[back.type] && back.type !== 'p' && from.some((s) => s.move.to === back.square)) {
        return { theme: 'pin', text: `${san} skewers ${pair} against the ${NAME[back.type]} on ${back.square}` }
      }
      if (
        front.type !== 'p' &&
        VALUE[back.type] > VALUE[front.type] &&
        VALUE[back.type] > VALUE[move.piece] &&
        later.some((s) => s.move.to === front.square)
      ) {
        return { theme: 'pin', text: `${san} pins ${pair} to the ${NAME[back.type]} on ${back.square}` }
      }
    }
  }

  const opened = later.find((s) => {
    const { from, to } = s.move
    const prey = after.get(to)
    return (
      from !== move.to &&
      after.get(from)?.color === me &&
      prey?.color === enemy &&
      prey.type !== 'p' &&
      after.attackers(to, me).includes(from) &&
      !before.attackers(to, me).includes(from)
    )
  })
  if (opened) {
    const piece = after.get(opened.move.from)!
    return {
      theme: 'discovered',
      text: `${san} opens the ${NAME[piece.type]} on ${opened.move.from} against ${who} ${NAME[opened.move.captured!]} on ${opened.move.to}`,
    }
  }

  const hit = later.find(
    (s) =>
      s === steps[2] &&
      s.move.captured !== 'p' &&
      after.get(s.move.to)?.color === enemy &&
      after.get(s.move.to)?.type === s.move.captured &&
      after.attackers(s.move.to, me).includes(move.to),
  )
  if (hit && !move.captured) {
    return {
      theme: 'combination',
      text: `${san} attacks ${who} ${NAME[hit.move.captured!]} on ${hit.move.to}, which cannot be saved`,
    }
  }
  return null
}

/** Looks at the first move, then at the second one when the first forces the reply. */
function findMotif(steps: Step[], who: 'your' | 'their'): Motif | null {
  const now = motif(steps, who)
  if (now) return now
  const first = steps[0]
  const forcing = first.move.captured || first.after.inCheck()
  const next = forcing && steps.length > 2 ? motif(steps.slice(2), who) : null
  return next && { theme: next.theme, text: `${first.move.san} comes first, and then ${next.text}` }
}

const numberWord = (n: number) => (n === 1 ? 'mate in one' : `mate in ${n}`)
/** `MATE_CP - n` for a mate in n, or null. */
const mateIn = (cp: number) => (Math.abs(cp) >= MATE_CP - 1000 ? MATE_CP - Math.abs(cp) : null)

const homeRank = (c: Color) => (c === 'w' ? '1' : '8')
const fileDistance = (a: Square, b: Square) => Math.abs(a.charCodeAt(0) - b.charCodeAt(0))
const relativeRank = (square: Square, c: Color) => (c === 'w' ? Number(square[1]) : 9 - Number(square[1]))

/** Enemy pawns on this file or, optionally, only beside it, that are still in front of the square. */
const pawnsAhead = (chess: Chess, square: Square, me: Color, besideOnly = false) =>
  pieces(chess).filter(
    (p) =>
      p.type === 'p' &&
      p.color !== me &&
      relativeRank(p.square, me) > relativeRank(square, me) &&
      fileDistance(p.square, square) <= 1 &&
      (!besideOnly || p.square[0] !== square[0]),
  ).length

/** Describes what a quiet move does. Only says what can be seen on the board. */
function quiet(line: Step[], played: Step, phase: Phase, ahead: number): Motif {
  const { move, after, before } = line[0]
  const me = move.color
  const san = move.san
  const file = move.to[0]
  const minor = (m: Move) => (m.piece === 'n' && 'bg'.includes(m.from[0])) || (m.piece === 'b' && 'cf'.includes(m.from[0]))

  if (move.isKingsideCastle() || move.isQueensideCastle()) {
    return { theme: 'king', text: `${san} brings your king to safety and a rook into play` }
  }
  if (phase === 'opening' && minor(move) && move.from[1] === homeRank(me)) {
    return { theme: 'development', text: `${san} brings a new ${NAME[move.piece]} into the game` }
  }
  const king = pieces(before).find((p) => p.type === 'k' && p.color === me)!
  if (
    phase !== 'endgame' &&
    played.move.piece === 'p' &&
    king.square[1] === homeRank(me) &&
    !'de'.includes(king.square[0]) &&
    fileDistance(king.square, played.move.from) <= 1 &&
    relativeRank(played.move.from, me) === 2
  ) {
    return {
      theme: 'king',
      text: `${played.move.san} moves a pawn that shelters your king. ${san} keeps the shelter as it is`,
    }
  }
  if (move.captured) {
    const text = `${san} trades ${move.captured === 'p' ? 'pawns' : 'pieces'}`
    return { theme: 'trade', text: ahead > 1 ? `${text}, which helps the side that is ahead` : `${text} at the right moment` }
  }
  if (phase !== 'opening' && move.piece === 'p' && pawnsAhead(after, move.to, me) === 0) {
    return { theme: 'passed', text: `${san} moves your passed pawn, with no enemy pawn left to stop it` }
  }
  if (phase === 'endgame' && move.piece === 'k' && !before.inCheck()) {
    return { theme: 'king', text: `${san} uses your king as an active piece, which matters in an endgame` }
  }
  if (move.piece === 'r') {
    const own = pieces(after).filter((p) => p.type === 'p' && p.square[0] === file)
    if (relativeRank(move.to, me) === 7) return { theme: 'files', text: `${san} puts your rook on the seventh rank` }
    if (move.from[0] !== file && !own.some((p) => p.color === me)) {
      return { theme: 'files', text: `${san} puts your rook on the ${own.length ? 'half-open' : 'open'} ${file}-file` }
    }
  }
  const rank = relativeRank(move.to, me)
  if (move.piece === 'n' && rank >= 4 && rank <= 6 && pawnsAhead(after, move.to, me, true) === 0) {
    const held = after.attackers(move.to, me).some((s) => after.get(s)?.type === 'p')
    if (held) return { theme: 'outpost', text: `${san} gives your knight an outpost that no enemy pawn can attack` }
  }
  if (move.piece === 'p') {
    const target = pieces(after).find(
      (p) => p.type === 'p' && p.color !== me && after.attackers(p.square, me).includes(move.to),
    )
    if (target) return { theme: 'break', text: `${san} challenges the pawn on ${target.square}` }
  }
  const next = line.filter((s, i) => i > 0 && s.move.color === me).slice(0, 2)
  const plan = next.length ? `. Stockfish plans to follow it with ${next.map((s) => s.move.san).join(' and ')}` : ''
  return { theme: 'plan', text: `${san} is a quiet improvement, not a tactic${plan}` }
}


export function explain(moment: Moment, plies: Ply[]): Explanation {
  const ply = plies[moment.ply]
  const phase = phaseOf(ply.before, moment.ply)
  const best = walkLine(ply.before, moment.best)
  const line = walkLine(ply.before, [ply.uci, ...moment.reply])
  const [played, ...reply] = line
  const me = played.move.color
  const gain = balance(best, me)
  const cost = balance(line, me)
  const previous = plies[moment.ply - 1]
  const mateFor = moment.bestCp > 0 ? mateIn(moment.bestCp) : null
  const mateAgainst = moment.cp < 0 ? mateIn(moment.cp) : null
  const material = pieces(played.before).reduce((n, p) => n + (p.color === me ? 1 : -1) * VALUE[p.type], 0)

  // The better move.
  const takesBack = previous?.san.includes('x') && previous.uci.slice(2, 4) === best[0].move.to && best[0].move.captured
  let missed: Motif
  if (mateFor !== null) {
    missed = { theme: 'mate', text: `${best[0].move.san} forces ${numberWord(mateFor)}` }
  } else if (takesBack) {
    missed = { theme: 'loose', text: `${best[0].move.san} takes back on ${best[0].move.to}` }
  } else if (gain.net > 0 && gain.won.length) {
    const found = findMotif(best, 'their')
    const won = haul(gain.won, gain.lost)
    if (found) missed = { theme: found.theme, text: `${found.text}. It wins ${won}` }
    else if (gain.net > 1) missed = { theme: 'combination', text: `${best[0].move.san} wins ${won} by the end of the line` }
    else {
      const idea = quiet(best, played, phase, material)
      missed = { theme: idea.theme, text: `${idea.text}. The line also wins ${won}` }
    }
  } else if (gain.net > 0) {
    missed = { theme: 'promotion', text: `${best[0].move.san} leads to a new queen` }
  } else {
    missed = quiet(best, played, phase, material)
  }

  // What the move you played runs into.
  let allowed: Motif | null = null
  let happened =
    moment.bestCp < -100
      ? `${played.move.san} loses no material at once, but it makes a difficult position worse.`
      : `${played.move.san} loses no material at once, but it gives up much of what you had.`
  if (!reply.length && !played.after.isCheckmate() && moment.cp === 0) {
    allowed = { theme: 'draw', text: `${played.move.san} ends the game in a draw, although you were better.` }
  } else if (mateAgainst !== null) {
    allowed = { theme: 'mate', text: `${played.move.san} allows ${numberWord(Math.max(1, mateAgainst))}, starting with ${reply[0]?.move.san}.` }
  } else if (cost.net < 0 && cost.net < gain.net && reply.length) {
    const taken = reply[0].move.captured
    const loses = cost.lost.length ? ` You lose ${haul(cost.lost, cost.won)}.` : ''
    if (taken && reply[0].move.to === played.move.to) {
      const what = played.move.captured
        ? `${reply[0].move.san} takes back, and the trade does not pay`
        : `Your ${NAME[taken]} can simply be taken on ${played.move.to}`
      allowed = { theme: played.move.captured ? 'trade' : 'loose', text: `${what}.${loses}` }
    } else {
      const found = findMotif(reply, 'your')
      const prey = reply.find((s) => s.move.color !== me && s.move.captured)?.move.to
      const guarded = prey && reply[0].move.captured !== 'q' && prey !== played.move.from && played.before.attackers(prey, me).includes(played.move.from)
      const left = guarded && !played.after.attackers(prey, me).includes(played.move.to)
      const guard = left ? ` Your ${NAME[played.move.piece]} was protecting ${prey} before it moved.` : ''
      if (found) allowed = { theme: found.theme, text: `${found.text}.${loses}${guard}` }
      else {
        happened = `${reply[0].move.san} is a strong answer.${loses.replace('.', ' within a few moves.')}${guard}`
        if (cost.net < -1) allowed = { theme: 'combination', text: happened }
      }
    }
  }

  // A defensive move is best described by what it saves.
  const prey = allowed && !['mate', 'draw'].includes(allowed.theme) && reply.find((s) => s.move.color !== me && s.move.captured && s.move.captured !== 'p')
  if (prey && mateFor === null && gain.net <= 0) {
    const at = prey.move.to
    const victim = played.before.get(at)
    const { move, after } = best[0]
    if (victim?.color === me && victim.type === prey.move.captured) {
      if (move.from === at) missed.text = `${move.san} moves your ${NAME[victim.type]} out of danger`
      else if (after.attackers(at, me).includes(move.to)) {
        missed.text = `${move.san} protects your ${NAME[victim.type]} on ${at}`
      }
    }
  }

  const blame =
    allowed !== null && (allowed.theme === 'draw' || (mateFor === null && (mateAgainst !== null || -cost.net > gain.net)))
  return {
    key: blame ? `allowed:${allowed!.theme}` : `missed:${missed.theme}`,
    phase,
    happened: allowed?.text ?? happened,
    better: `${missed.text}.`,
  }
}

/** The moves of a line as SAN, for display. */
export function lineSans(fen: string, ucis: string[]) {
  return walkLine(fen, ucis).map((s) => ({ san: s.move.san, uci: s.move.lan, fen: s.after.fen() }))
}
