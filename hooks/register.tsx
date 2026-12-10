import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import type { Spawn } from '../types'
import { brief, denyBudget, denyTrivial, guessTier, isTrivial, readTag, settingsFrom } from './router'

const isOn = atom({ plugin: 'subagent-mode', key: 'isOn' } as const, false)
const spawned = atom({ plugin: 'subagent-mode', key: 'spawned' } as const, [], {
  shape: 'spawned-1',
})
// Agent calls the mod refused as not worth the cost (the work stayed local).
const skipped = atom({ plugin: 'subagent-mode', key: 'skipped' } as const, 0)

// Subagents started for the current user request (reset at each typed prompt).
let thisRequest = 0

type Model = 'sonnet' | 'opus' | 'haiku' | 'fable'
type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'
const MODELS: readonly string[] = ['sonnet', 'opus', 'haiku', 'fable']
const EFFORTS: readonly string[] = ['low', 'medium', 'high', 'xhigh', 'max']

async function setOn($: EngineInterface, value: boolean) {
  await update($, isOn, () => value)
  $.ui.status(value ? 'Subagent mode on' : undefined)
}

export const register: Register = (on, options) => {
  const settings = settingsFrom((options ?? {}) as Record<string, unknown>)

  // A new typed prompt on the main loop starts a new request: a fresh budget.
  on('turn.start', ($, e, next) => {
    if (!e.agentId && e.text !== '') thisRequest = 0
    return next(e)
  })

  on('session.start', async ($, e, next) => {
    await $.command.register({
      name: 'subagent',
      description: 'Subagent mode: /subagent on | off | status',
    })
    return next(e)
  })

  on('command.run', { command: 'subagent' }, async ($, e) => {
    const arg = e.args.trim().toLowerCase()
    if (arg === 'on' || arg === 'off') {
      await setOn($, arg === 'on')
    } else if (arg === '') {
      await setOn($, !(await read($, isOn)))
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
      text: `Subagent mode is ${on_ ? 'ON' : 'OFF'} (${routes}). ${list.length} subagent(s) routed, ${kept} kept local as not worth a subagent this session. Limit per request: ${settings.maxSubagentsPerTurn || 'none'}; trivial guard ${settings.trivialGuard ? 'on' : 'off'}.`,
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

  // While on, every subagent gets the model and effort of its tier.
  on('tool.call', { tool: 'Agent' }, async ($, e, next) => {
    if (!(await read($, isOn)) || e.subagent_type === 'fork' || settings.target === 'portable') {
      return next(e)
    }
    const { tier: tagged, trivial, rest } = readTag(e.description)
    const what = rest || e.description

    // 1. Not worth a subagent: tagged trivial, or plainly tiny work.
    if (settings.trivialGuard && (trivial || (!tagged && isTrivial(e.description, e.prompt)))) {
      await update($, skipped, n => n + 1)
      return { deny: denyTrivial(what) }
    }
    // 2. Over this request's budget.
    if (settings.maxSubagentsPerTurn > 0 && thisRequest >= settings.maxSubagentsPerTurn) {
      await update($, skipped, n => n + 1)
      return { deny: denyBudget(settings.maxSubagentsPerTurn) }
    }
    thisRequest += 1

    if (!tagged && e.model) return next(e) // Claude chose a model on purpose
    const tier = tagged ?? guessTier(`${e.description}\n${e.prompt.slice(0, 600)}`)
    const route = settings.routes[tier]
    const model = MODELS.includes(route.model) ? (route.model as Model) : undefined
    const effort = EFFORTS.includes(route.effort) ? (route.effort as Effort) : undefined

    const spawn: Spawn = {
      tier,
      model: model ?? 'inherit',
      effort: effort ?? 'default',
      description: what,
    }
    await update($, spawned, list => [...list, spawn].slice(-50))

    const { model: _m, effort: _e, ...base } = e
    return next({
      ...base,
      description: rest || e.description,
      ...(model ? { model } : {}),
      ...(effort ? { effort } : {}),
    })
  })

  // The Subagent button, above the prompt.
  on('ui.render', { component: 'AbovePrompt' }, async ($, e, next) => {
    if (e.props.hasSurvey) return next(e)
    const { Box, Button, Text } = $.ui.resolve(e)
    const active = await read($, isOn)
    const list = await read($, spawned)
    const kept = await read($, skipped)
    const counts = { light: 0, standard: 0, heavy: 0 }
    for (const s of list) counts[s.tier] += 1

    return (
      <Box>
        <Button
          key="subagent"
          label={active ? 'Subagent: ON' : 'Subagent'}
          onPress={() => setOn($, !active)}
        />
        <Text dimColor>
          {active
            ? list.length
              ? ` ${list.length} routed: ${counts.light} light, ${counts.standard} standard, ${counts.heavy} heavy${kept ? `, ${kept} kept local` : ''}`
              : settings.target === 'portable'
                ? ' plans become paste-ready prompts for any AI'
                : ' your next plan is split into subagents'
            : ''}
        </Text>
      </Box>
    )
  })
}
