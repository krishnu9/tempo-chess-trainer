'use client'

import { Cpu, Plus, Square } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Badge, Button, Modal, Panel, Progress } from '@/components/kit'
import { legalMoves, playUci, turn } from '@/lib/chess'
import {
  CONFIRM_NODES,
  aborted,
  createJudge,
  formatEval,
  poolSize,
  severity,
  startEngine,
  type Analysis,
  type Engine,
} from '@/lib/engine'
import { checkMoves, type WeakMove } from '@/lib/engine-check'
import { countNodes, getNode, sanPath } from '@/lib/tree'
import type { Repertoire } from '@/lib/types'
import { useStore } from '@/store/store'

const message = (e: unknown) => (e instanceof Error ? e.message : 'The check failed.')

function PositionEval({ fen, onAdd }: { fen: string; onAdd: (san: string) => void }) {
  const engine = useRef<Engine | null>(null)
  const known = useRef(new Map<string, Analysis>())
  const [shown, setShown] = useState<{ fen: string; analysis?: Analysis; error?: string } | null>(null)

  useEffect(
    () => () => {
      engine.current?.close()
      engine.current = null
    },
    [],
  )

  const over = legalMoves(fen).length === 0
  useEffect(() => {
    if (over) return
    const cached = known.current.get(fen)
    let alive = true
    // The pause skips positions the user only steps through.
    const timer = setTimeout(
      async () => {
        try {
          engine.current ??= startEngine()
          const analysis = cached ?? (await engine.current.analyse(fen, { nodes: CONFIRM_NODES }))
          known.current.set(fen, analysis)
          if (alive) setShown({ fen, analysis })
        } catch (e) {
          if (aborted(e)) return
          engine.current = null
          if (alive) setShown({ fen, error: message(e) })
        }
      },
      cached ? 0 : 200,
    )
    return () => {
      alive = false
      clearTimeout(timer)
    }
  }, [fen, over])

  const current = shown?.fen === fen ? shown : null
  const best = current?.analysis ? playUci(fen, current.analysis.best) : null
  if (over) return <p className="text-[11px] text-muted-foreground">The game is over in this position.</p>
  if (current?.error) return <p className="text-[11px] text-danger">{current.error}</p>
  if (!current?.analysis || !best) return <p className="text-[11px] text-muted-foreground">Evaluating…</p>
  return (
    <div className="flex items-center gap-3">
      <span className="font-mono text-lg font-semibold tabular">
        {formatEval(current.analysis.cp, turn(fen) === 'white')}
      </span>
      <p className="min-w-0 flex-1 text-[11px] text-muted-foreground">
        Best move <span className="font-mono font-medium text-ink">{best.san}</span> · depth {current.analysis.depth}
      </p>
      <Button variant="subtle" size="sm" onClick={() => onAdd(best.san)} aria-label={`Open ${best.san}`}>
        <Plus size={13} />
      </Button>
    </div>
  )
}

export function EnginePanel({
  rep,
  path,
  onSelect,
}: {
  rep: Repertoire
  path: string[]
  onSelect: (path: string[]) => void
}) {
  const addMoveTo = useStore((s) => s.addMoveTo)
  const removeNodeAt = useStore((s) => s.removeNodeAt)
  const [evaluate, setEvaluate] = useState(false)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [report, setReport] = useState<{ checked: number; weak: WeakMove[] } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [replacing, setReplacing] = useState<WeakMove | null>(null)
  const engine = useRef<Engine | null>(null)

  useEffect(() => () => engine.current?.close(), [])

  const node = getNode(rep.root, path) ?? rep.root

  const check = async () => {
    const current = startEngine(poolSize())
    engine.current = current
    setError(null)
    setReport(null)
    setProgress({ done: 0, total: 0 })
    try {
      setReport(
        await checkMoves(rep.root, rep.side, createJudge(current.analyse), (done, total) => setProgress({ done, total })),
      )
    } catch (e) {
      if (!aborted(e)) setError(message(e))
    } finally {
      current.close()
      setProgress(null)
    }
  }

  // The tree may have changed since the check ran.
  const places = (move: WeakMove) =>
    move.paths.filter((p) => getNode(rep.root, p)?.children.some((c) => c.uci === move.uci))
  const weak = report?.weak.filter((move) => places(move).length) ?? []

  /** Moves that go away with the weak move, not counting the move itself. */
  const continuation = (move: WeakMove) =>
    places(move).reduce((n, p) => {
      const child = getNode(rep.root, [...p, move.uci])
      return n + (child ? countNodes(child) - 1 : 0)
    }, 0)

  const replace = (move: WeakMove) => {
    const paths = places(move)
    for (const p of paths) {
      removeNodeAt(rep.id, [...p, move.uci])
      addMoveTo(rep.id, p, move.bestSan)
    }
    setReplacing(null)
    onSelect([...paths[0], move.best])
  }

  const add = (san: string) => {
    const next = addMoveTo(rep.id, path, san)
    if (next) onSelect(next)
  }

  return (
    <Panel
      title="Stockfish"
      subtitle="Runs on this device"
      action={
        <Button variant="ghost" size="sm" aria-pressed={evaluate} onClick={() => setEvaluate((on) => !on)}>
          <Cpu size={13} />
          {evaluate ? 'Hide evaluation' : 'Evaluate position'}
        </Button>
      }
    >
      <div className="space-y-3">
        {evaluate && <PositionEval fen={node.fen} onAdd={add} />}
        {progress ? (
          <div role="status">
            <Progress value={progress.total ? progress.done / progress.total : 0} />
            <div className="mt-1.5 flex items-center justify-between">
              <p className="text-[11px] text-muted-foreground tabular">
                {progress.done ? `${progress.done} of ${progress.total} moves checked` : 'Starting Stockfish…'}
              </p>
              <Button variant="ghost" size="sm" onClick={() => engine.current?.close()}>
                <Square size={11} /> Stop
              </Button>
            </div>
          </div>
        ) : (
          <Button variant="outline" size="sm" className="w-full" onClick={check} disabled={!rep.root.children.length}>
            Check my moves
          </Button>
        )}
        {error && (
          <p role="alert" className="text-[11px] text-danger">
            {error}
          </p>
        )}
        {report && !weak.length && (
          <p className="text-[11px] text-muted-foreground">
            {report.weak.length
              ? 'No weak moves left from this check.'
              : `No weak moves among the ${report.checked} you have prepared.`}
          </p>
        )}
        {weak.length > 0 && (
          <div>
            <p className="text-[11px] text-muted-foreground">
              Weak moves: {weak.length} of {report?.checked} checked. A gambit you play on purpose can appear here too.
            </p>
            <ul className="mt-2 max-h-72 divide-y divide-line overflow-y-auto">
              {weak.map((move) => {
                const at = places(move)[0]
                const level = severity(move.loss)
                const white = turn(move.fen) === 'white'
                return (
                  <li key={`${move.fen} ${move.uci}`} className="flex items-center gap-2 py-2">
                    <button className="min-w-0 flex-1 text-left" onClick={() => onSelect([...at, move.uci])}>
                      <span className="flex items-center gap-1.5">
                        <span className="font-mono text-[12px] font-medium">{move.san}</span>
                        <Badge tone={level === 'inaccuracy' ? 'warn' : 'danger'}>{level}</Badge>
                        <span className="text-[11px] text-muted-foreground tabular">
                          {formatEval(move.bestCp, white)} to {formatEval(move.cp, white)}
                        </span>
                      </span>
                      <span className="block truncate text-[10px] text-muted-foreground">
                        after {sanPath(rep.root, at).join(' ') || 'the start'}
                      </span>
                    </button>
                    <Button
                      variant="subtle"
                      size="sm"
                      onClick={() => (continuation(move) ? setReplacing(move) : replace(move))}
                    >
                      Use {move.bestSan}
                    </Button>
                  </li>
                )
              })}
            </ul>
          </div>
        )}
      </div>

      <Modal
        open={replacing !== null}
        onClose={() => setReplacing(null)}
        title={replacing ? `Replace ${replacing.san} with ${replacing.bestSan}?` : ''}
        footer={
          <>
            <Button variant="ghost" onClick={() => setReplacing(null)}>
              Cancel
            </Button>
            <Button variant="danger" onClick={() => replacing && replace(replacing)}>
              Replace
            </Button>
          </>
        }
      >
        {replacing && (
          <p className="text-sm text-muted-foreground">
            This also deletes everything you have prepared after {replacing.san} ({continuation(replacing)}{' '}
            {continuation(replacing) === 1 ? 'move' : 'moves'}).
          </p>
        )}
      </Modal>
    </Panel>
  )
}
