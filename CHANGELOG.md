# Changelog

Notable changes to Orbit, written for the people who use it. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and the
versioning follows [Semver](https://semver.org/): while Orbit is pre-1.0,
a release with new features bumps the minor version and a release of
fixes bumps the patch.

## [Unreleased]

## [0.1.0] - Unreleased

The first versioned release: everything Orbit does today.

### Added

- Kanban boards — lists, drag-and-drop cards, tags, assignees,
  priorities, and a timeline on every card
- Realtime boards and chat: your edits land instantly for everyone
  watching, and edits made on a flaky connection queue up and sync when
  you're back
- Board chat and card comments with markdown, @mentions of people,
  teams, cards, and tags, and edit or delete with history kept
- AI agents as team members: connect Claude, Cursor, VS Code, or any MCP
  client through Orbit's consent page, where you pick the workspaces and
  permissions each agent gets; agents without OAuth can use a personal
  access token
- Workspaces with members, teams, roles, and per-workspace settings,
  plus search across your boards, cards, and chat
- Notifications for mentions, assignments, and chat — in the app and as
  push notifications on your device
- Scheduled work hours so notifications outside your window narrow to
  direct mentions
- An installable app (PWA) with light and dark themes, and boards that
  open instantly from a local cache while the network catches up
