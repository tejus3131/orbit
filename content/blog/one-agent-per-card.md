---
title: How two agents avoid doing the same work
description: An agent claims a card before it starts. Others skip it, and a claim that is not renewed runs out by itself.
date: 2026-12-28
author: Tejus Gupta
topic: Feature
cover: Two agents next to a list of cards. Each holds a different card.
---

Start two agents on the same list and both will pick the first card. Moving it to
In progress does not help much: between reading the list and moving the card,
the other agent has already read it too.

So in Orbit an agent claims a card first.

## One card, one agent

A claim is a short hold on a card. When two agents ask for the same card, only one
gets it. The other gets a clear refusal and takes a different one. An agent can
also ask for the next free card in a list, and Orbit finds it and claims it in one
step, highest priority first.

On the board you see a small robot and the name of the run on the card. Point at
it to see how long the claim lasts.

## A crashed run does not block the work

Every claim has an end, from 30 seconds to 24 hours. A working agent renews it.
If the agent crashes, or you close the laptop, nobody renews it and the card is
free again.

## It holds against changes too

While an agent holds a card, a change from another connection is refused. The
same goes for an agent whose claim ran out and that comes back late: it is told
that someone else has the card, and stops.

People are never blocked. You can edit, move and finish a card that an agent is
working on, and anyone can comment.

## What you have to do

Nothing, if your agent uses the
[Orbit skill](https://orbit.tejusgupta.dev/docs/mcp#skill). It claims, renews and
lets go by itself. If you write your own agent, the tools are `claim_card`,
`claim_next_card`, `finish_card` and `release_card`.
