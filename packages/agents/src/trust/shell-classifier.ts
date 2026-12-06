import type { PathFlavor } from './path-resolver.js';
import {
  COMMAND_RISK_RULES,
  GIT_READ_ONLY_SUBCOMMANDS,
  PERMISSION_TAMPERING_PATTERNS,
  RAW_COMMAND_RISK_RULES,
  READ_ONLY_COMMANDS,
  READ_ONLY_EXCEPTIONS,
  VERSION_QUERY_ARGS,
  VERSION_QUERY_COMMANDS,
} from './rules.js';

export interface CommandPathMention {
  readonly raw: string;
  /** True when the command certainly writes there (an output redirection). */
  readonly written: boolean;
}

export interface CommandClassification {
  /** Every part of the command is on the read-only allow list. */
  readonly readOnly: boolean;
  /** Why the command is risky, beyond not being read-only. Empty for plain unknown commands. */
  readonly reasons: readonly string[];
  /** Words that may name files, for containment and protected-path checks. */
  readonly paths: readonly CommandPathMention[];
  /** The command tries to change permission settings or hooks. */
  readonly tampering: boolean;
}

interface Segment {
  readonly words: string[];
  background: boolean;
}

interface ParsedCommand {
  readonly segments: Segment[];
  readonly outputTargets: string[];
  readonly inputTargets: string[];
}

const NULL_DEVICES = new Set(['/dev/null', 'nul', '$null', 'nul:']);
const ELEVATION_WRAPPERS = new Set(['sudo', 'doas', 'gsudo']);
const TRANSPARENT_WRAPPERS = new Set(['time', 'nice', 'command', 'builtin']);

/**
 * Heuristic classification of a shell command line (POSIX shells, Git Bash, cmd and PowerShell
 * share enough surface syntax for this). It never tries to prove a command safe: anything it does
 * not recognise is "not read-only", and the caller treats that as risky.
 */
export class ShellCommandClassifier {
  constructor(private readonly flavor: PathFlavor) {}

  classify(command: string): CommandClassification {
    const parsed = parse(command);
    const reasons = new Set<string>();
    let readOnly = true;

    for (const segment of parsed.segments) {
      const analysis = this.analyseSegment(segment.words);
      if (!analysis.readOnly) readOnly = false;
      for (const r of analysis.reasons) reasons.add(r);
      if (segment.background) {
        readOnly = false;
        reasons.add('starts a background process');
      }
    }

    const realOutputs = parsed.outputTargets.filter((t) => !NULL_DEVICES.has(t.toLowerCase()));
    if (realOutputs.length > 0) {
      readOnly = false;
      reasons.add('writes files through redirection');
    }

    for (const rule of RAW_COMMAND_RISK_RULES) {
      if (rule.pattern.test(command)) {
        readOnly = false;
        reasons.add(rule.reason);
      }
    }

    const paths: CommandPathMention[] = [
      ...realOutputs.map((raw) => ({ raw, written: true })),
      ...parsed.inputTargets.map((raw) => ({ raw, written: false })),
    ];
    for (const segment of parsed.segments) {
      segment.words.forEach((word, index) => {
        const candidate = this.pathCandidate(word, index === 0);
        if (candidate !== undefined) paths.push({ raw: candidate, written: false });
      });
    }

    return {
      readOnly,
      reasons: [...reasons],
      paths,
      tampering: PERMISSION_TAMPERING_PATTERNS.some((p) => p.test(command)),
    };
  }

  private analyseSegment(rawWords: readonly string[]): { readOnly: boolean; reasons: string[] } {
    const reasons: string[] = [];
    let words = rawWords.slice(firstNonAssignment(rawWords));
    if (words.length === 0) return { readOnly: true, reasons };

    // Peel wrappers so `sudo rm -rf x` is judged as `rm -rf x` plus elevation.
    let readOnly = true;
    while (words.length > 0) {
      const name = programName(words[0] ?? '');
      if (ELEVATION_WRAPPERS.has(name)) {
        reasons.push('requests elevated privileges');
        readOnly = false;
      } else if (!TRANSPARENT_WRAPPERS.has(name)) {
        break;
      }
      words = words.slice(1);
      // Drop the wrapper's own options (sudo -u x is not handled; it only makes us stricter).
      while ((words[0] ?? '').startsWith('-')) words = words.slice(1);
    }
    const program = programName(words[0] ?? '');
    const args = words.slice(1);
    const argText = args.join(' ');

    for (const rule of COMMAND_RISK_RULES) {
      if (rule.commands.has(program) && (rule.args === undefined || rule.args.test(argText))) {
        reasons.push(rule.reason);
      }
    }

    return { readOnly: readOnly && isReadOnly(program, args), reasons };
  }

  /** The part of a word that may be a path, or undefined for options, URLs and plain words like `test`. */
  private pathCandidate(word: string, isProgram: boolean): string | undefined {
    let w = word;
    const assigned = /^-{1,2}[\w-]+[=:](.+)$/.exec(w);
    if (assigned?.[1] !== undefined) w = assigned[1];
    else if (w.startsWith('-')) return undefined;
    if (w.length === 0 || w.includes('://')) return undefined;
    // cmd.exe switches such as /s or /q look like POSIX root paths.
    if (this.flavor === 'win32' && /^\/[a-z?]{1,3}$/i.test(w)) return undefined;
    // Programs are only interesting when invoked by path (./run.sh, C:\tools\x.exe).
    if (isProgram && !/[\\/]/.test(w)) return undefined;
    return w;
  }
}

function isReadOnly(program: string, args: readonly string[]): boolean {
  if (program === '') return true;
  if (VERSION_QUERY_COMMANDS.has(program) && args.length === 1 && VERSION_QUERY_ARGS.has(args[0] ?? '')) {
    return true;
  }
  if (program === 'git') return isReadOnlyGit(args);
  if (!READ_ONLY_COMMANDS.has(program)) return false;
  const exceptions = READ_ONLY_EXCEPTIONS[program] ?? [];
  return !args.some((a) => exceptions.some((e) => e.test(a)));
}

function isReadOnlyGit(args: readonly string[]): boolean {
  let i = 0;
  // Global options before the subcommand; -C and -c take a value.
  while (i < args.length && (args[i] ?? '').startsWith('-')) {
    const opt = args[i];
    i += opt === '-C' || opt === '-c' ? 2 : 1;
  }
  const sub = args[i];
  if (sub === undefined) return true;
  const exceptions = GIT_READ_ONLY_SUBCOMMANDS[sub];
  if (exceptions === undefined) return false;
  return !args.slice(i + 1).some((a) => exceptions.some((e) => e.test(a)));
}

function programName(word: string): string {
  const base = word.split(/[\\/]/).pop() ?? '';
  return base.toLowerCase().replace(/\.(exe|cmd|bat|com|ps1)$/, '');
}

function isAssignment(word: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*=/.test(word);
}

function firstNonAssignment(words: readonly string[]): number {
  const i = words.findIndex((w) => !isAssignment(w));
  return i === -1 ? words.length : i;
}

/** A small tokenizer: quotes, command separators, pipes, background `&` and redirections. */
function parse(command: string): ParsedCommand {
  const segments: Segment[] = [];
  const outputTargets: string[] = [];
  const inputTargets: string[] = [];
  let words: string[] = [];
  let current = '';
  let inWord = false;
  let quote: string | null = null;
  let pendingRedirect: 'out' | 'in' | null = null;

  const flushWord = (): void => {
    if (!inWord) return;
    if (pendingRedirect === 'out') outputTargets.push(current);
    else if (pendingRedirect === 'in') inputTargets.push(current);
    else words.push(current);
    pendingRedirect = null;
    current = '';
    inWord = false;
  };
  const endSegment = (background: boolean): void => {
    flushWord();
    if (words.length > 0 || background) segments.push({ words, background });
    words = [];
  };

  for (let i = 0; i < command.length; i++) {
    const c = command[i] ?? '';
    const next = command[i + 1];
    if (quote !== null) {
      if (c === quote) quote = null;
      else current += c;
      continue;
    }
    if (c === '"' || c === "'") {
      quote = c;
      inWord = true;
    } else if (c === '\n' || c === ';') {
      endSegment(false);
    } else if (/\s/.test(c)) {
      flushWord();
    } else if (c === '&' && next === '&') {
      endSegment(false);
      i++;
    } else if (c === '&' && next === '>') {
      flushWord();
      pendingRedirect = 'out';
      i += command[i + 2] === '>' ? 2 : 1;
    } else if (c === '&') {
      endSegment(true);
    } else if (c === '|') {
      endSegment(false);
      if (next === '|') i++;
    } else if (c === '>' || c === '<') {
      if (/^\d+$/.test(current)) {
        current = '';
        inWord = false;
      }
      flushWord();
      if (next === c) i++;
      if (command[i + 1] === '&') {
        // File-descriptor duplication such as 2>&1 writes no file.
        i++;
        while (/[\d-]/.test(command[i + 1] ?? '')) i++;
        continue;
      }
      pendingRedirect = c === '>' ? 'out' : 'in';
    } else {
      current += c;
      inWord = true;
    }
  }
  endSegment(false);
  // A dangling redirection with no target still means "writes somewhere".
  if (pendingRedirect === 'out') outputTargets.push('');
  return { segments, outputTargets, inputTargets };
}
