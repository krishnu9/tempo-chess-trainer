'use client'

import { AlertTriangle, Zap } from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import { Button, Modal, Progress } from '@/components/kit'
import { aborted, createJudge, poolSize, startEngine, type Engine } from '@/lib/engine'
import { draftSound, type Swap } from '@/lib/engine-check'
import { lookup } from '@/lib/stats'
import { sanPath } from '@/lib/tree'
import type { Repertoire } from '@/lib/types'
import { useStore } from '@/store/store'

export function DraftDialog({
  rep,
  open,
  onClose,
  onDrafted,
}: {
  rep: Repertoire
  open: boolean
  onClose: () => void
  onDrafted: (added: number) => void
}) {
  const draft = useStore((s) => s.draft)
  const setRoot = useStore((s) => s.setRoot)
  const [check, setCheck] = useState(true)
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [result, setResult] = useState<{ added: number; swaps: Swap[] } | null>(null)
  const engine = useRef<Engine | null>(null)

  useEffect(() => () => engine.current?.close(), [])

  const close = () => {
    engine.current?.close()
    setError(null)
    setResult(null)
    onClose()
  }

  const run = async () => {
    setError(null)
    if (!check) {
      onDrafted(draft(rep.id))
      close()
      return
    }
    const current = startEngine(poolSize())
    engine.current = current
    setProgress({ done: 0, total: 0 })
    try {
      const drafted = await draftSound(rep.root, rep.side, lookup, createJudge(current.analyse), {
        onProgress: (done, total) => setProgress({ done, total }),
      })
      setRoot(rep.id, drafted.root)
      onDrafted(drafted.added)
      setResult(drafted)
    } catch (e) {
      if (!aborted(e)) setError(e instanceof Error ? e.message : 'The check failed.')
    } finally {
      current.close()
      setProgress(null)
    }
  }

  return (
    <Modal
      open={open}
      onClose={close}
      title={result ? 'Lines drafted' : 'Draft from popular moves'}
      footer={
        result ? (
          <Button variant="primary" onClick={close}>
            Done
          </Button>
        ) : (
          <>
            <Button variant="ghost" onClick={close}>
              Cancel
            </Button>
            <Button variant="primary" onClick={run} disabled={progress !== null}>
              <Zap size={14} />
              {progress ? 'Checking…' : 'Draft lines'}
            </Button>
          </>
        )
      }
    >
      {result ? (
        <div className="space-y-3 text-sm text-muted-foreground">
          <p>
            Added {result.added} {result.added === 1 ? 'position' : 'positions'}.{' '}
            {result.swaps.length
              ? `Popular replies swapped for sounder ones: ${result.swaps.length}.`
              : result.added
                ? 'Stockfish found no weak replies among the popular moves.'
                : 'Your tree already covers these moves.'}
          </p>
          {result.swaps.length > 0 && (
            <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-lg border border-line">
              {result.swaps.map((swap) => (
                <li key={swap.path.join(' ')} className="px-3 py-2">
                  <p className="font-mono text-[12px] font-medium text-ink">
                    {swap.chosen} <span className="font-normal text-muted-foreground">instead of {swap.popular}</span>
                  </p>
                  <p className="text-[11px]">after {sanPath(rep.root, swap.path).join(' ') || 'the start'}</p>
                </li>
              ))}
            </ul>
          )}
        </div>
      ) : (
        <div className="space-y-3 text-sm text-muted-foreground">
          <p>
            Tempo will extend <span className="font-medium text-ink">{rep.name}</span> along the most common opponent
            moves until each branch covers 85% of games.
          </p>
          <ul className="list-disc space-y-1 pl-4 text-xs">
            <li>Depth limit: 8 plies</li>
            <li>
              Your replies: {check ? 'the most popular move that Stockfish accepts' : 'the most popular move, good or bad'}
            </li>
            <li>Cap: about 600 new positions</li>
          </ul>
          <label className="flex items-start gap-2.5 rounded-lg border border-line bg-panel2/40 px-3 py-2.5">
            <input
              type="checkbox"
              className="mt-0.5 accent-[var(--brand)]"
              checked={check}
              disabled={progress !== null}
              onChange={(e) => setCheck(e.target.checked)}
            />
            <span>
              <span className="block text-xs font-medium text-ink">Check replies with Stockfish</span>
              <span className="block text-[11px] leading-4">
                Runs on this device and can take a minute. Moves already in your tree are kept.
              </span>
            </span>
          </label>
          {progress && (
            <div role="status">
              <Progress value={progress.total ? progress.done / progress.total : 0} />
              <p className="mt-1.5 text-[11px] tabular">
                {progress.total ? `Checked ${progress.done} of ${progress.total} replies so far` : 'Starting Stockfish…'}
              </p>
            </div>
          )}
          {error && (
            <p role="alert" className="flex items-start gap-1.5 text-xs text-danger">
              <AlertTriangle size={13} className="mt-0.5 shrink-0" />
              {error} Nothing was added. You can also draft without the check.
            </p>
          )}
        </div>
      )}
    </Modal>
  )
}
