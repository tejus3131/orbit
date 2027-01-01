// What a chosen line of the pointer's menu is called in the counts.

/** The lines of a menu that read the same for everyone. Any other may hold a
 *  name somebody wrote, and is sent as "other". */
const MENU_ITEMS = new Set([
  'Reply',
  'Copy',
  'Copy link',
  'Copy text',
  'Copy email address',
  'Edit',
  'Delete',
  'Open',
  'Open in a new tab',
  'Open file in a new tab',
  'Download',
  'Move to',
  'Assign',
  'Priority',
  'Finish card',
  'New card',
  'Move up',
  'Move down',
  'Move left',
  'Move right',
  'Mark as read',
  'Join channel',
  'Back',
  'Forward',
  'Reload',
]);
export const menuItemName = (label: string): string => (MENU_ITEMS.has(label) ? label : 'other');
