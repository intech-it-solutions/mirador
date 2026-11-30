// Not for the repo: copy to tests/ on the fork alone and run it on windows-latest. Fake tokens only.
import { expect, test } from "bun:test";
import { setupTokenCaught } from "../host/sandbox/sandbox-sign-in.ts";

const [first, last] = [`sk-ant-oat01-${"A".repeat(30)}`, `sk-ant-oat01-${"B".repeat(30)}`];
const split = (cut: number, ms: number) =>
  `process.stdout.write("Your token: ${first.slice(0, cut)}"); setTimeout(() => { process.stdout.write("${first.slice(cut)}\\r\\nAnother: ${last}"); process.exit(0); }, ${ms})`;
/** As a full-screen redraw does: up, erase, and the frame again. */
const redrawn = `process.stdout.write("\\x1b[?25lStep 1\\r\\nwaiting\\r\\n"); setTimeout(() => { process.stdout.write("\\x1b[2K\\x1b[1A\\x1b[2K\\x1b[1A\\x1b[2K\\x1b[GYour token:\\r\\n\\r\\n\\x1b[33m${first}\\x1b[39m\\r\\n\\r\\nStore it safely.\\r\\n\\x1b[?25h"); }, 300)`;

for (const [name, script] of Object.entries({ "cut in the body": split(20, 300), "cut in the lead": split(6, 300), "cut late in the body": split(35, 300), "both at once": split(20, 0), redrawn }))
  for (const cols of [80, 240])
    test(`${name}, ${cols} columns`, async () => {
      const started = Date.now();
      const events: [number, string][] = [];
      const caught: string[] = [];
      const secret = setupTokenCaught((token) => caught.push(token));
      const decoder = new TextDecoder();
      let held = "";
      let shown = "";
      const note = (text: string) => events.push([Date.now() - started, text]);
      const child = Bun.spawn([process.execPath, "-e", script], {
        terminal: {
          cols,
          rows: 24,
          data: (_terminal, bytes) => {
            const text = decoder.decode(bytes, { stream: true });
            note(text);
            const masked = secret.masked(held + text, true);
            held = masked.held;
            shown += masked.shown;
          },
        },
      });
      await child.exited;
      note("<exited>");
      await Bun.sleep(1_000);
      shown += secret.masked(held, false).shown;
      console.log(JSON.stringify({ name, cols, events, caught, shown }, null, 1));
      expect(shown).not.toContain("sk-ant-oat01");
      expect(shown).not.toContain("AAAA");
      expect(caught).toContain(first);
    });
