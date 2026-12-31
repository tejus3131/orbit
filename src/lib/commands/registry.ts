// One registry of actions (ADR-0036): the palette lists them, the shortcuts
// run them and the shortcut sheet prints them. A screen adds its own while it
// is mounted.
export type CommandGroup = 'Go to' | 'Do' | 'Create' | 'You' | 'Help';

export type Command = {
  id: string;
  group: CommandGroup;
  title: string;
  /** 'mod+k', '/', or a sequence such as 'g h'. */
  keys?: string;
  /** Why it cannot run now. Listed, disabled, with this. */
  disabled?: string;
  /** Acts on the page in view: a right-click on it offers this too. */
  onPage?: true;
  run: () => void;
};

const sources = new Set<() => Command[]>();

export function provideCommands(source: () => Command[]): () => void {
  sources.add(source);
  return () => sources.delete(source);
}

export function allCommands(): Command[] {
  const byId = new Map<string, Command>();
  for (const source of sources) for (const command of source()) byId.set(command.id, command);
  return [...byId.values()];
}

/** Every word of the query must appear in the title. */
export function matching(commands: readonly Command[], query: string): Command[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  return commands.filter((command) => {
    const title = `${command.group} ${command.title}`.toLowerCase();
    return words.every((word) => title.includes(word));
  });
}
