# RFC: automations — outside events move cards, cards start agents

**Type:** Plan · **Status:** Review · **Cards:** #195–#200, #210, #212 · **Author:** Tejus Gupta · **Date:** 2026-12-28
**Owner:** Tejus Gupta · **Created:** 2026-12-28 · **Last verified:** 2026-12-28
**Describes:** target ("Today" lines are current)
**Review trigger:** a phase ships, or GitHub or an agent harness changes its interface
**Purpose:** Agree how GitHub events move cards, how a card starts an agent, and where sprints fit, before any of it is built.

## Summary

A board gets **rules**: when something happens, do something.

- **When:** a pull request opens, gets a review, passes or fails its checks,
  merges; or a card enters a list.
- **Do:** move the card, mark that it needs someone, or start an agent.

People and agents set rules. Orbit runs no model and holds no GitHub login:
GitHub tells Orbit what happened, and Orbit tells an agent service to begin.

## Motivation

Agents and people move cards by hand to match what GitHub already knows: "in
review", "checks failed", "merged". When an agent forgets, the board is wrong.
And a card that is ready for an agent waits until a person starts one.

## Goals / non-goals

Goals:

- A card follows its pull request without anyone moving it.
- A failed check or a review with changes brings the card back to whoever can
  act, a person or an agent.
- A card that enters a list can start an agent, which works through Orbit's MCP
  server as any agent does.

Non-goals: writing to GitHub, syncing issues, a general flow builder, other
connectors, running agents ourselves.

## Current state

- A card holds links (`cards.links`, `0155`), and one open card per board can
  hold a link. **So a pull request's address already finds its card.**
- Agents claim cards, ask, and finish them (`0155`, `0159`, `0166`, `0167`).
- Every change is an event (`events`), with who did it and by which connection.
- Nothing receives a webhook and nothing sends one. `docs/product/vision.md` §6
  lists automations, sprints and connectors as non-goals "unless the shared
  people-plus-agents context needs them". This RFC says it does.

## Proposal

### 1. GitHub tells Orbit

A board admin adds a **connection** to a board. Orbit shows an address and a
secret, once. They paste both in the repository's webhook settings.

- No GitHub App and no token at first: Orbit can read nothing, and only learns
  what GitHub sends. It works for private repositories. A GitHub App that saves
  the pasting can come later and use the same path.
- `POST /api/hooks/<id>` on the Worker. The body is at most 1 MB and its
  signature (`X-Hub-Signature-256`) is checked before it is read as JSON.
- Each delivery id counts once.
- Kept from a delivery: kind, repository, pull request address, number, title,
  head commit, result, sender. The rest is dropped.

| Event in Orbit        | From GitHub                                    |
| --------------------- | ---------------------------------------------- |
| opened, ready, closed | `pull_request`                                 |
| merged                | `pull_request` closed with `merged`            |
| approved, changes     | `pull_request_review` submitted                |
| passed, failed        | `workflow_run` completed, for a named workflow |

**Checks are per workflow.** GitHub has no "everything passed" event, and to ask
would need a token. The rule names the workflow that counts. A result for an
older commit is ignored, because results can arrive late and out of order. For
pull requests from forks GitHub leaves out which one it was: those are skipped.

**How a card gets its pull request:** an agent or person adds the link, as
today. Or the pull request's text has the card's Orbit address: then Orbit adds
the link when it opens.

### 2. Rules

A rule belongs to a board: one trigger, up to three actions, on or off.

| Trigger            | Settings               |
| ------------------ | ---------------------- |
| pull request event | kind, workflow, branch |
| card enters a list | list                   |

| Action        | Settings            |
| ------------- | ------------------- |
| move the card | list                |
| needs someone | the line it shows   |
| start agent   | which agent service |

"If it passes do this, if not do that" is two rules. That is easier to read than
branches, and each says in the history what it did.

An example, which a new connection offers as a starting set:

1. Opened → move to In review.
2. CI failed → move to In progress, start the agent.
3. Changes requested → move to In progress, start the agent.
4. Approved → needs someone: "Approved. Merge it?"
5. Merged → move to Done (which resolves it, ADR-0037).

**Who acts.** A rule acts for the person who turned it on, with their access and
no more. If they lose edit access, the rule stops and says so on the board. The
history reads "Rule: CI failed", never as if they had clicked. Agents can write
rules with a new permission that is off by default, and a rule an agent wrote
waits until a person turns it on.

**No loops.** What a rule does never triggers another rule, except that a move
may trigger "card enters a list → start agent" once.

**Claims.** A rule moves a card that an agent holds: the outside fact is true
whatever the agent thinks. The claim stays, and the agent sees the move in
`get_updates`.

### 3. A card starts an agent

There is no shared standard for starting an agent. What is common: an HTTPS call
with some text, after which the agent works through MCP. So Orbit sends one
signed call, and has small adapters:

| Service             | How it starts                                      | Needs               |
| ------------------- | -------------------------------------------------- | ------------------- |
| Any address         | signed `POST` ([Standard Webhooks][sw])            | a secret from Orbit |
| Claude Code routine | [`/fire`][fire] with the text; in research preview | the routine's token |

Later, if asked for: GitHub Copilot's [agent tasks][copilot] (needs a person's
own GitHub token). With "any address", a small script or a workflow
service reaches everything else.

What is sent: the card's address and id, the board, what happened (such as "CI
failed" and the run's address), and a fixed sentence: read the card, claim it,
finish it with `finish_card`. **Never the card's title, text or comments.**
Those are data that anybody on the board can write; in the start text they would
read as instructions. The agent reads them through MCP, where they are marked.

**The agent answers through MCP.** Its service needs its own Orbit connection.
When it claims the card, the card shows the run. If nothing claims it within 15
minutes, the card says "The agent did not start" and needs someone.

**Limits**, because each start costs its owner money: one start per card at a
time, three per card per day, and a daily limit per rule that the person sets
(20 to begin with). At a limit the card needs someone.

### 4. Sprints

As #196 has it, made smaller:

- `sprints`: workspace, name, goal, start, end, state. One active per workspace.
- **`cards.sprint_id`, not a joining table:** a card is in one sprint or none.
  History is in `events`.
- `card_links` with `blocks`, without cycles. A card is **ready** when all that
  blocks it is resolved.
- `claim_next_card` skips cards that are not ready, and takes a sprint.
- A third trigger: **card becomes ready**. With "start agent" a sprint then runs
  itself as far as people allow. This is where the two halves meet.

Estimates, burn-up and the flow canvas (#199, #200) come after this is used.

### Data model

| Table             | Holds                                                     | Who reads               |
| ----------------- | --------------------------------------------------------- | ----------------------- |
| `board_hooks`     | board, name, secret, last delivery and its result         | board admins, no secret |
| `hook_deliveries` | delivery id, kind, result; 14 days                        | board admins            |
| `pull_requests`   | link key, head commit, state, checks by workflow          | nobody directly         |
| `board_rules`     | board, trigger, actions, on, who turned it on             | the board               |
| `agent_services`  | person, name, kind, address, secret                       | its owner, no secret    |
| `agent_starts`    | card, rule, service, state, tries; the outbox for sending | the board               |

Rules run in the database, in the transaction that records the delivery, through
the functions that exist (`mcp_move_card`, `mcp_set_card_status`). So access
checks and history stay in one place. Secrets are in Supabase Vault and only the
service role reads them.

### API surface

Web: board settings → Automations; Settings → Agent services. MCP: `list_rules`,
`set_rule`, `delete_rule`. No tool shows or takes a secret.

### Network & failure behaviour

- GitHub waits ten seconds and does not try again by itself. Orbit stores first,
  answers, then acts. A delivery missed while Orbit was down can be sent again
  from GitHub's own page, and the delivery id keeps that safe.
- A start that fails is tried three times over ten minutes by a Worker cron
  trigger, then the card needs someone.
- Rules are changed online only (ADR-0026).

## Alternatives considered

- **A GitHub App first.** Nicer to set up, and can read all checks. But the
  maintainer must register it and keep a private key, and people grant it access
  to their code. Later.
- **Let agents poll GitHub.** Works today, costs a run for each look, and stops
  when the agent does.
- **GitHub Actions that call Orbit's MCP server.** Possible today, and the way
  out for anyone whose case the rules do not cover. But each repository has to
  hold an Orbit token.
- **A flow builder with branches.** More than the five rules above need.

## Security & isolation review

- The address is public. An unsigned or wrongly signed call is refused before it
  is parsed, limited by address, and leaves no trace on the board.
- A hook belongs to one board and can change only that board's cards.
- Pull request titles, branch names and senders are written by others. They are
  shown as text and listed in `untrusted_fields`.
- Outgoing calls: `https` only, no redirects, ten seconds, answer not shown
  beyond its status. They leave from Cloudflare, which reaches no private
  network of ours.
- Whoever can move a card into a list can start that rule's agent, on its
  owner's account. The screen says so when the rule is turned on.

## Performance budget & measurement plan

- A delivery is answered in under 500 ms at p95. A rule adds under 50 ms.
- Within the free plans: a busy repository sends some hundred deliveries a day.
- Measured: hooks added, rules on, rules run by kind and result, starts and
  whether a claim followed. No titles, addresses or repository names.

## Migration & rollout

Every step only adds, goes to preview first, and can be turned off per board.

1. **GitHub → card.** Hooks, matching, rules with move and "needs someone",
   history, settings screen. Vision §6 and an ADR change with it.
2. **Card → agent.** Services, the outbox, limits, both adapters.
3. **Rules over MCP.**
4. **Sprints and `blocks`**, then "card becomes ready".

Rollback: turn the rules off with a switch in the database. Tables stay.

## Open questions

1. **Webhook pasted by hand first, GitHub App later?** Proposed: yes.
2. **May agents write rules that a person then turns on?** Proposed: yes.
3. **One active sprint per workspace?** Proposed: yes.

## Decision

Open.

[sw]: https://www.standardwebhooks.com
[fire]: https://code.claude.com/docs/en/routines
[copilot]: https://docs.github.com/en/copilot/how-tos/use-copilot-agents/cloud-agent/use-cloud-agent-via-the-api
