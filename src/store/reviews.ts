import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import { aborted, poolSize, startEngine, type Engine } from '../lib/engine'
import { explain, type Phase, type ThemeKey } from '../lib/explain'
import type { PlayedGame } from '../lib/games'
import { replayGame, reviewGame, type Moment, type Review } from '../lib/review'

/** The wording is worked out again when shown; only what the lists need is stored. */
export type SavedMoment = Moment & { key: ThemeKey; phase: Phase }
export type SavedReview = Omit<Review, 'moments'> & { moments: SavedMoment[] }

type ReviewsStore = {
  reviews: Record<string, SavedReview>
  save: (id: string, review: SavedReview) => void
  /** Drops reviews of games that are no longer downloaded. */
  keepOnly: (ids: string[]) => void
}

export const useReviews = create<ReviewsStore>()(
  persist(
    (set) => ({
      reviews: {},
      save: (id, review) => set((s) => ({ reviews: { ...s.reviews, [id]: review } })),
      keepOnly: (ids) =>
        set((s) => {
          const keep = new Set(ids)
          return { reviews: Object.fromEntries(Object.entries(s.reviews).filter(([id]) => keep.has(id))) }
        }),
    }),
    { name: 'tempo-reviews', version: 1 },
  ),
)

type RunStore = {
  /** `part` is how much of the current game is done, from 0 to 1. */
  progress: { done: number; total: number; part: number } | null
  error: string | null
  start: (games: PlayedGame[]) => Promise<void>
  stop: () => void
}

let engine: Engine | null = null

/** Lives outside the page, so a review goes on while you use the rest of Tempo. */
export const useReviewRun = create<RunStore>()((set, get) => ({
  progress: null,
  error: null,
  start: async (games) => {
    if (get().progress || !games.length) return
    const current = startEngine(poolSize())
    engine = current
    set({ error: null, progress: { done: 0, total: games.length, part: 0 } })
    try {
      for (const [done, game] of games.entries()) {
        const review = await reviewGame(game, current.analyse, (n, total) =>
          set({ progress: { done, total: games.length, part: n / total } }),
        )
        const { plies } = replayGame(game.sans)
        useReviews.getState().save(game.id, {
          ...review,
          moments: review.moments.map((m) => {
            const { key, phase } = explain(m, plies)
            return { ...m, key, phase }
          }),
        })
      }
    } catch (e) {
      if (!aborted(e)) set({ error: e instanceof Error ? e.message : 'The review failed.' })
    } finally {
      current.close()
      set({ progress: null })
    }
  },
  stop: () => engine?.close(),
}))
