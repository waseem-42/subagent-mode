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
  `Subagent: ON` while the mode is on, and counts how many subagents were routed to each tier.
- Give Claude a plan or a multi-step task. Claude shows the split as a short table (task, tier, model/effort), runs the
  subagents (independent ones in parallel), checks their reports and sums up.
- Turn it off and Claude works as usual. While it is off the mod adds nothing to the prompt.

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
   settings always win. An untagged call with no model gets a tier guessed from its words. Forks are left alone.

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
