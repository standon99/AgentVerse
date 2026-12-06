import type { JournalEntry } from '@agent-village/protocol';

/** Content for the browser preview's seeded villagers. None of it is real. */

const MINUTE_MS = 60 * 1000;

type Line = readonly [role: JournalEntry['role'], text: string];

/** The short history of the dormant scenarios. Includes a status entry as older versions stored them. */
export function shortHistory(at: string): JournalEntry[] {
  return [
    { id: 'seed-1', at, role: 'user', text: 'Tidy up the project notes and list what is left to do.' },
    { id: 'seed-2', at, role: 'status', text: 'Reading notes.md' },
    { id: 'seed-3', at, role: 'assistant', text: 'I merged the notes into one file. Three things are left: the README, the tests and the release checklist.' },
  ];
}

const LONG_REPLY = [
  'Here is the plan for the release, step by step.',
  '1. Freeze features. Nothing new goes in after Wednesday; only fixes for problems found while testing.',
  '2. Run the whole test suite on all three platforms. The Windows run is the slowest, so start it first. If anything fails, it gets a ticket and an owner before the end of the day.',
  '3. Write the release notes. Keep them short and in plain words: what changed for people using the app, not for people building it. I drafted a first version in RELEASE.md for you to edit.',
  '4. Build the installers, then install each one on a clean machine and click through the first-run experience. This is where most surprises appear, especially around permissions and file locations.',
  '5. Publish, then watch the crash reports for two days before announcing it widely.',
  'If you like, I can start on step 2 now and report back when the first platform finishes.',
].join('\n\n');

/**
 * A long conversation of a dozen-plus exchanges, with notes and one multi-paragraph reply, so
 * scrolling in the bubble and the chat window can be checked. Old-style status and request
 * entries are mixed in, as a journal from an earlier version would have them, and must not show.
 */
const LONG_SCRIPT: readonly Line[] = [
  ['user', 'Hello Pip! What can you do?'],
  ['assistant', 'Hello! I can read and change files inside my own workspace folder, run commands there when you allow it, and tell you what I did.'],
  ['user', 'Make a file called ideas.md with three ideas for the garden.'],
  ['status', 'Thinking about "Make a file called ideas.md"'],
  ['system', 'Asks permission: Write: ideas.md'],
  ['system', 'Allowed: Write: ideas.md'],
  ['assistant', 'Done. ideas.md lists: a herb spiral by the kitchen door, a rain barrel under the shed gutter, and a strip of wildflowers along the fence.'],
  ['user', 'Nice. Which one is cheapest?'],
  ['assistant', 'The wildflower strip: a packet of seeds and an afternoon of digging. The rain barrel needs a diverter kit, and the herb spiral needs stone.'],
  ['user', 'Add rough prices to the file.'],
  ['status', 'Reading ideas.md'],
  ['system', 'Allowed: Write: ideas.md'],
  ['assistant', 'Added a price line under each idea. All three come to a little under 200 in total.'],
  ['user', 'Delete the old shopping list while you are there.'],
  ['system', 'Denied: Delete: shopping-list.txt (The user declined.)'],
  ['assistant', 'Understood, I left shopping-list.txt alone.'],
  ['user', 'Run the tests please.'],
  ['system', 'Error (provider): The connection dropped while running the command.'],
  ['system', 'The turn failed: The connection dropped while running the command.'],
  ['user', 'Try the tests again.'],
  ['system', 'Allowed: Run: npm test'],
  ['assistant', 'All 42 tests pass now. The earlier failure was the network, not the code.'],
  ['user', 'What should we do before the release?'],
  ['status', 'Thinking'],
  ['status', 'Reading RELEASE.md'],
  ['status', 'Reading package.json'],
  ['assistant', LONG_REPLY],
  ['user', 'Great, start on step 2.'],
  ['system', 'Interrupted.'],
  ['user', 'Sorry, I stopped you by accident. Where were you?'],
  ['assistant', 'No harm done. I had started the Linux run; nothing had finished yet. Say the word and I will begin again.'],
  ['user', 'Leave it for today. Summarise where we are.'],
  ['assistant', 'ideas.md has three garden ideas with prices; the tests pass; the release plan is in RELEASE.md and step 2 (the test runs) is next.'],
];

export function longHistory(now: number): JournalEntry[] {
  const start = now - LONG_SCRIPT.length * 7 * MINUTE_MS - 26 * 60 * MINUTE_MS;
  return LONG_SCRIPT.map(([role, text], index) => ({
    id: `seed-long-${index + 1}`,
    // Spread over yesterday and today, so chat timestamps show both forms.
    at: new Date(start + index * 7 * MINUTE_MS + (index > LONG_SCRIPT.length / 2 ? 24 * 60 * MINUTE_MS : 0)).toISOString(),
    role,
    text,
  }));
}
