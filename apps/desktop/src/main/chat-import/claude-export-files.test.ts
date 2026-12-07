import { join, resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NOT_AN_EXPORT } from '../../core/chat-import/claude-export.js';
import { ClaudeExportFiles, MAX_EXPORT_BYTES } from './claude-export-files.js';

const CONFIG = resolve('/fake-home/.claude');
const EXPORT = JSON.stringify([{ uuid: 'c1', name: 'Hello', created_at: '2026-01-01T00:00:00Z', chat_messages: [{ sender: 'human', text: 'Hi', created_at: '2026-01-01T00:00:00Z' }] }]);

function files(chosen: string | undefined, text = EXPORT, size = text.length) {
  const read: string[] = [];
  const picker = new ClaudeExportFiles({
    choose: async () => chosen,
    refuseInside: [CONFIG],
    realpath: async (path) => path,
    size: async () => size,
    read: async (path) => {
      read.push(path);
      return text;
    },
  });
  return { picker, read };
}

describe('choosing a claude.ai export', () => {
  it('reads the chosen conversations.json', async () => {
    const { picker } = files(resolve('/downloads/export/conversations.json'));
    expect(await picker.pick()).toMatchObject({ ok: true, fileName: 'conversations.json', conversations: [{ id: 'c1', title: 'Hello' }] });
  });

  it('says so when the dialog is cancelled', async () => {
    expect(await files(undefined).picker.pick()).toEqual({ ok: false, cancelled: true });
  });

  it('asks for the zip to be extracted first, without reading it', async () => {
    const { picker, read } = files(resolve('/downloads/data-2026.ZIP'));
    expect(await picker.pick()).toEqual({ ok: false, reason: expect.stringContaining('Extract it first') });
    expect(read).toEqual([]);
  });

  it('refuses a file over 200 MB without reading it', async () => {
    const { picker, read } = files(resolve('/downloads/conversations.json'), EXPORT, MAX_EXPORT_BYTES + 1);
    expect(await picker.pick()).toEqual({ ok: false, reason: expect.stringContaining('larger than 200 MB') });
    expect(read).toEqual([]);
  });

  it('refuses a file inside the Claude Code folder without reading it', async () => {
    const { picker, read } = files(join(CONFIG, '.credentials.json'));
    expect(await picker.pick()).toEqual({ ok: false, reason: expect.stringContaining('Claude Code folder') });
    expect(read).toEqual([]);
  });

  it('says plainly when the file is not an export', async () => {
    expect(await files(resolve('/downloads/notes.json'), '{"hello": 1}').picker.pick()).toEqual({ ok: false, reason: NOT_AN_EXPORT });
  });
});
