// The Subagent mod's routing logic, kept free of `$` so tests can call it.
import type { Tier } from '../types'

export type Route = { model: string; effort: string }
export type Routes = Record<Tier, Route>
export type Settings = {
  target: 'claude-code' | 'portable'
  routes: Routes
  portable: Record<Tier, string>
  maxReportWords: number
  /** Most subagents one user request may start; extra calls are refused. 0 = no limit. */
  maxSubagentsPerTurn: number
  /** Refuse Agent calls for work that is plainly trivial (do it directly instead). */
  trivialGuard: boolean
  /** Whether a new session starts with Subagent mode on. */
  startOn: boolean
}

export const TIERS: readonly Tier[] = ['light', 'standard', 'heavy']

// ---------------------------------------------------------------------------
// Task classes: the cost decision. Edit this table to change the policy; the
// brief Claude reads is built from it.
// ---------------------------------------------------------------------------

export type TaskClass = 'trivial' | 'simple' | 'multi'

export const CLASSES: Record<TaskClass, { when: string; action: string }> = {
  trivial: {
    when: 'you can finish it in about 3 tool calls or fewer: answering from what you already know, one or two small edits, reading one or two files you can name',
    action: 'NO subagent. Do it yourself, directly. A subagent would start from an empty context and re-read everything, which costs more than the work itself.',
  },
  simple: {
    when: 'one self-contained job whose cost is mostly reading: a wide search, many files to scan, a long log or document to summarise, a mechanical edit across many files',
    action: 'ONE [light] subagent. The cheap model reads the bulk; you read only its short report.',
  },
  multi: {
    when: 'two or more independent, substantial parts that do not need each other\'s results (or only a few facts from one another)',
    action: 'SEVERAL subagents, one per part, each with its own tier; independent ones in parallel. Never more parts than there are genuinely separate pieces of work.',
  },
}

const TAG = /^\s*\[(light|standard|heavy|trivial|none)\]\s*/i

/**
 * Reads a leading tag off a description. `[light]`/`[standard]`/`[heavy]` set a
 * tier; `[trivial]`/`[none]` mean the work was classed as trivial (`trivial: true`).
 */
export function readTag(text: string): { tier: Tier | null; trivial: boolean; rest: string } {
  const m = TAG.exec(text)
  if (!m) return { tier: null, trivial: false, rest: text }
  const tag = (m[1] ?? '').toLowerCase()
  const rest = text.slice(m[0].length)
  if (tag === 'trivial' || tag === 'none') return { tier: null, trivial: true, rest }
  return { tier: tag as Tier, trivial: false, rest }
}

// Whole words only (with their usual endings), so "designated" is not
// "design" and "README" or "ready" is not "read".
const HEAVY =
  /\b(architect\w*|design|designs|designing|refactor\w*|debug\w*|root[- ]cause|security|vulnerab\w*|migrat\w*|concurren\w*|race conditions?|algorithms?|optimi[sz]\w*|review|reviews|reviewing|audit|audits|auditing|investigat\w*)\b/i
const LIGHT =
  /\b(find|finding|search\w*|list|lists|listing|grep|locate|look ?up|read|reading|summari[sz]\w*|rename\w*|format|formatting|typos?|count|counting|collect\w*|fetch\w*|check whether|explor\w*)\b/i

/**
 * Agent types the mod never touches: their own definitions set what they need,
 * and some stand in for a tool the session lacks (web-fetch reads pages when
 * there is no WebFetch tool), so refusing them would leave the work undoable.
 */
export const PASS_THROUGH: readonly string[] = ['fork', 'web-fetch', 'claude-code-guide', 'statusline-setup']

export const isPassThrough = (type: string | undefined) => !!type && PASS_THROUGH.includes(type)

/** A fallback when Claude spawned a subagent without a tier tag. */
export function guessTier(text: string): Tier {
  if (HEAVY.test(text)) return 'heavy'
  if (LIGHT.test(text)) return 'light'
  return 'standard'
}

// Wording that marks a one-shot, tiny job, and wording that says the job is wide.
const TINY =
  /\b(fix (a|the|one) typo|typo|rename (a|the|one)\b|one[- ]line|single[- ]line|change (the|a|one) (text|label|colou?r|string|value|name)|bump (the )?version|add (a|one) (comment|import|log line)|quick look|read (the|one|a) file|what (does|is) )/i
const WIDE =
  /\b(all|every|each|across|whole|entire|codebase|repo(sitory)?|project[- ]wide|many|several|multiple|\d{2,} files)\b/i

/** Prompts at or under this length, with tiny wording, count as trivial work. */
export const TRIVIAL_PROMPT_CHARS = 400

/**
 * Whether an untagged Agent call is plainly trivial: tiny wording, a short
 * prompt, nothing heavy or wide in it. Kept conservative on purpose: when in
 * doubt it says no, and the subagent runs.
 */
export function isTrivial(description: string, prompt: string): boolean {
  const text = `${description}\n${prompt}`
  if (prompt.length > TRIVIAL_PROMPT_CHARS) return false
  if (HEAVY.test(text) || WIDE.test(text)) return false
  return TINY.test(text)
}

export const denyTrivial = (what: string) =>
  `Subagent mode: "${what}" is trivial work, and a subagent would cost more than it saves (it starts from an empty context). Do it yourself directly, without a subagent.`

export const denyBudget = (max: number) =>
  `Subagent mode: this request already used its ${max} subagents (the user's limit). Do the remaining work yourself, or fold it into fewer, larger tasks.`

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
  const max = o.maxSubagentsPerTurn === undefined ? 4 : Number(o.maxSubagentsPerTurn)
  return {
    target: o.target === 'portable' ? 'portable' : 'claude-code',
    routes: {
      light: { model: str(o.lightModel, 'haiku'), effort: str(o.lightEffort, 'low') },
      standard: { model: str(o.standardModel, 'sonnet'), effort: str(o.standardEffort, 'medium') },
      heavy: { model: str(o.heavyModel, 'opus'), effort: str(o.heavyEffort, 'high') },
    },
    portable: parsePortable(str(o.portableModels, '')),
    maxReportWords: Number.isFinite(words) && words >= 30 ? Math.round(words) : 200,
    maxSubagentsPerTurn: Number.isFinite(max) && max >= 0 ? Math.round(max) : 4,
    trivialGuard: !(o.trivialGuard === false || o.trivialGuard === 'off'),
    startOn: o.startOn === true || o.startOn === 'on',
  }
}

const label = (r: Route) =>
  `${r.model === 'inherit' ? 'same model as you' : r.model}, effort ${r.effort === 'default' ? 'default' : r.effort}`

const KINDS: Record<Tier, string> = {
  light: 'lookups, searches, reading and summarising, listing, mechanical edits, formatting',
  standard: 'ordinary implementation, writing tests, bug fixes in code that is already understood',
  heavy: 'architecture and design, hard debugging, security, tricky algorithms, reviewing other work',
}

/** The "classify first" part of the brief, built from CLASSES. */
function classifySection(s: Settings): string[] {
  const limit = s.maxSubagentsPerTurn > 0 ? ` Use at most ${s.maxSubagentsPerTurn} subagents per request.` : ''
  return [
    'Cost comes first. Before acting on any request, class it (silently; do not print the class for trivial work):',
    ...(Object.keys(CLASSES) as TaskClass[]).map(c => `- ${c}: when ${CLASSES[c].when}. -> ${CLASSES[c].action}`),
    `A request can mix classes: do its trivial bits yourself and delegate only the parts that pass the test above.${limit}`,
    'Skip work that buys nothing: no subagent to re-check what you already know, to review a trivial change, or to re-read files a report already summed up. Do not re-read a file a subagent changed unless its report flags a problem.',
    '',
  ]
}

/** The system-prompt section the mod adds while Subagent mode is on. */
export function brief(s: Settings): string {
  const common = [
    '# Subagent mode (on)',
    'The user turned on Subagent mode to save money: delegate to cheaper subagents only where that costs less than doing the work yourself, each with the model and effort of its tier below. If you are yourself a subagent, ignore this section and just do your task.',
    '',
    ...classifySection(s),
    'For simple and multi work:',
    '1. Split it into self-contained tasks, as the class says. Keep any tiny step for yourself.',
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
      '3. Do NOT spawn subagents. Write a "Subagent plan" the user will paste into other AIs: first a short table (task, tier, model, depends on), then one fenced ```json block: {"tasks":[{"id","title","tier","model","effort","dependsOn":[],"prompt"}]} where effort is low, medium or high. Trivial work gets no task: do it yourself.',
      `4. Every "prompt" must stand alone (the other AI sees nothing else). ${share[0]}`,
      `5. ${share[1]}`,
    ].join('\n')
  }

  return [
    ...common,
    ...TIERS.map(t => `   - ${t}: ${KINDS[t]} -> ${label(s.routes[t])}`),
    '3. For multi work, show the split first as a short table (task, tier, model/effort); for one simple task, one line is enough. Then spawn each task with the Agent tool. Start its description with the tier tag, e.g. "[light] Find the config loaders". The Subagent mod sets model and effort from the tag, so leave those fields out. The mod refuses Agent calls for plainly trivial work and calls over the per-request limit: when refused, do that work yourself.',
    `4. ${share[0]}`,
    `5. ${share[1]}`,
    '6. Run independent tasks in parallel (several Agent calls in one message) and dependent ones in order, passing on only the facts the next one needs.',
    '7. When all are back, check the results, then tell the user briefly: each task, its tier and model, and the outcome.',
  ].join('\n')
}
