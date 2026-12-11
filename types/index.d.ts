export type Tier = 'light' | 'standard' | 'heavy'

/** One subagent the mod routed this session. */
export type Spawn = { tier: Tier; model: string; effort: string; description: string }

declare module 'claude-code' {
  interface PluginState {
    'subagent-mode': { isOn: boolean; isStarted: boolean; spawned: Shaped<Spawn[]>; skipped: number; last: string }
  }
}
