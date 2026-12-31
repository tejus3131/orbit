// The one menu at the pointer, with an answer for every place in the app.
import PointerMenuHost from '../ui/PointerMenuHost';
import { openForPage } from './page-menu';

export default function AppMenu() {
  return <PointerMenuHost onUnanswered={openForPage} />;
}
