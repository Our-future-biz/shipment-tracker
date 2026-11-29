import { QUEUE_MAX_AGE_MS } from "./queue";

// What a warehouse hand is told before Sign out on the phone. Signing out loads the login page
// afresh: a write the phone could not keep in its storage (it is held only while the page is open)
// is lost for good, and a stored one waits on the phone, sent only by the user who made it once they
// sign in on it again, until it is too old to send. Pure, so it is tested without React.

export interface SignOutWarning {
  /** "lost": writes held only in memory go with the page; "waits": stored writes stay on the phone. */
  level: "lost" | "waits";
  title: string;
  text: string;
}

const HOURS = QUEUE_MAX_AGE_MS / 3_600_000;

const sendNow = (online: boolean, them: string) => (online ? `Send ${them} now first.` : `There is no connection to send ${them} now: wait until the phone is back online.`);

/**
 * `mine`: the writes on this phone made by the signed-in user (any state); `notSaved`: one of the
 * phone's writes could not be stored. Null: nothing to say, sign out at once.
 */
export function signOutWarning({ mine, notSaved, online }: { mine: number; notSaved: boolean; online: boolean }): SignOutWarning | null {
  if (!notSaved && mine === 0) return null;
  if (notSaved) {
    return {
      level: "lost",
      title: "Writes will be lost",
      text: `This phone could not save some of the writes made on it: they are held only while this page stays open, and signing out loses them for good. ${sendNow(online, "them")}`,
    };
  }
  const one = mine === 1;
  const them = one ? "it" : "them";
  return {
    level: "waits",
    title: `${mine} ${one ? "write" : "writes"} not sent yet`,
    text: `${mine} ${one ? "write" : "writes"} made on this phone ${one ? "waits" : "wait"} to be sent. Only you can send ${them}: signed out, ${one ? "it waits" : "they wait"} until you sign in on this phone again, and after ${HOURS} hours ${one ? "it is" : "they are"} too old to send. ${sendNow(online, them)}`,
  };
}
