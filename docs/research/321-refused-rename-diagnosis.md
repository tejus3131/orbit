# #321 — Diagnosis: a session-refused rename is not reverted on the board

> Working notes for [card #321](https://github.com/tejus3131/orbit/issues/321),
> committed as the artifact of a time-boxed diagnosis lane. The PR carrying
> this file is a DRAFT: it contains the diagnosis and evidence, not a fix.

## Symptom

`e2e/net-matrix.spec.ts:422` ("session removed mid-use: the rename survives
the sign-in round trip (#251)") fails both nightly attempts since 2026-12-06
(run 47650260319, sha `efa3ae5`), after a green night on 2026-12-05
(`27171bc`). The failing assertion is `net-matrix.spec.ts:450`: after the
rename is refused (cookies removed), the card must be back at its durable
name — `getByText('E2E net <run>')` never becomes visible again.

## Reproduced locally

On `fix/321-refused-rename` @ `f93117b8` (includes `27171bc..efa3ae5`):

```sh
CI=1 E2E_NETWORK=1 npx playwright test net-matrix \
  --project=chromium-network --no-deps --retries=0 \
  -g "session removed mid-use"
```

→ 1 failed at `net-matrix.spec.ts:450` (`expect(card(page, title)).toBeVisible()`
— the durable-name card element never re-mounts). Auth states were stale, so
`npx playwright test --project=setup` was run first (5 passed). The local
Supabase stack was already up; no `supabase db reset` was run.

## Ruled in / out across `27171bc..efa3ae5`

- `classifyFailure` (`src/lib/retry-policy.ts`) did NOT change in the range:
  the handoff's suspicion that a refusal became retryable is not supported by
  the diff. No commit in the range touches `retry-policy.ts`.
- `2dffa82a` (#316, socket-outage retry) touches only `src/lib/rt/connection.ts`
  (+tests) — the topic layer, not the send/dispatch path.
- Exactly ONE commit in the range touched the sync engine: `3521df09`
  (#289/#350). Its engine diff is small but structural: `streamSource` may now
  return a `Promise<AsyncIterable<BoardSnapshot>>` and the engine pull awaits
  it ("one source per generation, never re-created" — the arm depends on an
  async flag evaluation).

```
 src/lib/sync/board.ts         | 7 ++++++-
 src/lib/sync/engine-stream.ts | 2 +-
 src/lib/sync/engine.ts        | 8 ++++++--
```

## Root cause (working hypothesis)

The refused-rename revert depends on the engine's replay path:
`classifyFailure` marks the op terminal → guards dropped → `requestReplay()`
re-merges durable state so the card shows its durable name again. `3521df09`
made the engine's stream source async and per-generation. The plausible break:
on the refusal→replay path the engine now re-creates/awaits a new generation
whose first snapshot comes from the refused re-read (the test comment at
`:443` notes the refresh re-read must refuse with the session gone), or the
pending awaited source defers/swallows the replay merge — the optimistic
renamed title is never replaced by the durable snapshot. The revert never
lands on screen. This is a regression in the engine's replay/revert path
introduced by the promise-returning `streamSource` change, NOT a
misclassification in `retry-policy.ts`.

## Guilty commit (narrowed, not yet bisect-proven)

`3521df09` — "feat(board): the board surface consumes the board topic behind
rt_v2_board (#289) (#350)".

## Next steps

1. Prove the culprit: `git bisect run` on a fast discriminator (the
   `board-outbox` unit suite, or net-matrix:422 alone) over `27171bc..efa3ae5`.
2. Fix at the narrowest layer: the engine's replay path in
   `src/lib/sync/engine.ts` — a terminal refusal must still trigger the
   durable re-merge when `streamSource` is the async per-generation form.
3. Pin with a unit test: a session-refused rename reverts to the durable
   name; the op lands in the failures tray as terminal.
