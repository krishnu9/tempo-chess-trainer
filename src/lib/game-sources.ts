import { parseSans } from './chess'
import { MAX_PLIES, type Outcome, type PlayedGame, type Site, type Speed } from './games'
import type { Side } from './types'

export const SITE_NAMES: Record<Site, string> = { lichess: 'Lichess', chesscom: 'Chess.com' }

/** Stops a long search through old Chess.com months for players of other variants. */
const MAX_MONTHS = 24

type LichessPlayer = { user?: { id: string; name: string }; rating?: number; aiLevel?: number }
type LichessGame = {
  id: string
  variant: string
  speed: string
  createdAt: number
  winner?: Side
  status: string
  players: Record<Side, LichessPlayer>
  moves?: string
}

type ChesscomPlayer = { username: string; rating?: number; result: string }
type ChesscomGame = {
  url: string
  pgn?: string
  end_time: number
  rules: string
  time_class: string
  white: ChesscomPlayer
  black: ChesscomPlayer
}

const LICHESS_SPEEDS: Record<string, Speed> = {
  ultraBullet: 'bullet',
  bullet: 'bullet',
  blitz: 'blitz',
  rapid: 'rapid',
  classical: 'classical',
  correspondence: 'daily',
}

export function readLichessGame(game: LichessGame, username: string): PlayedGame | null {
  const speed = LICHESS_SPEEDS[game.speed]
  if (game.variant !== 'standard' || !speed || !game.moves) return null
  if (game.status === 'aborted' || game.status === 'noStart') return null
  const id = username.toLowerCase()
  const side: Side | null =
    game.players.white.user?.id === id ? 'white' : game.players.black.user?.id === id ? 'black' : null
  if (!side) return null
  const rival = game.players[side === 'white' ? 'black' : 'white']
  return {
    id: `lichess:${game.id}`,
    site: 'lichess',
    url: `https://lichess.org/${game.id}${side === 'black' ? '/black' : ''}`,
    ts: game.createdAt,
    speed,
    side,
    opponent: rival.user?.name ?? (rival.aiLevel ? `Stockfish level ${rival.aiLevel}` : 'Anonymous'),
    opponentRating: rival.rating,
    outcome: !game.winner ? 'draw' : game.winner === side ? 'win' : 'loss',
    sans: game.moves.split(' ').slice(0, MAX_PLIES),
  }
}

export function readChesscomGame(game: ChesscomGame, username: string): PlayedGame | null {
  if (game.rules !== 'chess' || !game.pgn || /^\[FEN /m.test(game.pgn)) return null
  const id = username.toLowerCase()
  const side: Side | null =
    game.white.username.toLowerCase() === id ? 'white' : game.black.username.toLowerCase() === id ? 'black' : null
  if (!side) return null
  const sans = parseSans(game.pgn.replace(/^\[.*\]\s*$/gm, '')).slice(0, MAX_PLIES)
  if (!sans.length) return null
  const rival = game[side === 'white' ? 'black' : 'white']
  const outcome: Outcome = game[side].result === 'win' ? 'win' : rival.result === 'win' ? 'loss' : 'draw'
  return {
    id: `chesscom:${game.url}`,
    site: 'chesscom',
    url: game.url,
    ts: game.end_time * 1000,
    speed: (['bullet', 'blitz', 'rapid', 'daily'] as Speed[]).find((s) => s === game.time_class) ?? 'classical',
    side,
    opponent: rival.username,
    opponentRating: rival.rating,
    outcome,
    sans,
  }
}

async function request(url: string, site: Site, username: string, headers?: HeadersInit) {
  let res: Response
  try {
    res = await fetch(url, { headers })
  } catch {
    throw new Error(`Could not reach ${SITE_NAMES[site]}. Check your connection and try again.`)
  }
  if (res.ok) return res
  if (res.status === 404) throw new Error(`${SITE_NAMES[site]} has no player called “${username}”.`)
  if (res.status === 429) {
    throw new Error(`${SITE_NAMES[site]} is limiting requests. Wait a minute, then try again.`)
  }
  throw new Error(`${SITE_NAMES[site]} answered with an error (${res.status}). Try again later.`)
}

async function fetchLichess(username: string, max: number): Promise<PlayedGame[]> {
  const query = new URLSearchParams({
    max: String(max),
    tags: 'false',
    evals: 'false',
    perfType: Object.keys(LICHESS_SPEEDS).join(','),
  })
  const res = await request(
    `https://lichess.org/api/games/user/${encodeURIComponent(username)}?${query}`,
    'lichess',
    username,
    { Accept: 'application/x-ndjson' },
  )
  return (await res.text())
    .split('\n')
    .filter((line) => line.trim())
    .map((line) => readLichessGame(JSON.parse(line) as LichessGame, username))
    .filter((g) => g !== null)
}

async function fetchChesscom(username: string, max: number): Promise<PlayedGame[]> {
  const base = `https://api.chess.com/pub/player/${encodeURIComponent(username.toLowerCase())}/games/archives`
  const { archives } = (await (await request(base, 'chesscom', username)).json()) as { archives: string[] }
  const games: PlayedGame[] = []
  // One month at a time: Chess.com blocks clients that send parallel requests.
  for (const month of archives.slice(-MAX_MONTHS).reverse()) {
    const body = (await (await request(month, 'chesscom', username)).json()) as { games: ChesscomGame[] }
    games.push(...body.games.map((g) => readChesscomGame(g, username)).filter((g) => g !== null))
    if (games.length >= max) break
  }
  return games.sort((a, b) => b.ts - a.ts).slice(0, max)
}

/** The player's latest standard games, newest first. Called straight from the browser. */
export function fetchGames(site: Site, username: string, max: number): Promise<PlayedGame[]> {
  return site === 'lichess' ? fetchLichess(username, max) : fetchChesscom(username, max)
}
