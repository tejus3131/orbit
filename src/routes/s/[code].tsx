// `/s/:code`: a shared link. A good one is expanded to its address before this
// page renders (src/lib/nav/addresses.ts), so reaching it means the code is
// not one of ours.
import { StatusPage } from '../../components/StatusPage';

export default function SharedLinkInvalid() {
  return <StatusPage variant="404" message="This shared link isn't valid. Ask for a new one." />;
}
