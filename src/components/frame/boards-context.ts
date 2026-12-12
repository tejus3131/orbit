// The one boards source of the app, owned by the frame (it never remounts):
// the left pane, Home and the workspace overview read the same engine. Browser
// only, so it is null until the frame has mounted.
import { createContext, useContext } from 'solid-js';

import type { DashboardSync } from '../dashboard/dashboard-sync';

export const BoardsContext = createContext<() => DashboardSync | null>(() => null);

export const useBoards = () => useContext(BoardsContext);
