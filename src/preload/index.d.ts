import type { LunaApi } from '../shared/types'

declare global {
  interface Window {
    luna: LunaApi
  }
}
