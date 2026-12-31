# Tempo

A chess opening repertoire builder and spaced-repetition trainer. It merges two
workflows in one local-first dashboard:

1. **Library drill** — browse the ECO opening set, preview lines, and practise
   any line move by move.
2. **Repertoire** — build one tree for White and one for Black. Tempo shows the
   opponent's most popular replies with Lichess game shares, so you can cover
   the moves you actually face.

Everything runs in the browser. There is no account, database, or API of its own.
The only outside requests go to Lichess and Chess.com, when you load your own games
or import a Lichess study by link.
Next.js only serves the shell; all study data stays in `localStorage`.

## Quick start

```bash
bun install
bun dev            # http://localhost:3000
bun test           # unit tests
bun run build      # production build
bun start          # serve the production build
```

The first visit loads a demo White and Black repertoire with 30 days of review
history, so the dashboard is populated. Use **Progress → Reset to demo data** to
restore it, or delete the repertoires and build your own.

## Stack

Next.js 16 (App Router, Turbopack) on React 19 and TypeScript, Tailwind CSS v4,
shadcn/ui on Radix primitives, Zustand with `localStorage` persistence,
`chess.js`, `react-chessboard`, and Recharts. Tests run on Vitest; lint runs on
Oxlint.

## Features

- **Data-dense dashboard** — cards due, learned positions, 7-day accuracy,
  streak, 30-day review activity, coverage per side, weak positions.
- **Repertoire builder** — board plus move tree plus popularity panel.
  - Click a popular move to add it, or play any legal move on the board.
  - Weighted coverage shows the share of opponent games you have a reply to.
  - **Coverage gaps** lists the heaviest popular replies you do not answer yet.
  - **Draft popular lines** extends the tree to 85% coverage, 8 plies deep.
    Stockfish checks each reply it picks for you, and a popular but weak move is
    swapped for a sounder one.
  - **Stockfish panel** — evaluate the current position, or check every move you
    have prepared and replace the weak ones.
  - **PGN and Lichess study import** — paste a PGN, pick a file, or enter a
    study link. Every variation is added, comments become notes, and a check
    step lists what will be added or skipped first.
  - **PGN export** — one game per line.
  - **Notes on moves** — say why you play a move. The note is kept in backups
    and exported as a PGN comment.
- **Opening library** — 3,800+ ECO lines with search, ECO filters, a move
  browser, import into a repertoire, and line drills as either colour.
- **Trainer** — review due cards, drill your weak cards, play out a weighted
  random line, or drill one line. Misses show the expected arrow and
  your note on the move, then repeat in 10 minutes.
- **My games** — load your latest games from Lichess or Chess.com by username.
  - **Whole games** — Stockfish goes through every move. Tempo explains each
    mistake in words: what it allowed, what you missed, and the line to play
    through on the board. **What you miss most** sums this up over all reviewed
    games, such as forks, pieces left to be taken, or king safety.
  - **You left** groups games where you played another move than prepared, with
    a drill for each line.
  - **No answer** and **Past your lines** group opponent moves you had no reply
    to. Pick a reply, and Tempo adds both moves.
- **Progress** — accuracy by opening, 12-week heatmap, settings, JSON backup.
- **Dark and light themes**, keyboard shortcuts, and mobile layouts.

Keyboard in a session: `Space` shows the hint (it counts as a miss), `Enter` advances after a correct
move.

## Repertoire model

A repertoire is a tree of positions. A node on **your** turn with at least one
child is a review card. Cards are keyed by repertoire plus board position, so
transpositions share one schedule. The scheduler is simplified SM-2: a correct
answer to a due card grows the interval by the card's ease, a miss resets the
interval and lowers the ease. A correct answer before the due date is practice
and leaves the schedule unchanged.

All state lives in `localStorage` under `tempo-state`, versioned with
`schemaVersion` and stable IDs so a sync layer can be added later. Use the
export button before clearing site data.

## Your own games

The browser calls the public [Lichess](https://lichess.org/api) and
[Chess.com](https://www.chess.com/news/view/published-data-api) APIs directly,
with no login. Only standard games from the normal start position are read.

Games are matched by position, not by move order. Tempo looks for the last
position of a game that is in any repertoire for that side, so transpositions
still count as prepared. Only the first 40 plies are compared. The games are in
`localStorage` under `tempo-games`. They are not part of the JSON backup,
because they can be downloaded again.

A review searches every position once, then takes a deeper look at each of your
moves that seems to give up 10 or more points of win chance, the Lichess cut-off
for a mistake. `src/lib/explain.ts` turns the two lines, yours and the better
one, into words with fixed rules. It names a fork, pin or loose piece only when
the line goes on to win something with it. When no rule fits, it says that the
better move is a quiet improvement. Results are kept under `tempo-reviews`.

## Popularity snapshot

The app reads `public/opening-stats.json.gz` (about 0.5 MB). It contains, per
position, the total games, W/D/L split, and the top 12 moves with counts.

The file is generated from the official
[`Lichess/standard-chess-games`](https://huggingface.co/datasets/Lichess/standard-chess-games)
Parquet dataset. The script reads a sample over HTTP, replays the games with
`chess.js`, and aggregates positions up to ply 12:

```bash
node --max-old-space-size=6144 scripts/build-opening-stats.mjs \
  --games 500000 --min 20
```

Options: `--games`, `--depth`, `--min` (minimum games per position), `--url`
(any Parquet shard), `--out`. The current snapshot uses one shard from
2025-01, blitz/rapid/classical games only (180–1800s base time), 302,900 games,
and 13,175 positions.

The Lichess opening explorer API is **not** used. It now answers 401 to
third-party clients, so the snapshot keeps the app offline and deterministic.

## Stockfish

`public/engine/` holds the single-threaded lite build of
[Stockfish.js](https://github.com/nmrugg/stockfish.js) 19.0.2 (1.8 MB). It runs in
web workers, needs no special headers, and loads only when you use it.

A move counts as weak when it gives up 5 or more points of win chance compared
with the best move, the Lichess cut-off for an inaccuracy. That is about half a
pawn in an even position. Every weak move is confirmed by a deeper search.

Stockfish is licensed under the GPL v3. The licence text and the source link are
in the same folder, and must stay with the engine files if you redistribute them.

## Project map

```
scripts/build-openings.mjs        TSV to JSON for the opening library
scripts/build-opening-stats.mjs   popularity data pipeline
public/opening-stats.json.gz      bundled popularity snapshot
public/engine/                    Stockfish.js build and its licence
src/app/                          routes: dashboard, builder, library, trainer, games, progress
src/components/                   shell, board, move stats, kit, shadcn ui components
src/data/openings/*.tsv           ECO names and lines (lichess-org/chess-openings)
src/data/openings.json            generated by the dev and build scripts
src/data/seed.ts                  demo repertoires and history
src/lib/                          chess, tree, SRS, sessions, analytics, PGN
src/store/store.ts                zustand store with persistence
src/store/games.ts                downloaded games, stored separately
src/store/reviews.ts              game reviews and the review run
```

## Deployment

Tempo needs a Node host. Run `bun run build` and then `bun start`, or deploy the
repository to Vercel. Static export is not supported, because the repertoire
detail route `/repertoire/[id]` is dynamic.

The app is client-rendered after mount. The server sends the shell and the
metadata only, because study data lives in `localStorage`.

## Limits

- The snapshot is a 2025 Lichess sample. It does not reflect the current meta or
  your own opponents.
- The Stockfish check is a short search with a small network. It catches moves
  that lose material or a clear advantage, not fine points of theory.
- A game review explains tactics and simple plans. It does not know what you were
  thinking, and it cannot explain every positional idea.
- `localStorage` is small (about 5 MB). Export a backup for large repertoires.
- Import skips games from a custom start position and other chess variants. Your
  own moves marked `?` or `??` are left out with their continuations.
- Only public or unlisted Lichess studies load by link. Export a private one as PGN.
- No cloud sync or accounts yet.

## Licence

Tempo is free software under the GNU General Public License, version 3 or (at
your option) any later version. See [LICENSE](LICENSE). It comes with no
warranty.

The opening names and lines come from
[lichess-org/chess-openings](https://github.com/lichess-org/chess-openings),
which is in the public domain (CC0).
