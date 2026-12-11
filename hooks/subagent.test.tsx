import { expect, test } from 'claude-code/testing'

import { brief, guessTier, isTrivial, parsePortable, readTag, settingsFrom } from './router'

test('the router reads tags, guesses tiers and parses settings', async () => {
  expect(readTag('[Light] Find files')).toEqual({ tier: 'light', trivial: false, rest: 'Find files' })
  expect(readTag('Find files').tier).toBe(null)
  expect(guessTier('Refactor the auth layer')).toBe('heavy')
  expect(guessTier('Search for config loaders')).toBe('light')
  expect(guessTier('Add a button to the form')).toBe('standard')
  expect(parsePortable('light=gpt-mini; heavy=o-big').light).toBe('gpt-mini')
  const s = settingsFrom({ heavyModel: 'fable', maxReportWords: 120 })
  expect(s.routes.heavy.model).toBe('fable')
  expect(s.routes.light.model).toBe('haiku')
  expect(brief(s)).toContain('at most 120 words')
  expect(brief({ ...s, target: 'portable' })).toContain('Do NOT spawn')
})

async function start($: any, on: any) {
  on('command.register', () => ({ value: { command: 'subagent' } }))
  on('session.start', (_: unknown, e: { cwd: string }) => ({ cwd: e.cwd }))
  await $.session.start({ cwd: '/', surface: 'desktop', isInteractive: true })
}

test('off: Agent calls pass through untouched', async ($, on) => {
  const seen: any[] = []
  on('tool.call', (_, e) => {
    seen.push(e)
    return { result: {} }
  })
  await start($, on)
  await $.tool.call({ tool: 'Agent', description: '[heavy] Design it', prompt: 'x' })
  expect(seen[0].model).toBeUndefined()
  expect(seen[0].description).toBe('[heavy] Design it')
})

test('on: a tagged Agent call gets the tier model and effort', async ($, on) => {
  const seen: any[] = []
  on('tool.call', (_, e) => {
    seen.push(e)
    return { result: {} }
  })
  on('command.run', () => ({ text: '' }))
  await start($, on)
  await $.command.run({ command: 'subagent', args: 'on' } as any)
  await $.tool.call({ tool: 'Agent', description: '[light] Find loaders', prompt: 'x', model: 'opus' })
  await $.tool.call({ tool: 'Agent', description: 'Debug the race condition', prompt: 'x' })
  expect(seen[0].model).toBe('haiku')
  expect(seen[0].effort).toBe('low')
  expect(seen[0].description).toBe('Find loaders')
  expect(seen[1].model).toBe('opus')
  expect(seen[1].effort).toBe('high')
})

test('on: the system prompt gets the brief; off: it does not', async ($, on) => {
  on('prompt.compose', () => ({ sections: [{ id: 'intro', text: 'hi', scope: 'shared' as const }] }))
  on('command.run', () => ({ text: '' }))
  await start($, on)
  const input = {
    model: 'claude-opus-5-5',
    promptModel: 'claude-opus-5-5',
    surfaces: ['desktop' as const],
    tools: ['Agent'],
    outputStyle: null,
    traits: [],
  }
  const before = await $.prompt.compose(input)
  expect(before.sections.map(s => s.id)).toEqual(['intro'])
  await $.command.run({ command: 'subagent', args: 'on' } as any)
  const after = await $.prompt.compose(input)
  expect(after.sections.map(s => s.id)).toEqual(['intro', 'subagent-mode:brief'])
})

test('the button turns the mode on', async ($, on) => {
  await start($, on)
  const ui = await $.ui.mount({
    plugin: 'subagent-mode',
    surface: 'desktop',
    component: 'AbovePrompt',
    props: { hasSurvey: false } as any,
  })
  expect((await ui.find({ type: 'Button' }))?.props.label).toBe('Subagent')
  await ui.press({ key: 'subagent' })
  expect((await ui.find({ type: 'Button' }))?.props.label).toBe('Subagent: ON')
  await ui.unmount()
})

test('the cost classifier: trivial work is spotted, wide or heavy work is not', async () => {
  expect(readTag('[trivial] Fix typo')).toEqual({ tier: null, trivial: true, rest: 'Fix typo' })
  expect(readTag('[none] x').trivial).toBe(true)
  expect(isTrivial('Fix a typo in README', 'Fix the typo "teh" in README.md line 4')).toBe(true)
  expect(isTrivial('Rename a variable', 'Rename foo to bar in utils.ts')).toBe(true)
  expect(isTrivial('Fix typos', 'Fix every typo across the whole codebase')).toBe(false)
  expect(isTrivial('Fix a typo', 'Fix a typo, then debug the login race')).toBe(false)
  expect(isTrivial('Add a button', 'Add a save button to the form')).toBe(false)
  expect(isTrivial('Fix a typo', 'x'.repeat(500) + ' typo')).toBe(false)
  const s = settingsFrom({})
  expect(s.maxSubagentsPerTurn).toBe(4)
  expect(s.trivialGuard).toBe(true)
  expect(settingsFrom({ trivialGuard: 'off', maxSubagentsPerTurn: 0 })).toMatchObject({ trivialGuard: false, maxSubagentsPerTurn: 0 })
  expect(brief(s)).toContain('NO subagent')
  expect(brief(s)).toContain('at most 4 subagents per request')
})

test('on: trivial Agent calls are refused, real ones run', async ($, on) => {
  const seen: any[] = []
  on('tool.call', (_, e) => {
    seen.push(e)
    return { result: {} }
  })
  on('command.run', () => ({ text: '' }))
  await start($, on)
  await $.command.run({ command: 'subagent', args: 'on' } as any)
  const a = await $.tool.call({ tool: 'Agent', description: '[trivial] Fix typo', prompt: 'x' })
  const b = await $.tool.call({ tool: 'Agent', description: 'Fix a typo', prompt: 'Fix the typo in README.md' })
  const c = await $.tool.call({ tool: 'Agent', description: '[light] Search every config file', prompt: 'x' })
  expect(a.deny).toContain('Do it yourself')
  expect(b.deny).toContain('Do it yourself')
  expect(c.deny).toBeUndefined()
  expect(seen.length).toBe(1)
  expect(seen[0].model).toBe('haiku')
})

test('on: the per-request limit refuses extra subagents', async ($, on) => {
  const seen: any[] = []
  on('tool.call', (_, e) => {
    seen.push(e)
    return { result: {} }
  })
  on('command.run', () => ({ text: '' }))
  await start($, on)
  await $.command.run({ command: 'subagent', args: 'on' } as any)
  const results = []
  for (let i = 0; i < 5; i++) {
    results.push(await $.tool.call({ tool: 'Agent', description: `[standard] Build part ${i}`, prompt: 'x' }))
  }
  expect(seen.length).toBe(4)
  expect(results[4]?.deny).toContain('limit')
})

test('each request reports what it did: done directly, or which subagents ran', async ($, on) => {
  const texts: string[] = []
  on('tool.call', () => ({ result: {} }))
  on('turn.start', (_: unknown, e: any) => e)
  on('turn.complete', () => ({ text: '' }) as any)
  on('command.run', () => ({ text: '' }))
  await start($, on)
  await $.command.run({ command: 'subagent', args: 'on' } as any)
  const status = async () => {
    const r: any = await $.command.run({ command: 'subagent', args: 'status' } as any)
    texts.push(r.text)
    return r.text as string
  }
  const done = { answer: '', durationMs: 1, isAborted: false, reason: 'answer' } as const

  // A trivial request: Claude never calls Agent.
  await $.turn.start({ text: 'fix the typo', turnId: 't1' })
  await $.turn.complete({ ...done, turnId: 't1' } as any)
  expect(await status()).toContain('done directly, no subagent')

  // A real request: one light subagent, one refused.
  await $.turn.start({ text: 'search all configs', turnId: 't2' })
  await $.tool.call({ tool: 'Agent', description: '[light] Search every config', prompt: 'x' })
  await $.tool.call({ tool: 'Agent', description: '[trivial] Fix typo', prompt: 'x' })
  await $.turn.complete({ ...done, turnId: 't2' } as any)
  const t = await status()
  expect(t).toContain('1 subagent(s): light→haiku')
  expect(t).toContain('1 refused as not worth it')
  expect(t).toContain('v0.3.0')
})

test('tier guessing matches whole words only', async () => {
  expect(guessTier('Update the designated config')).toBe('standard')
  expect(guessTier('Ready the release notes')).toBe('standard')
  expect(guessTier('Read the README and summarise it')).toBe('light')
  expect(guessTier('Design the cache layer')).toBe('heavy')
  expect(guessTier('Review the PR')).toBe('heavy')
})

test('on: web-fetch and other special agents are never refused or rerouted', async ($, on) => {
  const seen: any[] = []
  on('tool.call', (_, e) => {
    seen.push(e)
    return { result: {} }
  })
  on('command.run', () => ({ text: '' }))
  await start($, on)
  await $.command.run({ command: 'subagent', args: 'on' } as any)
  const r = await $.tool.call({ tool: 'Agent', subagent_type: 'web-fetch', description: 'Read the page', prompt: 'What does the file say? https://example.com' } as any)
  expect(r.deny).toBeUndefined()
  expect(seen.length).toBe(1)
  expect(seen[0].model).toBeUndefined()
})

test('on: a model Claude chose itself is kept and counted', async ($, on) => {
  on('tool.call', () => ({ result: {} }))
  on('command.run', () => ({ text: '' }))
  await start($, on)
  await $.command.run({ command: 'subagent', args: 'on' } as any)
  await $.tool.call({ tool: 'Agent', description: 'Implement the parser', prompt: 'x', model: 'opus' } as any)
  const r: any = await $.command.run({ command: 'subagent', args: 'status' } as any)
  expect(r.text).toContain('1 subagent(s) routed')
  expect(r.text).toContain('standard→opus')
})

test('startOn: a new session starts with the mode on', { options: { startOn: 'on' } }, async ($, on) => {
  const seen: any[] = []
  on('tool.call', (_, e) => {
    seen.push(e)
    return { result: {} }
  })
  await start($, on)
  await $.tool.call({ tool: 'Agent', description: '[light] Find loaders', prompt: 'x' })
  expect(seen[0].model).toBe('haiku')
})

test('an unknown /subagent option is explained, not toggled', async ($, on) => {
  on('command.run', () => ({ text: '' }))
  await start($, on)
  const r: any = await $.command.run({ command: 'subagent', args: 'onn' } as any)
  expect(r.text).toContain('Unknown option')
  const s: any = await $.command.run({ command: 'subagent', args: 'status' } as any)
  expect(s.text).toContain('is OFF')
})
