---
title: Connect Claude Code to your Orbit board
description: One command and a consent screen let an AI agent read and update your cards, with only the access you choose.
date: 2026-12-13
author: Tejus Gupta
topic: Guide
cover: A terminal that lists Orbit boards, joined by an orbit to a board with a card the agent has commented on.
---

This guide is for someone who already has an Orbit account and uses Claude
Code. At the end the agent can read your boards and, if you allow it, change
them.

## Before you start

You need:

- An Orbit account with at least one workspace.
- Claude Code installed.

## 1. Add the server

Run this in your terminal:

```bash
claude mcp add --transport http orbit https://orbit.tejusgupta.dev/api/mcp
```

Orbit speaks the [Model Context Protocol](https://modelcontextprotocol.io)
(MCP) over streamable HTTP.

## 2. Sign in and allow it

In Claude Code, type `/mcp`, choose `orbit` and sign in. Your browser opens
Orbit's consent page.
Pick the workspaces it may act in and, for each, what it may read, create,
update or delete. Start with read only.

![Three rows, Boards, Cards and Chat, each with Read ticked and Create, Update and Delete left empty.](/blog/connect-claude-code-to-orbit-access.webp 'Read only: a safe first choice.')

## 3. Check that it works

Ask the agent: _"List my Orbit boards."_ You should see the boards from the
workspaces you picked. This changes nothing.

## What it can and cannot do

- It acts as you. It never sees or changes more than your account can.
- It is held to the actions you ticked on the consent page.
- Card history, card comments and board chat show when it was done via an agent.

## Change or revoke access

Open **Home → Agents** in Orbit. You can edit what a connection may do, or
revoke it. A revoked agent is signed out at once.

## If something fails

The [MCP docs](https://orbit.tejusgupta.dev/docs/mcp) list the setup for other clients, every tool and
what each error code means.
