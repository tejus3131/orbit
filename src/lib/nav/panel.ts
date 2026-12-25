// What the right panel holds lives in the address (ADR-0036), so back,
// refresh and a shared link keep it. `on` names the panel's board when it is
// not the board in the middle.
import { currentEntry } from './history';

const PARAMS = ['card', 'tab', 'chat', 'settings', 'needs', 'on', 'comment', 'event'] as const;

export type Panel = {
  boardId: string;
  card: string | null;
  chat: string | null;
  settings: boolean;
  /** The cards that wait for a person. */
  needs: boolean;
};

/** The board a page IS: `/w/:ws/b/:board`, or the entry `/b/:board`. */
export const boardIn = (pathname: string) =>
  pathname.match(/^\/(?:w\/[^/]+\/)?b\/([^/]+)\/?$/)?.[1] ?? null;

export function panelOf(pathname: string, search: string): Panel | null {
  const params = new URLSearchParams(search);
  const card = params.get('card') || null;
  const chat = params.get('chat') || null;
  const settings = !!params.get('settings');
  const needs = params.get('needs') === 'you';
  const boardId = params.get('on') || boardIn(pathname);
  if (!boardId || (!card && !chat && !settings && !needs)) return null;
  return { boardId, card, chat, settings, needs };
}

function build(pathname: string, params: URLSearchParams): string {
  const query = params.toString();
  return query ? `${pathname}?${query}` : pathname;
}

export function withoutPanel(pathname: string, search: string): string {
  const params = new URLSearchParams(search);
  for (const name of PARAMS) params.delete(name);
  return build(pathname, params);
}

/** This address with `open` in the panel, instead of whatever it held. */
export function withPanel(
  pathname: string,
  search: string,
  boardId: string,
  open: { card?: string; chat?: string; settings?: boolean; needs?: boolean },
): string {
  const [path = pathname, query = ''] = withoutPanel(pathname, search).split('?');
  const params = new URLSearchParams(query);
  // The tab belongs to the card: it stays while the same card stays open.
  const tab = new URLSearchParams(search).get('tab');
  if (tab && open.card === new URLSearchParams(search).get('card')) params.set('tab', tab);
  if (open.card) params.set('card', open.card);
  if (open.chat) params.set('chat', open.chat);
  if (open.settings) params.set('settings', '1');
  if (open.needs) params.set('needs', 'you');
  if (boardId !== boardIn(path)) params.set('on', boardId);
  return build(path, params);
}

/** Going to `href` keeps the open panel beside the new page. */
export function carryPanel(href: string, pathname: string, search: string): string {
  const panel = panelOf(pathname, search);
  if (!panel) return href;
  const url = new URL(href, 'https://orbit.internal');
  if (panelOf(url.pathname, url.search)) return href;
  return withPanel(url.pathname, url.search, panel.boardId, {
    card: panel.card ?? undefined,
    chat: panel.chat ?? undefined,
    settings: panel.settings,
    needs: panel.needs,
  });
}

/** Close the panel: go back when the step before is this view without it. */
export function closePanel(
  pathname: string,
  search: string,
  navigate: (href: string) => void,
): void {
  const target = withoutPanel(pathname, search);
  if (currentEntry()?.orbPrev === target) window.history.back();
  else navigate(target);
}
