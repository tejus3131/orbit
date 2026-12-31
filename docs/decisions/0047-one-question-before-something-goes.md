# ADR-0047: One question before something is taken away

**Status:** Accepted · **Date:** 2026-12-31 · **Implementation:** done

**Type:** Decision · **Owner:** Tejus Gupta · **Describes:** current · **Last verified:** 2026-12-31

## Context

Orbit asked "are you sure?" in seven ways: a dialog, buttons that changed in
place, "Sure?", "Retire?", a "Delete?" that went away after three seconds, a
field to type in, and the browser's own popup. Signing out, revoking an invite,
removing someone from a team and removing a picture did not ask at all.

## Decision

- **One dialog asks for all of them.** Code calls `askFirst` (`lib/confirm.ts`)
  and `ConfirmDialog` draws it. No screen builds its own.
- **It asks when something is deleted, removed, revoked, retired, deactivated,
  merged away or discarded, when access is taken away, and when someone leaves
  or signs out.**
- **It always reads the same way:** a question that names the thing, what
  happens, what stays or how to get it back, then Cancel and a red button with
  the verb ("Delete list", never "Yes" or "OK").
- **It opens on Cancel**, so Enter does no harm. `Esc` answers only the question,
  not the card or panel under it.
- **Typing a word is only for what nobody can bring back:** the account and a
  workspace.
- **It waits and answers.** The dialog stays while the action runs and says why
  it was refused. Closed too early, the reason comes as a toast.
- **It does not ask for what one click puts back:** taking a tag, link or person
  off a card, finishing a card, clearing a filter or a status. There, undo is
  better than a question.

## Consequences (good, bad, and what this rules out)

- Good: a new destructive action is a few lines and looks like all others.
- Signing out and deleting a message take one more step than before.
- The dialog is its own file so that public pages stay light. The app fetches it
  ahead of time, so it also opens offline.
- Rules out: `window.confirm`, buttons that change into a confirmation, and
  confirmations that time out.
