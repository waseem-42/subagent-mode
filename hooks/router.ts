// The Subagent mod's routing logic, kept free of `$` so tests can call it.
import type { Tier } from '../types'

export type Route = { model: string; effort: string }
export type Routes = Record<Tier, Route>
export type Settings = {
  target: 'claude-code' | 'portable'
  routes: Routes
  portable: Record<Tier, string>
  maxReportWords: number
}

export const TIERS: readonly Tier[] = ['light', 'standard', 'heavy']

const TAG = /^\s*\[(light|standard|heavy)\]\s*/i

/** Reads a leading `[light]` / `[standard]` / `[heavy]` tag off a description. */
export function readTag(text: string): { tier: Tier | null; rest: string } {
  const m = TAG.exec(text)
  if (!m) return { tier: null, rest: text }
  return { tier: (m[1] ?? '').toLowerCase() as Tier, rest: text.slice(m[0].length) }
}

const HEAVY =
  /\b(architect|design|refactor|debug|root[- ]cause|security|vulnerab|migrat|concurren|race condition|algorithm|optimi[sz]|review|audit|investigat)/i
const LIGHT =
  /\b(find|search|list|grep|locate|look up|lookup|read|summari[sz]|rename|format|typo|count|collect|fetch|check whether|explore)/i

/** A fallback when Claude spawned a subagent without a tier tag. */
export function guessTier(text: string): Tier {
  if (HEAVY.test(text)) return 'heavy'
  if (LIGHT.test(text)) return 'light'
  return 'standard'
}

const str = (v: unknown, d: string) => (typeof v === 'string' && v.trim() ? v.trim() : d)

/** Parses `light=a; standard=b; heavy=c` (also commas or new lines). */
export function parsePortable(text: string): Record<Tier, string> {
  const out: Record<Tier, string> = { light: 'a fast, cheap model', standard: 'a balanced model', heavy: 'your strongest model' }
  for (const part of text.split(/[;,\n]/)) {
    const [k, ...v] = part.split('=')
    const key = (k ?? '').trim().toLowerCase() as Tier
    if (TIERS.includes(key) && v.join('=').trim()) out[key] = v.join('=').trim()
  }
  return out
}

export function settingsFrom(o: Record<string, unknown>): Settings {
  const words = Number(o.maxReportWords)
  return {
    target: o.target === 'portable' ? 'portable' : 'claude-code',
    routes: {
      light: { model: str(o.lightModel, 'haiku'), effort: str(o.lightEffort, 'low') },
      standard: { model: str(o.standardModel, 'sonnet'), effort: str(o.standardEffort, 'medium') },
      heavy: { model: str(o.heavyModel, 'opus'), effort: str(o.heavyEffort, 'high') },
    },
    portable: parsePortable(str(o.portableModels, '')),
    maxReportWords: Number.isFinite(words) && words >= 30 ? Math.round(words) : 200,
  }
}

const label = (r: Route) =>
  `${r.model === 'inherit' ? 'same model as you' : r.model}, effort ${r.effort === 'default' ? 'default' : r.effort}`

const KINDS: Record<Tier, string> = {
  light: 'lookups, searches, reading and summarising, listing, mechanical edits, formatting',
  standard: 'ordinary implementation, writing tests, bug fixes in code that is already understood',
  heavy: 'architecture and design, hard debugging, security, tricky algorithms, reviewing other work',
}

/** The system-prompt section the mod adds while Subagent mode is on. */
export function brief(s: Settings): string {
  const common = [
    '# Subagent mode (on)',
    'The user turned on Subagent mode: they explicitly ask that their plans and multi-step tasks be split into subagents, each with the model and effort level of its tier below. If you are yourself a subagent, ignore this section and just do your task.',
    '',
    'When the user gives a plan or a multi-step task:',
    '1. Split it into independent, self-contained tasks (usually 2-6). Keep tiny steps (one edit, one quick look) for yourself: each subagent starts a fresh context, which costs tokens.',
    '2. Give every task a tier:',
  ]
  const share = [
    `Give each one only the context it needs: the goal, exact file paths (with line ranges when known), constraints, and what "done" looks like. No conversation history, no unrelated files, nothing it can find itself in one search.`,
    `Ask each for a report of at most ${s.maxReportWords} words: what it did, files changed, open problems. No file dumps.`,
  ]

  if (s.target === 'portable') {
    return [
      ...common,
      ...TIERS.map(t => `   - ${t}: ${KINDS[t]} -> model "${s.portable[t]}"`),
      '3. Do NOT spawn subagents. Write a "Subagent plan" the user will paste into other AIs: first a short table (task, tier, model, depends on), then one fenced ```json block: {"tasks":[{"id","title","tier","model","effort","dependsOn":[],"prompt"}]} where effort is low, medium or high.',
      `4. Every "prompt" must stand alone (the other AI sees nothing else). ${share[0]}`,
      `5. ${share[1]}`,
    ].join('\n')
  }

  return [
    ...common,
    ...TIERS.map(t => `   - ${t}: ${KINDS[t]} -> ${label(s.routes[t])}`),
    '3. Show the split first as a short table (task, tier, model/effort), then spawn each task with the Agent tool. Start its description with the tier tag, e.g. "[light] Find the config loaders". The Subagent mod sets model and effort from the tag, so leave those fields out.',
    `4. ${share[0]}`,
    `5. ${share[1]}`,
    '6. Run independent tasks in parallel (several Agent calls in one message) and dependent ones in order, passing on only the facts the next one needs.',
    '7. When all are back, check the results, then tell the user briefly: each task, its tier and model, and the outcome.',
  ].join('\n')
}
