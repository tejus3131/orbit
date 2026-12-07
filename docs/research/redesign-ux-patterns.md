# Research: navigation, layout, search and feel

**Type:** Research  
**Status:** Active  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** evidence  
**Review trigger:** new research replaces a finding  
**Purpose:** Keep the outside evidence behind the redesign journeys.

Searched on 2026-12-08. These are summaries of search results, not a full
reading of each source. Verdicts feed the
[journeys](../product/journeys/README.md).

## Findings

| Topic              | Finding                                                                                                            | We take                             | Source                                                                                                                                               |
| ------------------ | ------------------------------------------------------------------------------------------------------------------ | ----------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| History            | The Navigation API reached all major browsers in January 2026, with per-entry state                                | possible later, with a fallback     | [InfoQ](https://www.infoq.com/news/2026/05/navigation-api-browser/), [MDN](https://developer.mozilla.org/en-US/docs/Web/API/Navigation/currentEntry) |
| Scroll             | Routers key positions by history entry; inner scroll areas must be saved one by one; restore after content renders | per-entry record in session storage | [TanStack](https://tanstack.com/router/latest/docs/guide/scroll-restoration), [restore-scroll](https://github.com/epicweb-dev/restore-scroll)        |
| iOS history        | Entries added without a user gesture may be skipped on back (report from iOS 16; status not checked)               | add steps only on taps              | [WebKit 248303](https://bugs.webkit.org/show_bug.cgi?id=248303)                                                                                      |
| Peek               | Linear previews an item from any list without leaving                                                              | peeks as glances                    | [Linear docs](https://linear.app/docs/peek)                                                                                                          |
| Attention          | Linear's redesign: do not compete for attention you have not earned                                                | quiet by default                    | [Linear](https://linear.app/now/how-we-redesigned-the-linear-ui)                                                                                     |
| Open modes         | Notion opens an item beside, centred or full page                                                                  | beside, with expand                 | [Notion](https://www.notion.com/releases/2022-07-20)                                                                                                 |
| Layouts            | Material's list-detail and supporting-pane layouts; one pane on small screens                                      | the width table                     | [SAP on Material](https://www.sap.com/design-system/fiori-design-android/v26-4/foundations/adaptive-layout/canonical-layouts)                        |
| Palette vs results | A palette acts and closes; a results view is for browsing                                                          | two stages                          | [UX Patterns](https://uxpatterns.dev/pattern-guide/search-field-vs-command-palette)                                                                  |
| Shortcuts          | Single-key shortcuts need an off switch or remapping (WCAG 2.1.4)                                                  | the switch                          | [W3C](https://www.w3.org/WAI/WCAG21/Understanding/character-key-shortcuts)                                                                           |
| Feeds              | Showing everything becomes noise; group, divide by day, filter                                                     | Home's rules                        | [GetStream](https://getstream.io/blog/activity-feed-design/)                                                                                         |
| Triage             | Slack moved its activity feed to something you can clear and defer                                                 | Dismiss and Later                   | [Slack](https://slack.com/blog/news/slack-activity-triage-for-notifications)                                                                         |
| Sound              | Silence is part of the design; sound should match importance                                                       | few cues                            | [Material](https://m2.material.io/design/sound/applying-sound-to-ui.html)                                                                            |
| Empty states       | Say what to do next; do not use them for loading                                                                   | the states table                    | [Atlassian](https://atlassian.design/content/designing-messages/empty-state)                                                                         |
| Activity model     | Actor, object, target                                                                                              | the shape of an event               | [W3C Activity Streams](https://w3.org/TR/activitystreams-vocabulary)                                                                                 |
| Deactivation       | Third-party guides report Slack keeps messages and names after deactivation (they disagree on details)             | keep, marked Deactivated            | [guide](https://www.stitchflow.com/user-management/slack/manual)                                                                                     |
| Erasure in India   | Most DPDP duties, erasure included, start 13 May 2027                                                              | legal check before then             | [Lexology](https://www.lexology.com/library/detail.aspx?g=7e3af947-10aa-4712-bc1e-54179a613409)                                                      |

## From general knowledge, not searched

- VS Code separates quick open from its search sidebar.
- Under GDPR, consent can be withdrawn, so it is a poor basis for keeping
  a shared record.

## Gaps

Not found or not read: official Slack legal pages, Asana and Linear home
screens, Android's back behaviour for installed web apps, and a user test
of anything here.

## Earlier evidence

The design-system comparisons are in the
[RFC](../rfcs/2026-12-ui-redesign-foundations.md); board and drag research
is in [kanban-board-ux](./kanban-board-ux.md) and
[design findings](../product/design-findings.md).
