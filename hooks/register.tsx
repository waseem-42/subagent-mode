import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Spawn, Tier } from '../types'
import { brief, denyBudget, denyTrivial, guessTier, isPassThrough, isTrivial, readTag, settingsFrom } from './router'

const isOn = atom({ plugin: 'subagent-mode', key: 'isOn' } as const, false)
// Set once per session, at its first start: the `startOn` setting applies then
// and never again, so a reload keeps whatever the person last chose.
const isStarted = atom({ plugin: 'subagent-mode', key: 'isStarted' } as const, false)
const spawned = atom({ plugin: 'subagent-mode', key: 'spawned' } as const, [], {
  shape: 'spawned-1',
})
// Agent calls the mod refused as not worth the cost (the work stayed local).
const skipped = atom({ plugin: 'subagent-mode', key: 'skipped' } as const, 0)

// What happened on the last request, shown on the band and the status line.
const last = atom({ plugin: 'subagent-mode', key: 'last' } as const, '')

// Subagents started / refused for the current user request (reset at each typed prompt).
let thisRequest = 0
let refusedThisRequest = 0
let usedThisRequest: string[] = []

const VERSION = '0.3.0'

type Model = 'sonnet' | 'opus' | 'haiku' | 'fable'
type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
const MODELS: readonly string[] = ['sonnet', 'opus', 'haiku', 'fable']
const EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max']

async function setOn($: EngineInterface, value: boolean) {
  await update($, isOn, () => value)
  $.ui.status(value ? 'Subagent mode on: waiting for your next request' : undefined)
}

/** Records what the current request did and shows it. */
async function report($: EngineInterface, text: string) {
  await update($, last, () => text)
  if (await read($, isOn)) $.ui.status(`Subagent mode on · ${text}`)
}

function summary(): string {
  const used = usedThisRequest.length
    ? `${usedThisRequest.length} subagent(s): ${usedThisRequest.join(', ')}`
    : ''
  const refused = refusedThisRequest ? `${refusedThisRequest} refused as not worth it` : ''
  return `last request: ${[used, refused].filter(Boolean).join('; ')}`
}

async function record($: EngineInterface, spawn: Spawn) {
  await update($, spawned, list => [...list, spawn].slice(-50))
  usedThisRequest.push(`${spawn.tier}→${spawn.model}`)
  await report($, summary())
}

export const register: Register = (on, options) => {
  const settings = settingsFrom((options ?? {}) as Record<string, unknown>)

  // A new typed prompt on the main loop starts a new request: a fresh budget.
  on('turn.start', ($, e, next) => {
    if (!e.agentId && e.text !== '') {
      thisRequest = 0
      refusedThisRequest = 0
      usedThisRequest = []
    }
    return next(e)
  })

  // When a request ends on the main loop with no subagent, say so: done directly.
  on('turn.complete', async ($, e, next) => {
    const result = await next(e)
    if (!e.agentId && (await read($, isOn)) && thisRequest === 0 && refusedThisRequest === 0) {
      await report($, 'last request: done directly, no subagent (saved)')
    }
    return result
  })

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'subagent',
      description: 'Subagent mode: /subagent on | off | status',
    })
    if (!(await read($, isStarted))) {
      await update($, isStarted, () => true)
      if (settings.startOn) await update($, isOn, () => true)
    }
    if (await read($, isOn)) $.ui.status('Subagent mode on: waiting for your next request')
    return next(e)
  })

  on('command.run', { command: 'subagent' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'on' || arg === 'off') {
      await setOn($, arg === 'on')
    } else if (arg === '') {
      await setOn($, !(await read($, isOn)))
    } else if (arg !== 'status') {
      return { text: `Unknown option "${arg}". Use /subagent on, /subagent off or /subagent status.` }
    }
    const on_ = await read($, isOn)
    const list = await read($, spawned)
    const kept = await read($, skipped)
    const r = settings.routes
    const routes =
      settings.target === 'portable'
        ? `portable plan: light=${settings.portable.light}, standard=${settings.portable.standard}, heavy=${settings.portable.heavy}`
        : `light=${r.light.model}/${r.light.effort}, standard=${r.standard.model}/${r.standard.effort}, heavy=${r.heavy.model}/${r.heavy.effort}`
    return {
      text: `Subagent mode v${VERSION} is ${on_ ? 'ON' : 'OFF'} (${routes}). ${(await read($, last)) || 'No request handled yet.'} ${list.length} subagent(s) routed, ${kept} kept local as not worth a subagent this session. Limit per request: ${settings.maxSubagentsPerTurn || 'none'}; trivial guard ${settings.trivialGuard ? 'on' : 'off'}.`,
    }
  })

  // While on, tell the model how to split the work (only then: no cost when off).
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    if (!(await read($, isOn))) return composed
    return {
      sections: [
        ...composed.sections,
        { id: 'subagent-mode:brief', text: brief(settings), scope: 'session' as const },
      ],
    }
  })

  // While on, every subagent gets the model and effort of its tier. If the
  // routing itself fails, the call goes through unchanged: the mod never
  // blocks work by accident.
  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    const decide = async (): Promise<{ deny: string } | { input: typeof e }> => {
      // Forks and special agent types (web-fetch, …) are never refused or rerouted.
      if (!(await read($, isOn)) || isPassThrough(e.subagent_type) || settings.target === 'portable') {
        return { input: e }
      }
      const { tier: tagged, trivial, rest } = readTag(e.description)
      const what = rest || e.description

      // 1. Not worth a subagent: tagged trivial, or plainly tiny work.
      if (settings.trivialGuard && (trivial || (!tagged && isTrivial(e.description, e.prompt)))) {
        await update($, skipped, n => n + 1)
        refusedThisRequest += 1
        await report($, summary())
        return { deny: denyTrivial(what) }
      }
      // 2. Over this request's budget.
      if (settings.maxSubagentsPerTurn > 0 && thisRequest >= settings.maxSubagentsPerTurn) {
        await update($, skipped, n => n + 1)
        refusedThisRequest += 1
        await report($, summary())
        return { deny: denyBudget(settings.maxSubagentsPerTurn) }
      }
      thisRequest += 1

      const guessed: Tier = tagged ?? guessTier(`${e.description}\n${e.prompt.slice(0, 600)}`)

      if (!tagged && e.model) {
        // Claude chose a model on purpose: keep it, but count it.
        await record($, { tier: guessed, model: e.model, effort: e.effort ?? 'default', description: what })
        return { input: e }
      }
      const route = settings.routes[guessed]
      const model = MODELS.includes(route.model) ? (route.model as Model) : undefined
      const effort = EFFORTS.includes(route.effort) ? (route.effort as Effort) : undefined

      await record($, {
        tier: guessed,
        model: model ?? 'inherit',
        effort: effort ?? 'default',
        description: what,
      })

      const { model: _m, effort: _e, ...base } = e
      return {
        input: {
          ...base,
          description: what,
          ...(model ? { model } : {}),
          ...(effort ? { effort } : {}),
        },
      }
    }

    let decision: { deny: string } | { input: typeof e }
    try {
      decision = await decide()
    } catch {
      return next(e)
    }
    return 'deny' in decision ? decision : next(decision.input)
  })

  // The Subagent button, above the prompt.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    const active = await read($, isOn)
    const list = await read($, spawned)
    const kept = await read($, skipped)
    const lastText = await read($, last)
    const counts = { light: 0, standard: 0, heavy: 0 }
    for (const s of list) counts[s.tier] += 1

    let hint = ''
    if (active && settings.target === 'portable') hint = ' plans become paste-ready prompts for any AI'
    else if (active && (lastText || list.length || kept))
      hint = ` ${lastText ? `${lastText.replace(/^last request: /, 'last: ')} · ` : ''}session: ${list.length} routed (${counts.light}L/${counts.standard}S/${counts.heavy}H), ${kept} kept local`
    else if (active) hint = ' trivial work stays local; bigger work goes to cheaper subagents'

    return (
      <Box>
        <Button
          key="subagent"
          label={active ? 'Subagent: ON' : 'Subagent'}
          onPress={() => setOn($, !active)}
        />
        <Text dimColor>{hint}</Text>
      </Box>
    )
  })
}
