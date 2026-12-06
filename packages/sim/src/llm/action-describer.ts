import type { ActionCatalog } from '../actions/action-catalog.js';
import type { ActionDefinition, ConditionSpec } from '../actions/action-types.js';

/** One action as the director sees it. Short keys keep the prompt small. */
export interface ActionSummary {
  readonly id: string;
  readonly title: string;
  readonly description: string;
  /** e.g. "feature:choppable | tile | landmark | none=nearest" */
  readonly target: string;
  readonly seconds: number;
  readonly requires?: readonly string[];
  readonly costs?: Readonly<Record<string, number>>;
  readonly yields: string;
}

/** A JSON Schema document, typed loosely as plain JSON. */
export type JsonSchema = { readonly [key: string]: JsonValue };
export type JsonValue = string | number | boolean | null | readonly JsonValue[] | { readonly [key: string]: JsonValue };

export interface ActionDescription {
  readonly actions: readonly ActionSummary[];
  /** How targets are written, in one paragraph for the system prompt. */
  readonly targetHelp: string;
  /** Schema for the director's reply: `{ "intents": [ { villager, action, target? } ] }`. */
  readonly intentSchema: JsonSchema;
}

export interface DescribeScope {
  readonly villagerIds: readonly string[];
  readonly landmarkIds: readonly string[];
  readonly width: number;
  readonly height: number;
}

/** Turns the catalogue into compact JSON for a model, and a reply schema over what exists right now. */
export class ActionDescriber {
  private readonly catalog: ActionCatalog;

  constructor(catalog: ActionCatalog) {
    this.catalog = catalog;
  }

  describe(scope: DescribeScope): ActionDescription {
    // What the world does unasked (building sites, sheltering) is left out of the orchestrator's list.
    const publicActions = this.catalog.public().filter((a) => a.notForDirector !== true);
    return {
      actions: publicActions.map((a) => this.summarise(a)),
      targetHelp:
        'Target forms: {"landmark":"forest_1"} picks the nearest suitable thing in that place; {"x":12,"y":5} a tile; ' +
        '{"villager":"mia"} another villager; {"feature":"f123"} a specific feature. Omit target where the action allows "none". ' +
        `Map is ${scope.width} x ${scope.height}, x east, y south. A busy villager accepts no intents.`,
      intentSchema: this.schema(publicActions, scope),
    };
  }

  private summarise(a: ActionDefinition): ActionSummary {
    const forms = a.target.accepts.map((k) => {
      if (k === 'feature') return `feature:${a.target.featureTag ?? 'any'}`;
      if (k === 'none') return a.target.whenNone === 'nearest' ? 'none=nearest' : a.target.whenNone === 'random_nearby' ? 'none=random nearby' : 'none';
      return k;
    });
    const requires = this.describeConditions(a.preconditions);
    const summary: ActionSummary = {
      id: a.id,
      title: a.title,
      description: a.description,
      target: forms.join(' | '),
      seconds: Math.round(a.durationMs / 1000),
      yields: a.yields,
      ...(requires.length > 0 ? { requires } : {}),
      ...(Object.keys(a.costs).length > 0 ? { costs: a.costs } : {}),
    };
    return summary;
  }

  private describeConditions(specs: readonly ConditionSpec[]): string[] {
    return specs.map((s) =>
      s.anyOf !== undefined ? this.describeConditions(s.anyOf).join(' or ') : this.catalog.rules.conditions.require(s.check).describe(s.params ?? {}),
    );
  }

  private schema(actions: readonly ActionDefinition[], scope: DescribeScope): JsonSchema {
    const closed = (props: { [key: string]: JsonValue }, required: string[]): JsonSchema => ({
      type: 'object',
      additionalProperties: false,
      required,
      properties: props,
    });
    const targetForms: JsonValue[] = [];
    if (scope.landmarkIds.length > 0) targetForms.push(closed({ landmark: { enum: [...scope.landmarkIds] } }, ['landmark']));
    if (scope.villagerIds.length > 0) targetForms.push(closed({ villager: { enum: [...scope.villagerIds] } }, ['villager']));
    targetForms.push(
      closed(
        {
          x: { type: 'integer', minimum: 0, maximum: scope.width - 1 },
          y: { type: 'integer', minimum: 0, maximum: scope.height - 1 },
        },
        ['x', 'y'],
      ),
    );
    targetForms.push(closed({ feature: { type: 'string', pattern: '^f[0-9]+$' } }, ['feature']));
    return {
      $schema: 'https://json-schema.org/draft/2020-12/schema',
      type: 'object',
      additionalProperties: false,
      required: ['intents'],
      properties: {
        intents: {
          type: 'array',
          maxItems: Math.max(1, scope.villagerIds.length),
          items: closed(
            {
              villager: { enum: [...scope.villagerIds] },
              action: { enum: actions.map((a) => a.id) },
              target: { anyOf: targetForms },
            },
            ['villager', 'action'],
          ),
        },
      },
    };
  }
}
