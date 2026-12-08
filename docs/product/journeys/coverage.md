# Coverage

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** a route, feature, notification kind or product card is added  
**Purpose:** Show that every page, feature, notification and planned card has a journey, and make gaps visible.

Journey letters: **A** public, **B** getting in, **C** invites, **D** first
run, **E** returning, **W** boards and cards, **T** talking, **K** knowing
and finding, **P** people and settings, **X** leaving, **G** agents, **S**
planned, **F** failures.

## Pages today

| Page                                        | Journeys              |
| ------------------------------------------- | --------------------- |
| `/`                                         | A1                    |
| `/home`                                     | E1, [Home](./home.md) |
| `/home/:section`                            | P10–P13, X3           |
| `/home/agents/:id`                          | G4, G6                |
| `/w/:ws`                                    | E1, W1, K6            |
| `/w/:ws/people`                             | P1, P2, P6, X4        |
| `/w/:ws/settings`                           | P8, X4                |
| `/w/:ws/tags`, `…/:tag`                     | P7, K9                |
| `/sign-in`, `/auth/confirm`                 | B1, B2, B3            |
| `/invite/:token`                            | C1–C4                 |
| `/b/:board`                                 | W1–W14, T2            |
| `/search`                                   | K7, K8                |
| `/p/:person`                                | P3                    |
| `/t/:team`                                  | P4–P6                 |
| `/mcp/authorize`                            | G2                    |
| `/docs/mcp`                                 | G1, A3                |
| `/legal/*`, `/contact`                      | A2, X6                |
| not found, error pages                      | A4, F8, F19           |
| `/api/account/export`                       | P13, X3               |
| `/playground`, other `/api`, `/.well-known` | not user journeys     |

## Features today

| Feature spec                 | Journeys                  |
| ---------------------------- | ------------------------- |
| sign-in and passkeys         | B1–B5                     |
| workspaces and roles         | C, D, P1, P2, P8, X       |
| boards and access            | W1–W3, W12, W13, T5       |
| lists                        | W10, W11                  |
| cards                        | W4–W9                     |
| assignees                    | W7, T4                    |
| tags                         | W8, P7, K9                |
| card comments, board chat    | T1, T2                    |
| mentions and access requests | T3–T5                     |
| notifications and push       | K1–K5                     |
| status                       | P11, W14                  |
| search                       | K7, K8                    |
| timeline and events          | [entities](./entities.md) |
| MCP connections              | G1–G7                     |
| offline and installing       | E3, F1, F2, F9–F11        |

## Notification kinds

All fourteen are in K3: mention, assignment, comment, access_request,
access_provided, access_denied, access_granted, access_revoked,
role_changed, chat, team_added, team_removed, workspace_purged, invite.
`chat` stays quiet. `workspace_purged` only expands to say what happened.

## Planned and open cards

| Card                                | Where                          |
| ----------------------------------- | ------------------------------ |
| #166 navigation                     | [navigation](./navigation.md)  |
| #167–#169 tokens, components, icons | RFC                            |
| #170 app shell                      | [screens](./screens.md)        |
| #171 board view                     | W1–W4                          |
| #172 card panel                     | W5                             |
| #173, #264 composer and chips       | T3                             |
| #174 manage workspace               | P1–P8                          |
| #175, #327–#332 search              | K8, K9                         |
| #176 onboarding                     | D1–D3                          |
| #177 touch drag                     | W6                             |
| #178, #335 status                   | P11                            |
| #179 notification centre            | K1–K3                          |
| #180 profile and connections        | P10–P13, G6                    |
| #181 keyboard and accessibility     | [commands](./commands.md), RFC |
| #182 email                          | public → Email                 |
| #183 rollout                        | implementation plan, next      |
| #185–#194 public site               | A1–A7                          |
| #269 roadmap page                   | A3                             |
| #196–#200 sprints and relations     | S1–S7                          |
| #201 files                          | T6                             |
| #202 links                          | T7                             |
| #203 team assignees                 | S8, W7                         |
| #204 trash                          | S11                            |
| #205 templates and checklists       | S9, S10                        |
| #207–#212, #224 agents              | G4–G9                          |
| #213–#215, #265 agent internals     | no user journey                |
| #251 expired session                | B5                             |
| #268 retire boards                  | W13                            |
| #275 public API and form            | G9                             |
| #276 agent pushes                   | K4                             |
| #333, #334 board bugs               | W9, W2                         |
| #336 push notice                    | K4                             |
| #340, #341 profiles and leaving     | [leaving](./leaving.md)        |
| #342 workspace delete               | X4                             |
| #343 re-invite                      | C4                             |
| #344 consent page                   | G2                             |
| #345 slow switch                    | E2                             |
| #346, #348 analytics                | A7                             |
| #328 doubled tag entries            | K9                             |
| #337, #338 console errors           | bugs, no journey               |

Engineering cards in P0–P5 and "In review" (performance, CI, realtime,
security) change no journey beyond the failure states above.

## Not covered

- Billing and plans: Orbit has none.
- An admin console across workspaces: not planned.
- Languages other than English, and right-to-left layout: not planned.
- Native mobile or desktop apps: only the installed web app.
