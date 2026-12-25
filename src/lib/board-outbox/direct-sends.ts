// Board writes that are sent once, now, and never queued for later: a claim
// released an hour late could end somebody else's. The route hands these to
// the engine as an op's send (L3), so no component calls the server itself.
import {
  addComment,
  answerQuestion,
  getNotes,
  markCard,
  moveList,
  setNotes,
  type NotesSubject,
} from '../boards';
import type { CardMark } from '../card-links';
import type { ListPlace } from '../list-layout';

export const sendCardMark = (cardId: string, change: CardMark) => () =>
  'answer' in change
    ? answerQuestion(cardId, change.answer.questionId, change.answer.text)
    : 'reply' in change
      ? // A person's comment is what clears "needs you" (0158).
        addComment(cardId, change.reply)
      : markCard(cardId, change);

export const sendListPlace = (listId: string, place: ListPlace, columnId: string) => () =>
  moveList(listId, place, columnId);

/** Notes are read when opened and written with the version that was read. */
export const loadNotes = (subject: NotesSubject) => getNotes(subject);
export const saveNotes = (subject: NotesSubject, text: string, version: number) =>
  setNotes(subject, text, version);
