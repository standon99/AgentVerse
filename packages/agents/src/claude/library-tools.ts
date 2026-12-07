import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance, type SdkMcpToolDefinition } from '@anthropic-ai/claude-agent-sdk';
import type { AgentLibraryAccess, LibraryAddResult, LibraryFact, VillagerId } from '@agentverse/protocol';
// The Agent SDK's own peer dependency, installed with it; its tool schemas are written in zod.
import { z } from 'zod';

/** The in-process MCP server the library tools are offered through. */
export const LIBRARY_SERVER = 'village_library';
/** The tools' names as Claude Code calls them (`mcp__<server>__<tool>`). */
export const LIBRARY_ADD_TOOL = `mcp__${LIBRARY_SERVER}__library_add_fact`;
export const LIBRARY_SEARCH_TOOL = `mcp__${LIBRARY_SERVER}__library_search`;
export const LIBRARY_TOOLS: readonly string[] = [LIBRARY_ADD_TOOL, LIBRARY_SEARCH_TOOL];

/** Appended to the system prompt while the tools are offered: when to use them, in two sentences. */
export const LIBRARY_SYSTEM_PROMPT =
  'You share the village library with other villagers: at the start of each turn you are given its facts, and you can add one with library_add_fact or look one up with library_search. ' +
  'Add a fact when you learn something other villagers would need (a decision, where something is, how the user likes things done), and never add secrets, keys, passwords or personal data.';

/** The library tools touch only the library, so they never ask the user. */
export function isLibraryTool(toolName: string): boolean {
  return LIBRARY_TOOLS.includes(toolName);
}

/** The activity line a library tool call shows in the village. */
export function libraryActivity(toolName: string): string | undefined {
  if (toolName === LIBRARY_ADD_TOOL) return 'Writing in the village library';
  if (toolName === LIBRARY_SEARCH_TOOL) return 'Looking something up in the village library';
  return undefined;
}

/** The short plain answer an agent gets for an add. */
export function addResultText(result: LibraryAddResult): string {
  switch (result.status) {
    case 'added':
      return 'Added.';
    case 'duplicate':
      return 'Already in the library.';
    case 'refused':
      return result.reason;
  }
}

/** Matches as lines, newest first, or a line saying there are none. */
export function searchResultText(matches: readonly LibraryFact[]): string {
  if (matches.length === 0) return 'No facts in the library match.';
  return matches.map((fact) => `- ${fact.text} (${fact.authorName}, ${fact.createdAt.slice(0, 10)})`).join('\n');
}

const reply = (text: string): { content: { type: 'text'; text: string }[] } => ({ content: [{ type: 'text', text }] });

/** The two tools, each checking again at call time that this villager may still use the library. */
export function libraryToolDefinitions(library: AgentLibraryAccess, villagerId: VillagerId): SdkMcpToolDefinition<any>[] {
  const closed = 'The library is not available to you now.';
  return [
    tool(
      'library_add_fact',
      'Adds one short fact (one paragraph, at most 400 characters) to the village library, which other villagers read. Never secrets, keys, passwords or personal data.',
      { text: z.string().describe('The fact, in one short paragraph.') },
      async ({ text }) => reply(library.enabledFor(villagerId) ? addResultText(library.add(villagerId, text)) : closed),
    ),
    tool(
      'library_search',
      'Searches the village library for facts holding every word of the query, newest first.',
      { query: z.string().describe('Words to look for.') },
      async ({ query }) => reply(library.enabledFor(villagerId) ? searchResultText(library.search(query)) : closed),
    ),
  ];
}

/** The in-process MCP server carrying the library tools for one villager. */
export function libraryServer(library: AgentLibraryAccess, villagerId: VillagerId): McpSdkServerConfigWithInstance {
  return createSdkMcpServer({ name: LIBRARY_SERVER, version: '1.0.0', tools: libraryToolDefinitions(library, villagerId), alwaysLoad: true });
}
