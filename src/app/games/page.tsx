'use client'

import { Check, ExternalLink, Loader2, RefreshCw, Swords, Target, Undo2, X } from 'lucide-react'
import { useMemo, useRef, useState, type FormEvent } from 'react'
import Link from 'next/link'
import { Board } from '@/components/Board'
import {
  Badge,
  Button,
  Card,
  EmptyState,
  Input,
  Panel,
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
  cx,
} from '@/components/kit'
import { GameReview } from '@/components/GameReview'
import { MoveStats } from '@/components/MoveStats'
import { SITE_NAMES, fetchGames } from '@/lib/game-sources'
import { SPEEDS, findDeviations, score, type Finding, type Site } from '@/lib/games'
import { dateShort, pct, timeAgo } from '@/lib/format'
import { identify } from '@/lib/openings'
import { getStats, useStats } from '@/lib/stats'
import { getNode, sanPath } from '@/lib/tree'
import type { Repertoire } from '@/lib/types'
import { useGames } from '@/store/games'
import { useStore } from '@/store/store'

const SITES: Site[] = ['lichess', 'chesscom']
const PAGE = 40

const KINDS: Record<Finding['kind'], { tab: string; empty: string }> = {
  mistake: { tab: 'You left', empty: 'You played your prepared move every time you had one.' },
  gap: { tab: 'No answer', empty: 'Every opponent move inside your lines has an answer.' },
  end: { tab: 'Past your lines', empty: 'None of your games went past the end of a line.' },
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`

/** The most frequent moves, so a title stays readable when many were tried. */
function topMoves(played: Finding['played']) {
  const rest = played.length - 3
  return played.slice(0, 3).map((p) => p.san).join(', ') + (rest > 0 ? ` and ${rest} more` : '')
}

function numbered(sans: string[]) {
  return sans.map((san, i) => (i % 2 === 0 ? `${i / 2 + 1}. ${san}` : san)).join(' ')
}

/** The moves up to the decision, including an opponent move the tree lacks. */
function lineOf(finding: Finding, rep: Repertoire | undefined) {
  const sans = rep ? sanPath(rep.root, finding.path) : []
  return finding.opponentMove ? [...sans, finding.opponentMove.san] : sans
}

function Account({ site }: { site: Site }) {
  const account = useGames((s) => s.accounts[site])
  const count = useGames((s) => s.games.filter((g) => g.site === site).length)
  const saveGames = useGames((s) => s.saveGames)
  const removeAccount = useGames((s) => s.removeAccount)
  const [username, setUsername] = useState(account?.username ?? '')
  const [max, setMax] = useState('100')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = async (event: FormEvent) => {
    event.preventDefault()
    const name = username.trim().replace(/^@/, '')
    if (!name || busy) return
    setBusy(true)
    setError(null)
    try {
      const games = await fetchGames(site, name, Number(max))
      if (games.length) saveGames(site, name, games)
      else setError(`No recent standard games found for “${name}”.`)
    } catch (e) {
      setError((e as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const same = account && account.username.toLowerCase() === username.trim().toLowerCase()

  return (
    <form onSubmit={load} className="rounded-xl border border-line bg-panel2/40 p-3">
      <div className="flex items-center justify-between gap-2">
        <label htmlFor={`user-${site}`} className="text-xs font-medium">
          {SITE_NAMES[site]}
        </label>
        {account && (
          <span className="flex items-center gap-1 text-[11px] text-muted-foreground">
            {plural(count, 'game')} · updated {timeAgo(account.updatedAt)}
            <button
              type="button"
              className="flex h-5 w-5 items-center justify-center rounded hover:bg-panel2 hover:text-ink"
              onClick={() => {
                removeAccount(site)
                setUsername('')
              }}
              aria-label={`Remove ${SITE_NAMES[site]} games`}
              title="Remove these games"
            >
              <X size={12} />
            </button>
          </span>
        )}
      </div>
      <div className="mt-2 flex flex-wrap gap-2">
        <Input
          id={`user-${site}`}
          value={username}
          onChange={(e) => {
            setUsername(e.target.value)
            setError(null)
          }}
          placeholder="Username"
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
          className="w-auto min-w-32 flex-1"
        />
        <Select value={max} onValueChange={setMax}>
          <SelectTrigger className="w-28" aria-label={`Number of ${SITE_NAMES[site]} games`}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {['50', '100', '200', '400'].map((n) => (
              <SelectItem key={n} value={n}>
                Last {n}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button type="submit" variant={same ? 'outline' : 'primary'} disabled={!username.trim() || busy}>
          {busy ? <Loader2 size={14} className="animate-spin" /> : same ? <RefreshCw size={14} /> : null}
          {busy ? 'Loading…' : same ? 'Update' : 'Get games'}
        </Button>
      </div>
      {error && (
        <p role="alert" className="mt-2 text-[11px] text-danger">
          {error}
        </p>
      )}
    </form>
  )
}

function Row({ finding, rep, active, onSelect }: {
  finding: Finding
  rep: Repertoire | undefined
  active: boolean
  onSelect: () => void
}) {
  const line = lineOf(finding, rep)
  const { win, draw, loss } = score(finding.games)
  const title =
    finding.kind === 'mistake'
      ? `Played ${topMoves(finding.played)} instead of ${finding.expected.map((e) => e.san).join(' or ')}`
      : `No reply to ${line[line.length - 1] ?? 'the first move'}`
  return (
    <button
      onClick={onSelect}
      aria-current={active}
      className={cx(
        'flex w-full items-start gap-3 border-b border-line/60 px-4 py-2.5 text-left transition-colors last:border-0',
        active ? 'bg-brand-soft/60' : 'hover:bg-panel2',
      )}
    >
      <span className="mt-0.5 flex h-7 min-w-7 shrink-0 items-center justify-center rounded-lg bg-panel2 px-1 text-[11px] font-medium tabular">
        {finding.games.length}×
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[13px] font-medium">{title}</span>
        <span className="mt-0.5 block truncate text-[11px] text-muted-foreground">
          {identify(line) ?? rep?.name ?? 'Starting position'}
        </span>
        <span className="mt-0.5 block text-[11px] text-muted-foreground tabular">
          {finding.side === 'white' ? 'White' : 'Black'} · {win} won, {draw} drawn, {loss} lost
        </span>
      </span>
    </button>
  )
}

type Added = { repId: string; undoPath: string[]; san: string; drill: string }

function Detail({ finding, rep, onAdd }: { finding: Finding; rep: Repertoire; onAdd: (san: string) => void }) {
  const { state } = useStats()
  const line = lineOf(finding, rep)
  const name = identify(line) ?? rep.name
  const mistake = finding.kind === 'mistake'
  const popular = state === 'ready' && !mistake ? (getStats(finding.fen)?.moves.slice(0, 5) ?? []) : []
  const lastUci = finding.opponentMove?.uci ?? finding.path[finding.path.length - 1]
  const lastSan = line[line.length - 1]

  const arrows = mistake
    ? [
        ...finding.played.slice(0, 3).map((m) => ({ uci: m.uci, color: 'rgba(248,81,73,0.85)' })),
        ...finding.expected.map((m) => ({ uci: m.uci, color: 'rgba(63,185,80,0.9)' })),
      ].map(({ uci, color }) => ({ startSquare: uci.slice(0, 2), endSquare: uci.slice(2, 4), color }))
    : []

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1.3fr)_minmax(250px,1fr)]">
      <div className="space-y-3">
        <Board
          fen={finding.fen}
          orientation={finding.side}
          interactive={!mistake}
          onMove={(m) => onAdd(m.san)}
          lastMove={lastUci ? { from: lastUci.slice(0, 2), to: lastUci.slice(2, 4) } : null}
          arrows={arrows}
        />
        <p className="rounded-lg border border-line bg-panel px-3 py-2 font-mono text-[12px] leading-5">
          {line.length ? numbered(line) : 'Starting position'}
        </p>
      </div>

      <div className="space-y-4">
        <Panel
          title={mistake ? 'You had a move prepared' : `Choose your reply${lastSan ? ` to ${lastSan}` : ''}`}
          subtitle={`${name} · ${rep.name}`}
        >
          {mistake ? (
            <div className="space-y-3">
              <dl className="grid grid-cols-2 gap-3 text-xs">
                <div>
                  <dt className="text-muted-foreground">Prepared</dt>
                  <dd className="mt-1 font-mono text-sm font-semibold text-brand">
                    {finding.expected.map((e) => e.san).join(' or ')}
                  </dd>
                </div>
                <div>
                  <dt className="text-muted-foreground">Played</dt>
                  <dd className="mt-1 font-mono text-sm font-semibold text-danger">
                    {finding.played.map((p) => (p.count > 1 ? `${p.san} (${p.count}×)` : p.san)).join(', ')}
                  </dd>
                </div>
              </dl>
              <Link href={drillLink(rep, [...line, finding.expected[0].san], name)} className="block">
                <Button variant="primary" className="w-full">
                  <Target size={14} />
                  Drill this line
                </Button>
              </Link>
              <div className="border-t border-line pt-3">
                <p className="text-[11px] text-muted-foreground">Did you mean to play it? Accept it as a second answer.</p>
                <div className="mt-2 flex flex-wrap gap-2">
                  {finding.played.map((p) => (
                    <Button key={p.uci} variant="outline" size="sm" onClick={() => onAdd(p.san)}>
                      Add {p.san}
                    </Button>
                  ))}
                </div>
              </div>
            </div>
          ) : (
            <div className="space-y-3">
              <p className="text-xs leading-5 text-muted-foreground">
                Play a move on the board or pick one below.{' '}
                {finding.opponentMove
                  ? `Tempo adds ${finding.opponentMove.san} and your reply.`
                  : 'Tempo adds it as your answer.'}
              </p>
              {finding.played.length > 0 && (
                <div>
                  <p className="mb-1.5 text-[11px] font-medium">What you played</p>
                  <div className="flex flex-wrap gap-2">
                    {finding.played.map((p) => (
                      <Button key={p.uci} variant="outline" size="sm" onClick={() => onAdd(p.san)}>
                        <span className="font-mono">{p.san}</span>
                        <span className="text-muted-foreground">{p.count}×</span>
                      </Button>
                    ))}
                  </div>
                </div>
              )}
              {popular.length > 0 && (
                <div>
                  <p className="mb-1.5 text-[11px] font-medium">Popular on Lichess</p>
                  <MoveStats moves={popular} onPick={(m) => onAdd(m.san)} />
                </div>
              )}
            </div>
          )}
        </Panel>

        <Panel title={plural(finding.games.length, 'game')} bodyClassName="p-2">
          <ul className="max-h-72 overflow-y-auto">
            {finding.games.map((g) => (
              <li key={g.id}>
                <a
                  href={g.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs hover:bg-panel2"
                >
                  <Badge tone={g.outcome === 'win' ? 'brand' : g.outcome === 'loss' ? 'danger' : 'neutral'}>
                    {g.outcome}
                  </Badge>
                  <span className="min-w-0 flex-1 truncate">
                    {g.opponent}
                    {g.opponentRating ? <span className="text-muted-foreground"> ({g.opponentRating})</span> : null}
                  </span>
                  <span className="shrink-0 text-[11px] text-muted-foreground">
                    {g.speed} · {dateShort(g.ts)}
                  </span>
                  <ExternalLink size={12} className="shrink-0 text-muted-foreground" />
                </a>
              </li>
            ))}
          </ul>
        </Panel>
      </div>
    </div>
  )
}

function drillLink(rep: Repertoire, sans: string[], name: string) {
  return `/train?${new URLSearchParams({ line: sans.join(','), side: rep.side, name, rep: rep.id })}`
}

export default function GamesPage() {
  const games = useGames((s) => s.games)
  const repertoires = useStore((s) => s.repertoires)
  const addMoveTo = useStore((s) => s.addMoveTo)
  const removeNodeAt = useStore((s) => s.removeNodeAt)
  const [view, setView] = useState('review')
  const [speed, setSpeed] = useState<keyof typeof SPEEDS>('all')
  const [kind, setKind] = useState<Finding['kind']>('mistake')
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [visible, setVisible] = useState(PAGE)
  const [added, setAdded] = useState<Added | null>(null)
  const detailRef = useRef<HTMLDivElement>(null)

  const report = useMemo(
    () => findDeviations(games.filter(SPEEDS[speed].keep), repertoires),
    [games, repertoires, speed],
  )
  const list = report.findings.filter((f) => f.kind === kind)
  const selected = list.find((f) => f.key === selectedKey) ?? list[0]
  const rep = selected ? repertoires.find((r) => r.id === selected.repId) : undefined
  const addedRep = added ? repertoires.find((r) => r.id === added.repId) : undefined
  const gamesOf = (k: Finding['kind']) =>
    report.findings.reduce((n, f) => (f.kind === k ? n + f.games.length : n), 0)
  const share = (n: number) => (report.checked ? pct(n / report.checked) : '—')

  const add = (san: string) => {
    if (!selected || !rep) return
    let path = selected.path
    let undoPath: string[] | null = null
    if (selected.opponentMove) {
      const next = addMoveTo(rep.id, path, selected.opponentMove.san)
      if (!next) return
      path = next
      undoPath = next
    }
    const line = lineOf(selected, rep)
    const next = addMoveTo(rep.id, path, san)
    if (!next) return
    setAdded({
      repId: rep.id,
      undoPath: undoPath ?? next,
      san,
      drill: drillLink(rep, [...line, san], identify([...line, san]) ?? rep.name),
    })
  }

  const missing = (['white', 'black'] as const).filter((side) => report.noRepertoire[side] > 0)

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-[22px] font-semibold tracking-tight">My games</h2>
        <p className="mt-1 text-xs text-muted-foreground">
          Find the mistakes and missed chances in your own games, and see where you left your repertoire.
        </p>
      </div>

      <div className="grid gap-3 lg:grid-cols-2">
        {SITES.map((site) => (
          <Account key={site} site={site} />
        ))}
      </div>

      {!games.length ? (
        <Card>
          <EmptyState
            icon={<Swords size={20} />}
            title="No games yet"
            description="Enter a Lichess or Chess.com username above. Your browser downloads the public games directly, with no login, and keeps them on this device."
          />
        </Card>
      ) : (
        <Tabs value={view} onValueChange={setView} className="gap-5">
          <TabsList className="self-start">
            <TabsTrigger value="review">Whole games</TabsTrigger>
            <TabsTrigger value="openings">Openings</TabsTrigger>
          </TabsList>
          <TabsContent value="review">
            <GameReview games={games} />
          </TabsContent>
          <TabsContent value="openings" className="space-y-5">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
              {[
                { label: 'Games checked', value: String(report.checked), sub: `${report.stayed} stayed in your lines` },
                { label: 'Prepared depth', value: report.averageDepth.toFixed(1), sub: 'of your moves per game' },
                { label: 'You left', value: share(gamesOf('mistake')), sub: 'played another move than prepared' },
                { label: 'No answer', value: share(gamesOf('gap')), sub: 'met a move you had no reply to' },
              ].map((kpi) => (
                <Card key={kpi.label} className="p-4">
                  <p className="text-[10px] font-medium uppercase tracking-[0.08em] text-muted-foreground">{kpi.label}</p>
                  <p className="mt-2 text-2xl font-semibold tabular">{kpi.value}</p>
                  <p className="mt-1 text-[11px] text-muted-foreground">{kpi.sub}</p>
                </Card>
              ))}
            </div>

            {missing.length > 0 && (
              <p className="rounded-lg border border-warn/30 bg-warn/10 px-3 py-2 text-xs">
                {missing.map((side) => `${plural(report.noRepertoire[side], 'game')} as ${side === 'white' ? 'White' : 'Black'}`).join(' and ')}{' '}
                not checked, because you have no repertoire for that side yet.{' '}
                <Link href="/repertoire" className="underline">
                  Create one
                </Link>
              </p>
            )}

            {added && addedRep && (
              <div
                role="status"
                className="flex flex-wrap items-center gap-2 rounded-lg border border-brand/30 bg-brand-soft/50 px-3 py-2 text-xs"
              >
                <Check size={14} className="text-brand" />
                <span>
                  Added <span className="font-mono font-medium">{added.san}</span> to {addedRep.name}.
                </span>
                <span className="ml-auto flex gap-2">
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => {
                      if (getNode(addedRep.root, added.undoPath)) removeNodeAt(added.repId, added.undoPath)
                      setAdded(null)
                    }}
                  >
                    <Undo2 size={13} /> Undo
                  </Button>
                  <Link href={added.drill}>
                    <Button variant="outline" size="sm">
                      <Target size={13} /> Drill it
                    </Button>
                  </Link>
                </span>
              </div>
            )}

            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,380px)_minmax(0,1fr)]">
              <Card className="flex max-h-[60vh] flex-col overflow-hidden lg:max-h-[calc(100vh-9rem)]">
                <div className="space-y-3 border-b border-line p-4">
                  <Tabs
                    value={kind}
                    onValueChange={(v) => {
                      setKind(v as Finding['kind'])
                      setVisible(PAGE)
                    }}
                  >
                    <TabsList>
                      {(Object.keys(KINDS) as Finding['kind'][]).map((k) => (
                        <TabsTrigger key={k} value={k} className="px-2">
                          {KINDS[k].tab}
                          <span className="ml-1 text-muted-foreground tabular">{gamesOf(k)}</span>
                        </TabsTrigger>
                      ))}
                    </TabsList>
                  </Tabs>
                  <Select value={speed} onValueChange={(v) => setSpeed(v as keyof typeof SPEEDS)}>
                    <SelectTrigger className="w-full" aria-label="Time controls">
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
                </div>
                <div className="flex-1 overflow-y-auto">
                  {list.slice(0, visible).map((f) => (
                    <Row
                      key={f.key}
                      finding={f}
                      rep={repertoires.find((r) => r.id === f.repId)}
                      active={f === selected}
                      onSelect={() => {
                        setSelectedKey(f.key)
                        if (window.matchMedia('(max-width: 1023px)').matches) {
                          detailRef.current?.scrollIntoView({ behavior: 'smooth' })
                        }
                      }}
                    />
                  ))}
                  {visible < list.length && (
                    <div className="p-3">
                      <Button variant="ghost" size="sm" className="w-full" onClick={() => setVisible((v) => v + PAGE)}>
                        Load more · {list.length - visible} left
                      </Button>
                    </div>
                  )}
                  {!list.length && (
                    <p className="px-4 py-10 text-center text-xs text-muted-foreground">
                      {report.checked ? KINDS[kind].empty : 'No games to compare with these settings.'}
                    </p>
                  )}
                </div>
              </Card>

              <div ref={detailRef} className="scroll-mt-20">
                {selected && rep && <Detail key={selected.key} finding={selected} rep={rep} onAdd={add} />}
              </div>
            </div>
          </TabsContent>
        </Tabs>
      )}
    </div>
  )
}
