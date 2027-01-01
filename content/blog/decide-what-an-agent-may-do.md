---
title: Decide what an agent may do
description: An agent acts as you, but only within what you tick. How permissions work, and three setups to start from.
date: 2026-12-28
author: Tejus Gupta
topic: Guide
cover: Permissions for one agent: reading is on everywhere, writing only for cards and chat.
---

When you connect an agent to Orbit, it acts as you. That does not mean it gets
everything you have. Two limits apply to every call:

1. **Your own access.** An agent never sees or changes more than you could.
2. **What you ticked.** For each workspace you choose the actions, one by one.

Rules in a file such as `CLAUDE.md` guide an agent. These two are different: Orbit
checks them on every call, whatever the agent was told.

## Three setups to start from

**The reader.** It answers questions about your boards and changes nothing.
Tick only what starts with Read.

**The worker.** It takes cards and reports back. Tick Read, then Update cards and
Post comments.

**The planner.** It turns your notes into cards. Tick Read, then Create cards. It
can prepare work, but not mark any of it as done.

![Three setups side by side: the reader reads, the worker also updates cards and comments, the planner also creates cards.](/blog/decide-what-an-agent-may-do-setups.webp 'Begin with the smallest one that does the job.')

## Think twice about these

- **Inviting people and board access.** They change who can see your work.
- **Deleting lists.** Most things in Orbit can be undone. A deleted list cannot.
- **Workspace settings.** They affect everyone.

## Change your mind at any time

Open **your profile picture → Agents** and pick the connection. A change works on the agent's next
call, without connecting again. When an agent tries something you did not allow,
it gets a clear refusal and is told to ask you.

Revoke a connection there too, and it is signed out at once.

## See what it did

Changes to a card are in its activity, with the name of the connection. Give each
agent its own connection, so that name tells you something.
