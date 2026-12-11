import type { ClaudeCodeSessions, ExportRead, ExportFiles, FoundSession, FoundSessions, PickedExport } from '../../core/chat-import/chat-import-service.js';
import type { ExportConversation } from '../../core/chat-import/claude-export.js';
import type { ImportedMessage } from '../../core/chat-import/imported-conversation.js';

const HOUR_MS = 60 * 60 * 1000;

interface SampleSession {
  readonly session: FoundSession;
  readonly messages: readonly ImportedMessage[];
}

/** A short made-up exchange ending `hoursAgo` before now, one message every few minutes. */
function exchange(now: number, hoursAgo: number, lines: readonly (readonly ['user' | 'assistant', string])[]): ImportedMessage[] {
  const end = now - hoursAgo * HOUR_MS;
  return lines.map(([role, text], index) => ({ role, text, at: new Date(end - (lines.length - 1 - index) * 4 * 60 * 1000).toISOString() }));
}

function sampleSessions(now: number): SampleSession[] {
  const sessions: { id: string; folder: string; title: string; hoursAgo: number; exists: boolean; lines: [('user' | 'assistant'), string][] }[] = [
    {
      id: '6f1c2a10-3b7e-4c55-9d2e-1a8f0b9c4d21',
      folder: '/home/you/projects/garden-planner',
      title: 'Add a frost warning to the planting calendar',
      hoursAgo: 2,
      exists: true,
      lines: [
        ['user', 'Add a frost warning to the planting calendar.'],
        ['assistant', 'I added a `frostRisk` check to the calendar view. Days below 2 °C now show a snowflake and a short warning.'],
        ['user', 'Can it use the local forecast instead of the monthly average?'],
        ['assistant', 'Yes. It now reads the forecast for the next ten days and falls back to the monthly average when offline.'],
      ],
    },
    {
      id: '0b9d7e44-81a2-4f0c-b3d6-5e2c7a1f9e08',
      folder: '/home/you/projects/recipe-box',
      title: 'Why do the ingredient amounts round to zero?',
      hoursAgo: 30,
      exists: true,
      lines: [
        ['user', 'Why do the ingredient amounts round to zero when I halve a recipe?'],
        ['assistant', 'The scaler rounds to whole units before converting. I changed it to round after converting, to two decimals.'],
      ],
    },
    {
      id: 'c3e85f02-6d19-4a7b-8e40-9f1b2d6c7a35',
      folder: '/home/you/old/website-2019',
      title: 'Move the blog to a static site generator',
      hoursAgo: 24 * 40,
      exists: false,
      lines: [
        ['user', 'Move the blog to a static site generator.'],
        ['assistant', 'I set up the generator and converted the twelve posts. The old comment links now point to the archive page.'],
      ],
    },
  ];
  return sessions.map((sample) => {
    const messages = exchange(now, sample.hoursAgo, sample.lines);
    const name = sample.folder.split('/').at(-1) ?? sample.folder;
    return {
      messages,
      session: {
        sessionId: sample.id,
        projectName: name,
        projectPath: sample.folder,
        title: sample.title,
        lastActiveAt: messages.at(-1)?.at ?? new Date(now).toISOString(),
        messageCount: messages.length,
        partial: false,
        cwd: sample.folder,
        ...(sample.exists ? {} : { ownFolderRefusal: `The folder ${sample.folder} no longer exists, so the session cannot continue there.` }),
      },
    };
  });
}

/** Three made-up Claude Code sessions for the browser preview; nothing is read from disk. */
export class SampleClaudeCodeSessions implements ClaudeCodeSessions {
  private readonly samples: SampleSession[];

  constructor(now: number) {
    this.samples = sampleSessions(now);
  }

  async list(): Promise<FoundSessions> {
    return { ok: true, total: this.samples.length, folder: '/home/you/.claude', sessions: this.samples.map((sample) => sample.session) };
  }

  async read(sessionId: string) {
    const sample = this.samples.find((candidate) => candidate.session.sessionId === sessionId);
    return sample ? { ok: true as const, session: sample.session, messages: sample.messages } : { ok: false as const, reason: 'That session is not in the list.' };
  }

  async prepareResume(): Promise<void> {}
}

/** Two made-up claude.ai conversations for the browser preview, as if the user had picked an export. */
export class SampleExportFiles implements ExportFiles {
  constructor(private readonly now: number) {}

  async pick(): Promise<PickedExport> {
    return { fileName: 'conversations.json', ...this.readExport(), reread: async () => this.readExport() };
  }

  private readExport(): Extract<ExportRead, { ok: true }> {
    const conversations: ExportConversation[] = [
      {
        id: 'sample-conversation-sourdough',
        title: 'Keeping a sourdough starter alive',
        lastActiveAt: new Date(this.now - 5 * HOUR_MS).toISOString(),
        messages: exchange(this.now, 5, [
          ['user', 'How often do I need to feed a sourdough starter kept in the fridge?'],
          ['assistant', 'About once a week. Take it out, discard half, feed it equal weights of flour and water, and let it rise before it goes back.'],
          ['user', 'And if I forget for a month?'],
          ['assistant', 'It usually survives. Pour off the grey liquid and feed it twice a day for two or three days until it doubles reliably again.'],
        ]),
      },
      {
        id: 'sample-conversation-trip',
        title: 'Planning a three-day walk along the coast',
        lastActiveAt: new Date(this.now - 72 * HOUR_MS).toISOString(),
        messages: exchange(this.now, 72, [
          ['user', 'Plan a three-day walk along the coast with places to stay.'],
          ['assistant', 'Day one ends at the harbour inn, day two at the lighthouse hostel, and day three back at the station. Each stage is about 18 km.'],
        ]),
      },
    ];
    return { ok: true, conversations };
  }
}
