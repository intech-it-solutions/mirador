import { signInKeptOpenOnFailure } from "../acp/harnesses.ts";
import { commandShell } from "../command-shell.ts";
import { MASKED_SECRET, type PrintedSecret } from "../terminals.ts";

const TOKEN_LEAD = "sk-ant-oat01-";

/** What `claude setup-token` prints as the long-lived token of the Claude subscription the browser signed in. */
const SETUP_TOKEN = /sk-ant-oat01-[A-Za-z0-9_-]{16,}/g;

const TOKEN_CHARACTER = /[A-Za-z0-9_-]/;

const LEAD_STARTS = Array.from({ length: TOKEN_LEAD.length - 1 }, (_, cut) => TOKEN_LEAD.slice(0, TOKEN_LEAD.length - 1 - cut));

/**
 * What Windows' console puts between two pieces of a token a program writes: a title, and the modes of the cursor's
 * showing (25), focus reports (1004) and Windows' own key reports (9001), the last perhaps cut short by the output's end.
 * None moves the cursor, so the token goes on after it.
 */
const STAYING_SEQUENCE = /\x1b\[\?(?:25|1004|9001)[hl]|\x1b\][02];[^\x07\x1b]*(?:\x07|\x1b\\)|\x1b(?:\[(?:\?\d{0,4})?|\](?:[02](?:;[^\x07\x1b]*\x1b?)?)?)?$/g;

/** The output's text, and the sequences taken out of it, each with the place in the text it came before. */
function withoutStayingSequences(output: string) {
  const sequences: { at: number; sequence: string }[] = [];
  let taken = 0;
  const text = output.replace(STAYING_SEQUENCE, (sequence: string, index: number) => {
    sequences.push({ at: index - taken, sequence });
    taken += sequence.length;
    return "";
  });
  return { text, sequences };
}

/** Where the text's end may begin a token that the output after it goes on with; its length where it can't. */
function unfinishedTokenAt(text: string) {
  let lastWord = text.length;
  while (lastWord > 0 && TOKEN_CHARACTER.test(text[lastWord - 1]!)) lastWord--;
  const reachingTheEnd = text.indexOf(TOKEN_LEAD, lastWord);
  if (reachingTheEnd !== -1) return reachingTheEnd;
  return text.length - (LEAD_STARTS.find((start) => text.endsWith(start))?.length ?? 0);
}

/** The output of `claude setup-token`, each token it prints going to `caught`, whole even where its output cuts it in two. */
export const setupTokenCaught = (caught: (token: string) => void): PrintedSecret => ({
  masked(output, more) {
    const { text, sequences } = withoutStayingSequences(output);
    const heldFrom = more ? unfinishedTokenAt(text) : text.length;
    const shown: string[] = [];
    let textRead = 0;
    let sequencesRead = 0;
    let sequencesLength = 0;
    /** Shows the text up to a place with the sequences in it and before that place, or those alone for a secret there. */
    const readTo = (place: number, secret = false) => {
      for (let next = sequences[sequencesRead]; next && (secret ? next.at < place : next.at <= place); next = sequences[++sequencesRead]) {
        if (!secret) shown.push(text.slice(textRead, next.at));
        shown.push(next.sequence);
        textRead = next.at;
        sequencesLength += next.sequence.length;
      }
      if (!secret) shown.push(text.slice(textRead, place));
      textRead = place;
    };
    for (const { 0: token, index } of text.slice(0, heldFrom).matchAll(SETUP_TOKEN)) {
      caught(token);
      readTo(index);
      shown.push(MASKED_SECRET);
      readTo(index + token.length, true);
    }
    readTo(heldFrom);
    return { shown: shown.join(""), held: output.slice(heldFrom + sequencesLength) };
  },
});

/** Its terminal is at least this wide, so the token it prints stays whole on one line, where it is caught and masked. */
export const SANDBOX_SIGN_IN_COLUMNS = 240;

/** While one runs in the conversation's terminals, asking again shows it. */
export const SANDBOX_SIGN_IN_KEY = "sandbox sign-in";

/** `claude setup-token` of the profile's Claude Code, its tab kept open where it fails. */
export const sandboxSignInCommand = (environment: Record<string, string>) =>
  signInKeptOpenOnFailure([environment.CLAUDE_CODE_EXECUTABLE!, "setup-token"], commandShell(() => "/bin/sh", environment));
