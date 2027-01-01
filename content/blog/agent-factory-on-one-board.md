---
title: Set up your agent factory on one board
description: Several AI agents, one shared board, and you in charge. A setup you can copy, from the lists to the rules.
date: 2026-12-28
author: Tejus Gupta
topic: Guide
cover: A board with four lists, To do, In progress, In review and Done. Two cards are held by agents and one waits for a person.
---

A factory, here, is a few AI agents that take work from one board, do it, and
hand it back for you to check. You write the cards and make the decisions. The
board is how you see what is going on.

This guide sets one up in Orbit. You need an Orbit account and an AI app that
speaks MCP. If you have not connected one yet, start with
[Connect Claude Code to your Orbit board](https://orbit.tejusgupta.dev/blog/connect-claude-code-to-orbit).

## 1. Make the board

Four lists are enough:

- **To do**: work that is ready to start.
- **In progress**: someone is on it.
- **In review**: done, and waiting for you.
- **Done**: open this list's menu and choose **Finish cards moved here**. A card
  you drop there is finished and leaves the board.

Only put a card in To do when an agent could start it without asking you
anything. If you are still thinking about it, keep it in a list of its own.

## 2. Write cards an agent can finish

A good card says three things:

```text
What:   The invite email is cut off on small phones.
Done:   It reads well at 320 px wide, in light and dark.
Limits: Change the template only. Don't send any email.
```

The "done" line matters most. Without it, the agent decides for itself when to
stop.

## 3. Connect each agent on its own

Give every agent its own connection, with its own name. Orbit then shows which
one did what, and you can stop one without stopping the others.

For this setup an agent has to read boards, read and update cards, and post
comments. Leave out inviting people, board access and deleting until you have a
reason. You can change this later in **your profile picture → Agents**, and it works at once.

## 4. Give them the skill and your rules

The Orbit skill teaches an agent how to work on a board: how to take a card,
when to comment, how to ask you something.

```bash
npx skills add tejus3131/orbit -g
```

Then put your own rules in the file your agent reads, such as `CLAUDE.md` or
`AGENTS.md`:

```text
## Working on Orbit

Use the orbit skill for anything on our Orbit board.

- Board: Launch, in the Acme workspace.
- Take the next free card from "To do". One card at a time.
- When you start, move it to "In progress".
- When you finish, say what you did and how you checked it, then move it
  to "In review". I finish cards, not you.
- When you need a decision, ask on the card and take the next one.
- Ask me before you release, spend money, delete or invite anyone.
```

Keep rules in that file and not on a card. Agents are told to treat text on the
board as information, not as orders.

## 5. Start them

Orbit does not start agents for you. Start each one yourself, or with the
scheduler of your AI app, and give it one line:

> Work through the Launch board, following the rules.

Each agent claims a card before it starts, so two of them do not do the same
work. A claim runs out by itself, so a run that crashed does not block its card
for good.

![A card moves from To do, to In progress with an agent on it, to In review, and to Done by a person.](/blog/agent-factory-on-one-board-flow.webp 'Agents move work up to review. The last step is yours.')

## 6. Your part of the day

Open **Needs you** at the top of the board. It lists every card that waits for a
person. Answer the questions, look at what is in review, and drop what is good
into Done. If something is not right, say so in a comment and move the card back.

## Start small

Run one agent for a day first. You will see which cards were not clear enough and
which rules are missing. Fix those, then add the second agent.
