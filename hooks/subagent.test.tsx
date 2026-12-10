import { expect, test } from 'claude-code/testing'

import { brief, guessTier, parsePortable, readTag, settingsFrom } from './router'

test('the router reads tags, guesses tiers and parses settings', async () => {
  expect(readTag('[Light] Find files')).toEqual({ tier: 'light', rest: 'Find files' })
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
