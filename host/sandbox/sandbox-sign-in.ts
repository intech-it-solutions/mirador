import { signInKeptOpenOnFailure } from "../acp/harnesses.ts";
import { commandShell } from "../command-shell.ts";
import { MASKED_SECRET, type PrintedSecret } from "../terminals.ts";

const TOKEN_LEAD = "sk-ant-oat01-";

const TOKEN_CHARACTER = "[A-Za-z0-9_-]";

/**
 * A sequence that leaves the cursor where it is, so what is written after it goes on where what came before it ended: a
 * colour, a mode such as the cursor's showing, or a title. A console may put one inside a token, between two pieces of it.
 */
const STAYING_SEQUENCE = String.raw`(?:\x1b\[(?:[\d;:]*m|\?(?:12|25|1004|2026|9001)[hl])|\x1b\][^\x07\x1b]*(?:\x07|\x1b\\))`;
const STAYING_SEQUENCES = new RegExp(STAYING_SEQUENCE, "g");
/** The start of a sequence that the output after it ends. */
const UNFINISHED_SEQUENCE = String.raw`\x1b(?:\[[\d;:?]*|\][^\x07\x1b]*\x1b?)?`;

const andOn = (next: string, rest = "") => `(?:${STAYING_SEQUENCE}*${next}${rest})`;

/** What `claude setup-token` prints as the long-lived token of the Claude subscription the browser signed in. */
const SETUP_TOKEN = new RegExp(`${[...TOKEN_LEAD].join(`${STAYING_SEQUENCE}*`)}${andOn(TOKEN_CHARACTER)}{16,}`, "g");

/** The start of a token, as much of it as there is, that reaches the output's end. */
const TOKEN_REACHING_THE_END = new RegExp(
  `${[...TOKEN_LEAD].reduceRight((rest, character, at) => (at === 0 ? character + rest : `${andOn(character, rest)}?`), `${andOn(TOKEN_CHARACTER)}*`)}${STAYING_SEQUENCE}*(?:${UNFINISHED_SEQUENCE})?$`,
);

/** Where the output's end may begin a token that the output after it goes on with; its length where it can't. */
const unfinishedTokenAt = (output: string) => TOKEN_REACHING_THE_END.exec(output)?.index ?? output.length;

/** The output of `claude setup-token`, each token it prints going to `caught`, whole even where its output cuts it in two. */
export const setupTokenCaught = (caught: (token: string) => void): PrintedSecret => ({
  masked(output, more) {
    const heldFrom = more ? unfinishedTokenAt(output) : output.length;
    const shown = output.slice(0, heldFrom).replace(SETUP_TOKEN, (printed) => {
      caught(printed.replace(STAYING_SEQUENCES, ""));
      return MASKED_SECRET + (printed.match(STAYING_SEQUENCES) ?? []).join("");
    });
    return { shown, held: output.slice(heldFrom) };
  },
});

/** Its terminal is at least this wide, so the token it prints stays whole on one line, where it is caught and masked. */
export const SANDBOX_SIGN_IN_COLUMNS = 240;

/** While one runs in the conversation's terminals, asking again shows it. */
export const SANDBOX_SIGN_IN_KEY = "sandbox sign-in";

/** `claude setup-token` of the profile's Claude Code, its tab kept open where it fails. */
export const sandboxSignInCommand = (environment: Record<string, string>) =>
  signInKeptOpenOnFailure([environment.CLAUDE_CODE_EXECUTABLE!, "setup-token"], commandShell(() => "/bin/sh", environment));
