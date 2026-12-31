import { create } from 'zustand'
import { persist } from 'zustand/middleware'
import type { PlayedGame, Site } from '../lib/games'
import { useReviews } from './reviews'

export type Account = { username: string; updatedAt: number }

type GamesStore = {
  accounts: Partial<Record<Site, Account>>
  games: PlayedGame[]
  saveGames: (site: Site, username: string, games: PlayedGame[]) => void
  removeAccount: (site: Site) => void
}

/**
 * Kept apart from the study data, and out of backups, because games can be
 * downloaded again at any time.
 */
export const useGames = create<GamesStore>()(
  persist(
    (set) => ({
      accounts: {},
      games: [],
      saveGames: (site, username, games) =>
        set((s) => ({
          accounts: { ...s.accounts, [site]: { username, updatedAt: Date.now() } },
          games: [...s.games.filter((g) => g.site !== site), ...games],
        })),
      removeAccount: (site) =>
        set((s) => {
          const accounts = { ...s.accounts }
          delete accounts[site]
          return { accounts, games: s.games.filter((g) => g.site !== site) }
        }),
    }),
    { name: 'tempo-games', version: 1 },
  ),
)

useGames.subscribe((s, before) => {
  if (s.games !== before.games) useReviews.getState().keepOnly(s.games.map((g) => g.id))
})
