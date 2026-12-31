# Feel: feedback, states, motion and sound

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** a feedback pattern, animation, sound or state design changes  
**Purpose:** Set how every action answers back, so the product feels instant, calm and finished.

## The loop

Every action goes round the same loop. A feature that skips a step is not
finished.

| Step      | Question                             | Example: finish a card                 |
| --------- | ------------------------------------ | -------------------------------------- |
| 1 Intent  | what does the person mean?           | "this is done"                         |
| 2 Answer  | what do they see at once?            | the tick fills, the card leaves        |
| 3 Safety  | can they take it back?               | "Finished #12 · Undo"                  |
| 4 Others  | what do people looking see?          | it leaves for them, "finished by Asha" |
| 5 Tell    | who needs to know and isn't looking? | creator and assignees, quietly         |
| 6 Record  | what goes in history?                | one event                              |
| 7 Next    | what are they likely to do now?      | selection moves to the next card       |
| 8 Failure | what if it is refused?               | the card returns and says why          |

The same loop runs the other way: when the world gives you something (a
mention, a request), the item carries the action that answers it.

## What is already good and stays

| Keep                                                       | Change only          |
| ---------------------------------------------------------- | -------------------- |
| dragging a card, with others seeing who holds it and where | its look             |
| changes show at once and revert if refused                 | where the message is |
| failed writes kept in one tray with Retry                  | its place and look   |
| saved screens open instantly and read offline              | nothing              |
| typed text survives                                        | extend to everything |
| "Update ready" instead of a forced reload                  | its place            |
| agent actions marked                                       | one mark everywhere  |

## States every area must design

| State         | Shows                                                  |
| ------------- | ------------------------------------------------------ |
| first load    | the shape of the content, only if it takes over 200 ms |
| seen before   | the saved content at once, refreshed quietly           |
| empty         | what belongs here and one button                       |
| no match      | what was searched, and Clear                           |
| error         | what happened, what is safe, Retry, error ID           |
| offline       | the saved content, read only, writes say why           |
| no permission | what you can do instead, or Ask                        |
| cut off       | "Showing the first 200", with a way to the rest        |
| pending       | a quiet mark only after one second                     |
| part missing  | that part stays closed and says why; the page stays    |

Loading, empty, error and cut off must never look alike. Today search
shows "0 cards" when it fails.

## Speed

| Moment                       | Budget                                 |
| ---------------------------- | -------------------------------------- |
| a press shows something      | under 100 ms                           |
| opening anything seen before | no network wait                        |
| switching workspace          | no network wait (today it waits, #345) |
| anything longer than 1 s     | says it is working                     |

## Motion

The more often something happens, the less it moves.

| What                                    | Time            | Curve                                        |
| --------------------------------------- | --------------- | -------------------------------------------- |
| hovers, palette, tab and board switches | none            |                                              |
| menus and popovers in, out              | 150, 100 ms     | cubic-bezier(.05,.7,.1,1)                    |
| cards making room, remote moves         | 200 ms          | cubic-bezier(.2,0,0,1)                       |
| drop settling                           | 330–550 ms      | by distance                                  |
| a press that takes time, in the button  | 150 ms          | the mark turns                               |
| a press that takes time, in the top bar | 400 ms          | turns, then a tick (1.2 s) or broken (2.5 s) |
| right panel, dialogs and toasts in, out | 300, 200 ms     | cubic-bezier(.05,.7,.1,1), (.3,0,.8,.15)     |
| finishing a card                        | 420 ms          | cubic-bezier(.45,1.45,.8,1), the only spring |
| someone else's change                   | one glow, 1.8 s | ease-out                                     |

Only position, size and opacity animate. Nothing blocks the next input. Reduced
motion turns all of it off.

## Sound

| Cue     | When                     | Default (proposed) |
| ------- | ------------------------ | ------------------ |
| Arrive  | a mention or assignment  | on, as today       |
| Done    | you finish a card        | on                 |
| Refused | your change was rejected | on                 |
| Back    | you reconnect            | off                |

Short, quiet, made in the browser. One switch under You, and one per cue.
Do not disturb silences Arrive. One tab plays. Never the only signal.
Nothing for typing, moving, navigating or other people's edits. On
Android a light vibration matches Done and a drag lift; iPhone browsers
don't allow it.

## What makes it feel premium

1. Nothing jumps: space is reserved before content arrives.
2. Nothing is lost: text, scroll, filters, place.
3. The same thing looks and behaves the same everywhere (one chip for a
   person, one for a card; #264).
4. Every control does something, and everything that looks clickable is.
5. Focus is visible and returns where it came from.
6. Words are plain and specific. Never "Oops".
7. Light and dark are equally finished.
8. The empty and broken screens get the same care as the full ones.
