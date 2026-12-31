'use client'

import { ChevronLeft, ChevronRight, ExternalLink, Microscope, SkipBack, SkipForward, Square, X } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { Area, AreaChart, ReferenceDot, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Board } from '@/components/Board'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Panel,
  Progress,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  cx,
} from '@/components/kit'
import { START_FEN } from '@/lib/chess'
import { formatEval, severity, winChance } from '@/lib/engine'
import { explain, lineSans, themeLabel, themeTip, type Phase, type ThemeKey } from '@/lib/explain'
import { dateShort } from '@/lib/format'
import { SPEEDS, type PlayedGame } from '@/lib/games'
import { replayGame, type Ply } from '@/lib/review'
import { useReviewRun, useReviews, type SavedMoment, type SavedReview } from '@/store/reviews'

const PAGE = 40
const THEMES_SHOWN = 6
const PHASES: Record<Phase, string> = { opening: 'Opening', middlegame: 'Middlegame', endgame: 'Endgame' }

const RED = 'rgba(248,81,73,0.85)'
const GREEN = 'rgba(63,185,80,0.9)'

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`
const moveNumber = (ply: number) => `${Math.floor(ply / 2) + 1}${ply % 2 ? '…' : '.'}`
const arrow = (uci: string, color: string) => ({ startSquare: uci.slice(0, 2), endSquare: uci.slice(2, 4), color })

function Bar({ value, max }: { value: number; max: number }) {
  return (
    <span className="block h-1.5 overflow-hidden rounded-full bg-panel2">
      <span className="block h-full rounded-full bg-info" style={{ width: `${(value / Math.max(1, max)) * 100}%` }} />
    </span>
  )
}

function Summary({ reviews, theme, onTheme }: {
  reviews: SavedReview[]
  theme: ThemeKey | null
  onTheme: (key: ThemeKey | null) => void
}) {
  const { themes, phases, total } = useMemo(() => {
    const counts = new Map<ThemeKey, { moves: number; games: number }>()
    const phases: Record<Phase, number> = { opening: 0, middlegame: 0, endgame: 0 }
    let total = 0
    for (const { moments } of reviews) {
      const seen = new Set<ThemeKey>()
      for (const { key, phase } of moments) {
        const count = counts.get(key) ?? { moves: 0, games: 0 }
        count.moves++
        if (!seen.has(key)) count.games++
        seen.add(key)
        counts.set(key, count)
        phases[phase]++
        total++
      }
    }
    // "Better plans" is what is left when no theme fits, so it goes last.
    const rest = (key: ThemeKey) => Number(key === 'missed:plan')
    const themes = [...counts].sort((a, b) => rest(a[0]) - rest(b[0]) || b[1].moves - a[1].moves)
    return { themes, phases, total }
  }, [reviews])

  const worst = (Object.keys(phases) as Phase[]).reduce((a, b) => (phases[b] > phases[a] ? b : a))
  // Keeps the chosen theme in view when new reviews push it down.
  const shown = themes.filter(([key], i) => i < THEMES_SHOWN || key === theme)

  return (
    <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_300px]">
      <Panel title="What you miss most" subtitle="Pick one to see those moves only" bodyClassName="p-2">
        {total ? (
          <ul className="grid gap-x-3 sm:grid-cols-2">
            {shown.map(([key, { moves, games }]) => (
              <li key={key}>
                <button
                  onClick={() => onTheme(key === theme ? null : key)}
                  aria-pressed={key === theme}
                  className={cx(
                    'w-full rounded-lg px-3 py-2 text-left transition-colors',
                    key === theme ? 'bg-brand-soft/60' : 'hover:bg-panel2',
                  )}
                >
                  <span className="flex items-baseline justify-between gap-2">
                    <span className="text-[13px] font-medium">{themeLabel(key)}</span>
                    <span className="shrink-0 text-[11px] text-muted-foreground tabular">
                      {moves}× in {plural(games, 'game')}
                    </span>
                  </span>
                  <span className="mt-1.5 block">
                    <Bar value={moves} max={Math.max(...themes.map(([, count]) => count.moves))} />
                  </span>
                  <span className="mt-1.5 block text-[11px] leading-4 text-muted-foreground">{themeTip(key)}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="px-2 py-4 text-xs text-muted-foreground">No mistakes found in the reviewed games.</p>
        )}
      </Panel>
      <Panel title={plural(reviews.length, 'game') + ' reviewed'} subtitle="Mistakes and blunders on your moves">
        <p className="text-2xl font-semibold tabular">{(total / reviews.length).toFixed(1)}</p>
        <p className="text-[11px] text-muted-foreground">per game</p>
        <dl className="mt-4 space-y-3">
          {(Object.keys(PHASES) as Phase[]).map((phase) => (
            <div key={phase}>
              <div className="mb-1 flex justify-between text-[11px]">
                <dt className={cx(total > 0 && phase === worst ? 'font-medium' : 'text-muted-foreground')}>
                  {PHASES[phase]}
                </dt>
                <dd className="text-muted-foreground tabular">{phases[phase]}</dd>
              </div>
              <Bar value={phases[phase]} max={phases[worst]} />
            </div>
          ))}
        </dl>
      </Panel>
    </div>
  )
}

type Point = { at: number; chance: number; label: string; score: string }

function ChartTip({ active, payload }: { active?: boolean; payload?: { payload: Point }[] }) {
  const point = active && payload?.[0]?.payload
  if (!point) return null
  return (
    <div className="rounded-lg border border-line bg-panel px-2.5 py-1.5 text-[11px] shadow-sm">
      <p className="font-mono font-medium">{point.label}</p>
      <p className="text-muted-foreground tabular">
        {point.score} · your win chance {Math.round(point.chance)}%
      </p>
    </div>
  )
}

function Chart({ game, review, plies, at, onPick }: {
  game: PlayedGame
  review: SavedReview
  plies: Ply[]
  at: number
  onPick: (at: number) => void
}) {
  const hovered = useRef(0)
  const data = useMemo<Point[]>(
    () =>
      review.evals.map((cp, i) => ({
        at: i,
        chance: winChance(game.side === 'white' ? cp : -cp),
        label: i ? `${moveNumber(i - 1)} ${plies[i - 1]?.san ?? ''}` : 'Start',
        score: formatEval(cp, true),
      })),
    [review, plies, game.side],
  )
  return (
    <div>
      <p className="mb-1 text-[11px] text-muted-foreground">Your win chance. Dots are your mistakes. Click to jump to a move.</p>
      <div className="h-[110px] cursor-pointer" onClick={() => onPick(hovered.current)}>
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart
            data={data}
            margin={{ top: 6, right: 6, bottom: 0, left: 6 }}
            onMouseMove={(state) => {
              if (state.activeTooltipIndex != null) hovered.current = Number(state.activeTooltipIndex)
            }}
          >
            <XAxis dataKey="at" type="number" domain={[0, 'dataMax']} hide />
            <YAxis domain={[0, 100]} hide />
            <ReferenceLine y={50} stroke="var(--line)" />
            <ReferenceLine x={at} stroke="var(--muted)" />
            <Tooltip content={<ChartTip />} cursor={{ stroke: 'var(--muted)', strokeDasharray: '3 3' }} />
            <Area
              dataKey="chance"
              stroke="var(--info)"
              strokeWidth={2}
              fill="var(--info)"
              fillOpacity={0.12}
              isAnimationActive={false}
            />
            {review.moments.map((m) => (
              <ReferenceDot
                key={m.ply}
                x={m.ply + 1}
                y={data[m.ply + 1]?.chance}
                r={4}
                fill="var(--danger)"
                stroke="var(--panel)"
                strokeWidth={2}
              />
            ))}
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  )
}

type LineView = { kind: 'best' | 'reply'; step: number }

function Line({ title, moves, ply, step, onStep }: {
  title: string
  moves: { san: string }[]
  /** Index of the first move in the game. */
  ply: number
  step: number | null
  onStep: (step: number) => void
}) {
  if (!moves.length) return null
  return (
    <div>
      <p className="mb-1 text-[11px] font-medium">{title}</p>
      <p className="flex flex-wrap gap-x-0.5 gap-y-1 font-mono text-[12px] leading-5">
        {moves.map((m, i) => (
          <button
            key={i}
            onClick={() => onStep(i)}
            aria-current={step === i}
            className={cx('rounded px-1', step === i ? 'bg-brand-soft text-brand' : 'hover:bg-panel2')}
          >
            {(i === 0 || (ply + i) % 2 === 0) && (
              <span className="text-muted-foreground">{moveNumber(ply + i)} </span>
            )}
            {m.san}
          </button>
        ))}
      </p>
    </div>
  )
}

function Detail({ game, review, start }: { game: PlayedGame; review: SavedReview; start: number }) {
  const { plies } = useMemo(() => replayGame(game.sans), [game.sans])
  /** Moves played so far. A mistake is shown from the position before it. */
  const [at, setAt] = useState(start)
  const [line, setLine] = useState<LineView | null>(null)
  const go = (next: number) => {
    setAt(Math.max(0, Math.min(plies.length, next)))
    setLine(null)
  }

  const moment = review.moments.find((m) => m.ply === at)
  const index = moment ? review.moments.indexOf(moment) : -1
  const earlier = review.moments.findLast((m) => m.ply < at)
  const later = review.moments.find((m) => m.ply > at)
  const fen = at ? plies[at - 1].after : START_FEN
  const shown = useMemo(() => {
    if (!moment) return null
    const ply = plies[moment.ply]
    return {
      ...explain(moment, plies),
      san: ply.san,
      best: lineSans(ply.before, moment.best),
      reply: lineSans(ply.after, moment.reply),
    }
  }, [moment, plies])

  const preview = line && shown ? shown[line.kind][line.step] : null
  const last = preview?.uci ?? plies[at - 1]?.uci
  const step = (kind: LineView['kind']) => (line?.kind === kind ? line.step : null)

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(270px,1fr)]">
      <div className="space-y-3">
        <Board
          fen={preview?.fen ?? fen}
          orientation={game.side}
          interactive={false}
          lastMove={last ? { from: last.slice(0, 2), to: last.slice(2, 4) } : null}
          arrows={
            moment && !preview ? [arrow(plies[at].uci, RED), arrow(moment.best[0], GREEN)] : []
          }
        />
        <div className="flex items-center justify-center gap-1">
          <Button variant="ghost" size="sm" onClick={() => go(0)} disabled={!at} aria-label="Start of the game">
            <SkipBack size={14} />
          </Button>
          <Button variant="ghost" size="sm" onClick={() => go(at - 1)} disabled={!at} aria-label="Previous move">
            <ChevronLeft size={14} />
          </Button>
          <span className="min-w-24 text-center font-mono text-[12px]">
            {preview ? 'Line shown' : at ? `${moveNumber(at - 1)} ${plies[at - 1].san}` : 'Start'}
          </span>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => go(at + 1)}
            disabled={at === plies.length}
            aria-label="Next move"
          >
            <ChevronRight size={14} />
          </Button>
          <Button
            variant="ghost"
            size="sm"
            onClick={() => go(plies.length)}
            disabled={at === plies.length}
            aria-label="End of the game"
          >
            <SkipForward size={14} />
          </Button>
        </div>
        <Chart game={game} review={review} plies={plies} at={at} onPick={go} />
      </div>

      <div className="space-y-4">
        <Panel
          title={
            moment && shown
              ? `${moveNumber(moment.ply)} ${shown.san}`
              : review.moments.length
                ? `${plural(review.moments.length, 'mistake')} in this game`
                : 'No big mistakes'
          }
          subtitle={
            moment && shown ? (
              <>
                {themeLabel(shown.key)} · {PHASES[shown.phase]}
              </>
            ) : (
              `${game.opponent} · ${plural(review.inaccuracies, 'smaller slip')}`
            )
          }
          action={
            moment ? (
              <Badge tone="danger">{severity(moment.loss)}</Badge>
            ) : (
              <a href={game.url} target="_blank" rel="noreferrer" aria-label="Open the game">
                <ExternalLink size={14} className="text-muted-foreground hover:text-ink" />
              </a>
            )
          }
        >
          {moment && shown ? (
            <div className="space-y-4">
              <div>
                <p className="text-[11px] font-medium text-danger">What went wrong</p>
                <p className="mt-1 text-[13px] leading-5">{shown.happened}</p>
              </div>
              <div>
                <p className="text-[11px] font-medium text-brand">What you missed</p>
                <p className="mt-1 text-[13px] leading-5">{shown.better}</p>
              </div>
              <p className="text-[11px] text-muted-foreground tabular">
                Your win chance: {Math.round(winChance(moment.bestCp))}% with the best move,{' '}
                {Math.round(winChance(moment.cp))}% after yours.
                {moment.escaped && ' Your opponent gave it back on the next move.'}
              </p>
              <div className="space-y-3 border-t border-line pt-3">
                <Line
                  title="Better line"
                  moves={shown.best}
                  ply={moment.ply}
                  step={step('best')}
                  onStep={(s) => setLine({ kind: 'best', step: s })}
                />
                <Line
                  title={`Expected after ${shown.san}`}
                  moves={shown.reply}
                  ply={moment.ply + 1}
                  step={step('reply')}
                  onStep={(s) => setLine({ kind: 'reply', step: s })}
                />
                {line && (
                  <Button variant="ghost" size="sm" onClick={() => setLine(null)}>
                    Back to the game
                  </Button>
                )}
              </div>
              <p className="rounded-lg bg-panel2 px-3 py-2 text-[11px] leading-4 text-muted-foreground">
                {themeTip(shown.key)}
              </p>
            </div>
          ) : (
            <p className="text-xs leading-5 text-muted-foreground">
              {review.moments.length
                ? 'Step through the game, or go to the next mistake.'
                : 'None of your moves gave up much. Step through the game or pick another one.'}
            </p>
          )}
          {review.moments.length > 0 && (
            <div className="mt-4 flex items-center justify-between gap-2 border-t border-line pt-3">
              <Button variant="outline" size="sm" disabled={!earlier} onClick={() => earlier && go(earlier.ply)}>
                <ChevronLeft size={13} /> Previous
              </Button>
              <span className="whitespace-nowrap text-[11px] text-muted-foreground tabular">
                {index >= 0 ? `${index + 1} of ${review.moments.length}` : ''}
              </span>
              <Button variant="primary" size="sm" disabled={!later} onClick={() => later && go(later.ply)}>
                Next mistake <ChevronRight size={13} />
              </Button>
            </div>
          )}
        </Panel>
      </div>
    </div>
  )
}

type Item = { game: PlayedGame; review?: SavedReview; moment?: SavedMoment }

function Row({ item, active, onSelect }: { item: Item; active: boolean; onSelect: () => void }) {
  const { game, review, moment } = item
  return (
    <button
      onClick={onSelect}
      aria-current={active}
      className={cx(
        'flex w-full items-center gap-3 border-b border-line/60 px-4 py-2.5 text-left transition-colors last:border-0',
        active ? 'bg-brand-soft/60' : 'hover:bg-panel2',
      )}
    >
      <Badge tone={game.outcome === 'win' ? 'brand' : game.outcome === 'loss' ? 'danger' : 'neutral'}>
        {game.outcome}
      </Badge>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium">
          {moment ? (
            <>
              <span className="font-mono">
                {moveNumber(moment.ply)} {game.sans[moment.ply]}
              </span>{' '}
              <span className="font-normal text-muted-foreground">against {game.opponent}</span>
            </>
          ) : (
            game.opponent
          )}
        </span>
        <span className="mt-0.5 block text-[11px] text-muted-foreground">
          {game.side === 'white' ? 'White' : 'Black'} · {game.speed} · {dateShort(game.ts)}
        </span>
      </span>
      <span className="shrink-0 text-[11px] text-muted-foreground tabular">
        {moment
          ? severity(moment.loss)
          : review
            ? review.moments.length
              ? plural(review.moments.length, 'mistake')
              : 'clean'
            : 'not reviewed'}
      </span>
    </button>
  )
}

export function GameReview({ games }: { games: PlayedGame[] }) {
  const reviews = useReviews((s) => s.reviews)
  const { progress, error, start, stop } = useReviewRun()
  const [speed, setSpeed] = useState<keyof typeof SPEEDS>('all')
  const [batch, setBatch] = useState('10')
  const [theme, setTheme] = useState<ThemeKey | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [visible, setVisible] = useState(PAGE)
  const detailRef = useRef<HTMLDivElement>(null)

  const latest = useMemo(
    () => games.filter(SPEEDS[speed].keep).sort((a, b) => b.ts - a.ts),
    [games, speed],
  )
  const whole = latest.filter((g) => g.full)
  const waiting = whole.filter((g) => !reviews[g.id])
  const reviewed = useMemo(
    () => latest.flatMap((g) => (reviews[g.id] ? [reviews[g.id]] : [])),
    [latest, reviews],
  )

  const items: Item[] = theme
    ? latest.flatMap((game) =>
        (reviews[game.id]?.moments ?? [])
          .filter((m) => m.key === theme)
          .map((moment) => ({ game, review: reviews[game.id], moment })),
      )
    : latest.map((game) => ({ game, review: reviews[game.id] }))
  const keyOf = (item: Item) => `${item.game.id}:${item.moment?.ply ?? ''}`
  const selected = items.find((i) => keyOf(i) === selectedKey) ?? items.find((i) => i.review) ?? items[0]

  const pickTheme = (key: ThemeKey | null) => {
    setTheme(key)
    setSelectedKey(null)
    setVisible(PAGE)
  }

  return (
    <div className="space-y-5">
      <Card className="p-4">
        {progress ? (
          <div role="status">
            <Progress value={(progress.done + progress.part) / progress.total} />
            <div className="mt-2 flex items-center justify-between gap-3">
              <p className="text-xs text-muted-foreground tabular">
                Reviewing game {progress.done + 1} of {progress.total}. You can use the rest of Tempo meanwhile.
              </p>
              <Button variant="ghost" size="sm" onClick={stop}>
                <Square size={11} /> Stop
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex flex-wrap items-center gap-2">
            <p className="mr-auto text-xs text-muted-foreground">
              {!whole.length && latest.length
                ? 'These games were saved without their endings. Press Update above to load them in full.'
                : waiting.length
                  ? `Stockfish goes through every move on this device. ${plural(waiting.length, 'game')} not reviewed yet.`
                  : latest.length
                    ? 'All of these games are reviewed.'
                    : 'No games with this time control.'}
            </p>
            <Select
              value={speed}
              onValueChange={(v) => {
                setSpeed(v as keyof typeof SPEEDS)
                pickTheme(null)
              }}
            >
              <SelectTrigger className="w-44" aria-label="Time controls">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {Object.entries(SPEEDS).map(([value, { label }]) => (
                  <SelectItem key={value} value={value}>
                    {label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Select value={batch} onValueChange={setBatch}>
              <SelectTrigger className="w-28" aria-label="Number of games to review">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {['5', '10', '25', '50'].map((n) => (
                  <SelectItem key={n} value={n}>
                    Next {n}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="primary"
              disabled={!waiting.length}
              onClick={() => start(waiting.slice(0, Number(batch)))}
            >
              <Microscope size={14} /> Review games
            </Button>
          </div>
        )}
        {error && (
          <p role="alert" className="mt-2 text-[11px] text-danger">
            {error}
          </p>
        )}
      </Card>

      {reviewed.length > 0 && <Summary reviews={reviewed} theme={theme} onTheme={pickTheme} />}

      {selected && (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,340px)_minmax(0,1fr)]">
          <Card className="flex max-h-[50vh] flex-col overflow-hidden lg:max-h-[calc(100vh-9rem)]">
            <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
              <p className="text-[13px] font-medium">{theme ? themeLabel(theme) : 'Games'}</p>
              {theme && (
                <Button variant="ghost" size="sm" onClick={() => pickTheme(null)}>
                  <X size={12} /> All games
                </Button>
              )}
            </div>
            <div className="flex-1 overflow-y-auto">
              {items.slice(0, visible).map((item) => (
                <Row
                  key={keyOf(item)}
                  item={item}
                  active={item === selected}
                  onSelect={() => {
                    setSelectedKey(keyOf(item))
                    if (window.matchMedia('(max-width: 1023px)').matches) {
                      detailRef.current?.scrollIntoView({ behavior: 'smooth' })
                    }
                  }}
                />
              ))}
              {visible < items.length && (
                <div className="p-3">
                  <Button variant="ghost" size="sm" className="w-full" onClick={() => setVisible((v) => v + PAGE)}>
                    Load more · {items.length - visible} left
                  </Button>
                </div>
              )}
            </div>
          </Card>

          <div ref={detailRef} className="scroll-mt-20">
            {selected.review ? (
              <Detail
                key={keyOf(selected)}
                game={selected.game}
                review={selected.review}
                start={selected.moment?.ply ?? selected.review.moments[0]?.ply ?? 0}
              />
            ) : (
              <Card>
                <EmptyState
                  icon={<Microscope size={20} />}
                  title="Not reviewed yet"
                  description={
                    selected.game.full
                      ? 'Stockfish checks every move, then Tempo explains your mistakes and what you missed.'
                      : 'Only the opening of this game is saved. Press Update above to load it in full.'
                  }
                  action={
                    selected.game.full && (
                      <Button variant="primary" disabled={!!progress} onClick={() => start([selected.game])}>
                        Review this game
                      </Button>
                    )
                  }
                />
              </Card>
            )}
          </div>
        </div>
      )}
    </div>
  )
}
