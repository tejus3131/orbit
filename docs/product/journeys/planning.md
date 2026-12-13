# Planning, files and safety nets

**Type:** Plan  
**Status:** Proposed  
**Owner:** Tejus Gupta <hello@tejusgupta.dev>  
**Created:** 2026-12-08  
**Last verified:** 2026-12-08  
**Describes:** target (lines marked "Today" were checked against the code or the feature specs)  
**Review trigger:** a P8 feature is shaped, built or dropped  
**Purpose:** Walk the planned features from the boards (sprints, relations, flow, templates, checklists, trash) so the layout leaves room for them.

All of this is **new**. It is here so the base can hold it; details are
settled in each feature's own RFC (#196).

### S1 · Link two cards (#197)

**Wants:** to show what depends on what. Card → **Relations**: blocks,
blocked by, related, duplicate, parent, child; add with `#`. A loop is
refused with the chain that causes it. The face shows "Blocked (2)". When
the last blocker finishes, assignees hear "You're unblocked". A card you
can't see shows as locked.

### S2 · Dates and size (#198)

Due date and estimate on a card; the face shows a date only when near or
late; sortable and filterable. Overdue appears in Home's Your cards.

### S3 · Plan a sprint (#198)

**Wants:** a time box across boards. **Sprints** (left pane) → New: name,
goal, dates. Search or drag cards in from any board. **Start** says how
many, how big, and who has nothing.

### S4 · Work in a sprint

A sprint page with **Board · Flow · Report**. A chip on cards; board filter
"in this sprint". Cards open in the right panel as everywhere.

### S5 · See the flow (#199)

Cards as boxes, "blocks" as arrows; done, ready, in progress, blocked.
Drag between boxes to link; the longest chain is highlighted. The same
actions in a table for keyboard and screen readers. Phone: look and open.
Positions and zoom are remembered like any scroll.

### S6 · Follow progress (#200)

Done by count and size, days left, blocked, ready; a burn-up drawn from
history. Home shows the active sprint.

### S7 · Finish a sprint

**Wants:** to close and carry on. A summary, then for each unfinished card:
**carry over** or **return**. The report is a page you can share.

### S8 · Hand a card to a team (#203)

See W7. Each member is told once; leaving the team removes it from "mine".

### S9 · Checklists (#205)

Add steps inside a card, tick them, assign one; "3/5" on the face. Turn a
step into a card.

### S10 · Templates (#205)

Choose one when creating a board; **Save this board as a template**.

### S11 · Delete and restore (#204)

**Wants:** a way back from a mistake. Delete board, list, team or workspace
moves it to **Trash** for seven days, with "Deleted · Undo". **Workspace →
Settings → Trash**: what, who, when, days left, **Restore**. After that it
is gone, and the confirmation said so. Retire stays for finished work.

### S12 · Workspace overview (later)

Dashboards of progress and stuck work, built from the same history as
Home.
