# Subagent mode

A Claude Code mod that adds a **Subagent** button above the prompt. Turn it on, give Claude a plan, and Claude splits
the plan into subagents. Each subagent gets the model and effort level its task needs: cheap and fast for simple work,
strong and careful for hard work. Each one also gets only the context it needs.

## Install

At the prompt of a Claude Code terminal session:

```
/plugin install subagent-mode --marketplace waseem-42/subagent-mode
```

Or from a shell:

```
claude plugin install subagent-mode --marketplace waseem-42/subagent-mode
```

Answer `y` to add the marketplace, then press Enter for the user scope. The mod is active at once.

In the Claude desktop app (where `/plugin` does not run): click **+** next to the prompt box, then **Plugins**,
**Add marketplace** with `waseem-42/subagent-mode`, then **Add plugin**.

For development: `claude --plugin-dir <this folder>`, `claude plugin validate <this folder>`, `claude plugin test <this folder>`.

## Use it

- Press **Subagent** above the prompt (or type `/subagent`, `/subagent on`, `/subagent off`). The button reads
  `Subagent: ON` while the mode is on, and counts how many subagents were routed to each tier, and how many were kept local as not worth a subagent.
- Give Claude a plan or a multi-step task. Claude shows the split as a short table (task, tier, model/effort), runs the
  subagents (independent ones in parallel), checks their reports and sums up.
- Set `startOn` to `on` to have every new session start with the mode on.
- Turn it off and Claude works as usual. While it is off the mod adds nothing to the prompt.

## When it delegates (cost first)

Before acting, Claude classes each request. The table lives in `CLASSES` in `hooks/router.ts`: edit it to change the policy.

| Class | When | Action |
| --- | --- | --- |
| trivial | about 3 tool calls or fewer: an answer, one or two small edits, one or two named files | no subagent: done directly |
| simple | one job that is mostly reading: a wide search, many files, a long summary | one `[light]` subagent |
| multi | two or more independent, substantial parts | several subagents, one per part, in parallel |

The mod also enforces two limits on Agent calls:

- **Trivial guard:** a call tagged `[trivial]`/`[none]`, or a short prompt for plainly tiny work (a typo, a one-line change, one file), is refused, and Claude does the work itself.
- **Per-request limit:** after `maxSubagentsPerTurn` subagents in one request, further calls are refused. The limit resets at each prompt you type.

Refused calls are counted as "kept local" on the button and in `/subagent status`.

Some agent types are never refused or rerouted: `fork`, `web-fetch` (it reads web pages when the session has no
WebFetch tool), `claude-code-guide` and `statusline-setup`. If the mod's routing ever fails, the Agent call goes
through unchanged, so the mod never blocks work by accident.

## How the routing works

| Tier | For | Default |
| --- | --- | --- |
| light | lookups, searches, reading, summaries, mechanical edits | haiku, effort low |
| standard | ordinary implementation, tests, bug fixes | sonnet, effort medium |
| heavy | architecture, hard debugging, security, algorithms, reviews | opus, effort high |

1. While the mode is on, the mod adds a short section to Claude's system prompt: how to split the work, the tiers,
   and the rules for small briefs and short reports.
2. Claude tags each subagent's description, like `[light] Find the config loaders`.
3. The mod catches every Agent call, reads the tag, and sets `model` and `effort` from **your settings**, so your
   settings always win. An untagged call with no model gets a tier guessed from its words (whole words only). An untagged call where
   Claude picked a model keeps that model and is still counted.

## Change the models

Claude Code: `/config` (or the desktop app's settings for plugins), find **subagent-mode**, and pick a model and an
effort for each tier. `inherit` = the main session's model; `default` = the model's usual effort. You can also set them
in `~/.claude/settings.json`:

```json
"pluginConfigs": {
  "subagent-mode": {
    "options": { "lightModel": "haiku", "lightEffort": "low", "heavyModel": "fable", "heavyEffort": "xhigh" }
  }
}
```

## Other AIs (portable mode)

Set **Where the subagents run** (`target`) to `portable`, and **Portable mode: model per tier** (`portableModels`) to
your models, e.g. `light=gpt-mini; standard=gemini-pro; heavy=claude-opus-5-5`. Claude then does not spawn anything: it
writes a *Subagent plan*, a table plus a JSON block of tasks (`id, title, tier, model, effort, dependsOn, prompt`) whose
prompts each stand alone, ready to paste into any AI or feed to your own script.

## Settings

| Key | Default |
| --- | --- |
| `target` | `claude-code` (or `portable`) |
| `lightModel` / `lightEffort` | `haiku` / `low` |
| `standardModel` / `standardEffort` | `sonnet` / `medium` |
| `heavyModel` / `heavyEffort` | `opus` / `high` |
| `portableModels` | `light=claude-haiku-5-5; standard=claude-sonnet-5-5; heavy=claude-opus-5-5` |
| `maxReportWords` | `200` (how long each subagent's report may be) |
| `maxSubagentsPerTurn` | `4` (`0` = no limit) |
| `trivialGuard` | `on` (or `off`) |
| `startOn` | `off` (or `on`: new sessions start with the mode on) |
