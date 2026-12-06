import type { TrustLevel } from '@agent-village/protocol';
import type { PathResolver } from './path-resolver.js';
import { ShellCommandClassifier } from './shell-classifier.js';
import { ToolDescriber } from './tool-description.js';
import {
  CREDENTIAL_DIR_SUFFIXES,
  CREDENTIAL_EXCEPTIONS,
  CREDENTIAL_FILE_PATTERNS,
  PERMISSION_DIR_SUFFIXES,
  PERMISSION_FILE_SUFFIXES,
  TOOL_RULES,
  type ToolKind,
} from './rules.js';

export type TrustVerdict = 'allow' | 'ask' | 'deny';

export interface ToolCall {
  readonly toolName: string;
  readonly input: Readonly<Record<string, unknown>>;
}

export interface TrustContext {
  readonly workspaceDir: string;
  readonly trust: TrustLevel;
  /** Denied at every trust level, reads included: the runtime's data and Claude Code's own config. */
  readonly protectedDirs: readonly string[];
  /**
   * The host app's own data folders. Protected like the above, except that a villager may use
   * its own workspace when that workspace lies inside one of them.
   */
  readonly appDataDirs?: readonly string[];
}

export interface TrustJudgement {
  readonly verdict: TrustVerdict;
  /** One line a person reads at a glance, for example "Run: npm test". */
  readonly summary: string;
  /** Progressive form for status lines, for example "Running: npm test". */
  readonly activity: string;
  readonly detail?: string;
  readonly risk: 'safe' | 'risky';
  /** Why the call is risky or denied. Empty for routine calls. */
  readonly reasons: readonly string[];
}

/** What the policy learned about a call before applying the trust level. */
interface CallFacts {
  readonly kind: ToolKind | 'unknown';
  readonly outsideWorkspace: boolean;
  readonly denyReasons: string[];
  readonly riskReasons: string[];
}

/**
 * Decides whether a tool call runs, asks the user, or is refused. Pure: no I/O, no clock, no
 * provider types, so the same rules apply to every provider and can be tested exhaustively.
 *
 * Order: hard denies first (protected directories, permission and hook tampering), then the trust
 * level. The workspace boundary asks at every level, including free rein.
 */
export class TrustPolicy {
  private readonly shell: ShellCommandClassifier;
  private readonly describer: ToolDescriber;

  constructor(private readonly paths: PathResolver) {
    this.shell = new ShellCommandClassifier(paths.flavor);
    this.describer = new ToolDescriber(paths);
  }

  judge(call: ToolCall, context: TrustContext): TrustJudgement {
    const description = this.describer.describe(call.toolName, call.input, context.workspaceDir);
    const facts = this.facts(call, context);
    const base = { summary: description.summary, activity: description.activity, detail: description.detail };

    if (facts.denyReasons.length > 0) {
      return { ...base, verdict: 'deny', risk: 'risky', reasons: dedupe(facts.denyReasons) };
    }
    const risky = facts.riskReasons.length > 0;
    return {
      ...base,
      verdict: decide(context.trust, facts.kind, risky, facts.outsideWorkspace),
      risk: risky ? 'risky' : 'safe',
      reasons: dedupe(facts.riskReasons),
    };
  }

  private facts(call: ToolCall, context: TrustContext): CallFacts {
    if (call.toolName.startsWith('mcp__')) {
      return { kind: 'unknown', outsideWorkspace: false, denyReasons: [], riskReasons: ['uses an MCP tool'] };
    }
    const rule = TOOL_RULES[call.toolName];
    if (rule === undefined) {
      return { kind: 'unknown', outsideWorkspace: false, denyReasons: [], riskReasons: ['uses an unrecognised tool'] };
    }

    const denyReasons: string[] = [];
    const riskReasons: string[] = [];
    let outsideWorkspace = false;

    const examine = (raw: string, writes: boolean, confirmedWrite = writes): void => {
      const abs = this.paths.resolve(raw, context.workspaceDir);
      // A workspace may be carved out of an app data folder (the app keeps villager workspaces
      // inside its own data folder). The exemption only applies in that direction: an app data
      // folder that sits inside a workspace stays protected.
      const insideOwnWorkspace = this.paths.isInside(abs, context.workspaceDir);
      const inAppData = (context.appDataDirs ?? []).some(
        (dir) =>
          this.paths.isInside(abs, dir) && !(insideOwnWorkspace && this.paths.isInside(context.workspaceDir, dir)),
      );
      if (inAppData || context.protectedDirs.some((dir) => this.paths.isInside(abs, dir))) {
        denyReasons.push('touches a protected directory');
      }
      if (confirmedWrite && this.isPermissionFile(abs)) {
        denyReasons.push('would change permission settings or hooks');
      }
      if (!this.paths.isInside(abs, context.workspaceDir)) {
        outsideWorkspace = true;
        riskReasons.push(writes ? 'changes files outside the workspace' : 'reaches outside the workspace');
      }
      if (this.isCredentialFile(abs)) riskReasons.push('touches a credential-like file');
    };

    const writes = rule.kind === 'write';
    let sawPath = false;
    for (const key of rule.pathKeys ?? []) {
      const v = call.input[key];
      if (typeof v === 'string' && v.length > 0) {
        sawPath = true;
        examine(v, writes);
      }
    }
    for (const key of rule.globKeys ?? []) {
      const v = call.input[key];
      if (typeof v === 'string' && v.length > 0) {
        const prefix = globPrefix(v);
        // Only a glob that starts at an absolute or parent path can escape; "src/**" cannot.
        if (prefix !== '' && (this.paths.isAbsolute(prefix) || prefix.startsWith('..') || prefix.startsWith('~'))) {
          examine(prefix, false);
        }
      }
    }
    if (!sawPath && rule.pathKeys !== undefined && rule.defaultsToWorkspace !== true) {
      // A file tool with no path is malformed; let the user see it rather than guess.
      riskReasons.push('names no file');
    }

    if (rule.commandKey !== undefined) {
      const command = call.input[rule.commandKey];
      const text = typeof command === 'string' ? command : '';
      const c = this.shell.classify(text);
      if (c.tampering) denyReasons.push('would change permission settings or hooks');
      if (!c.readOnly) riskReasons.push(...(c.reasons.length > 0 ? c.reasons : ['runs a command that is not on the read-only list']));
      else riskReasons.push(...c.reasons);
      for (const mention of c.paths) {
        // A non-read-only command that mentions a hook or settings file may well write it.
        examine(mention.raw, mention.written, mention.written || !c.readOnly);
      }
      if (call.input['run_in_background'] === true) riskReasons.push('starts a background process');
    }

    return { kind: rule.kind, outsideWorkspace, denyReasons, riskReasons };
  }

  private isPermissionFile(abs: string): boolean {
    const segs = this.paths.segments(abs);
    if (PERMISSION_FILE_SUFFIXES.some((suffix) => endsWith(segs, suffix))) return true;
    // Anything inside a hooks directory, at any depth.
    return PERMISSION_DIR_SUFFIXES.some((dir) => containsRun(segs.slice(0, -1), dir) || endsWith(segs, dir));
  }

  private isCredentialFile(abs: string): boolean {
    const segs = this.paths.segments(abs).map((s) => s.toLowerCase());
    const base = segs[segs.length - 1] ?? '';
    if (CREDENTIAL_EXCEPTIONS.some((p) => p.test(base))) return false;
    if (CREDENTIAL_FILE_PATTERNS.some((p) => p.test(base))) return true;
    return CREDENTIAL_DIR_SUFFIXES.some((dir) => containsRun(segs, dir.split('/')));
  }
}

/**
 * The trust levels as a table:
 * - ask-always: reads inside the workspace and agent bookkeeping run; everything else asks.
 * - ask-risky: routine work inside the workspace runs; anything risky asks.
 * - free-rein: everything runs except work outside the workspace, which asks.
 */
function decide(trust: TrustLevel, kind: ToolKind | 'unknown', risky: boolean, outside: boolean): TrustVerdict {
  switch (trust) {
    case 'free-rein':
      return outside ? 'ask' : 'allow';
    case 'ask-risky':
      return risky ? 'ask' : 'allow';
    case 'ask-always':
      return (kind === 'read' || kind === 'internal') && !risky ? 'allow' : 'ask';
  }
}

/** The fixed directory part of a glob: "C:/x/**\/*.ts" gives "C:/x". */
function globPrefix(glob: string): string {
  const firstMagic = glob.search(/[*?[{]/);
  const fixed = firstMagic === -1 ? glob : glob.slice(0, firstMagic);
  const cut = Math.max(fixed.lastIndexOf('/'), fixed.lastIndexOf('\\'));
  if (firstMagic === -1) return fixed;
  return cut <= 0 ? (cut === 0 ? fixed.slice(0, 1) : '') : fixed.slice(0, cut);
}

function endsWith(segs: readonly string[], suffix: readonly string[]): boolean {
  if (suffix.length > segs.length) return false;
  const tail = segs.slice(segs.length - suffix.length).map((s) => s.toLowerCase());
  return suffix.every((s, i) => s === tail[i]);
}

function containsRun(segs: readonly string[], run: readonly string[]): boolean {
  const lower = segs.map((s) => s.toLowerCase());
  for (let i = 0; i + run.length <= lower.length; i++) {
    if (run.every((s, j) => lower[i + j] === s)) return true;
  }
  return false;
}

function dedupe(items: readonly string[]): string[] {
  return [...new Set(items)];
}
