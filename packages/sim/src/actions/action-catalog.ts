import { Registry } from '../core/registry.js';
import type { KindRegistries } from '../world/kinds.js';
import type { ActionDefinition, ConditionSpec } from './action-types.js';
import { DEFAULT_ACTIONS } from './default-actions.js';
import { createDefaultRules, type RuleRegistries } from './rules.js';

/**
 * The fixed list of things villagers can do, plus the rules their conditions and effects name.
 * Checks every reference when an action is added, so a typo in data fails at start-up rather
 * than in the middle of a long-running world.
 */
export class ActionCatalog {
  readonly rules: RuleRegistries;
  private readonly actions = new Registry<ActionDefinition>('action');
  private readonly kinds: KindRegistries;

  constructor(kinds: KindRegistries, actions: readonly ActionDefinition[] = DEFAULT_ACTIONS, rules: RuleRegistries = createDefaultRules()) {
    this.kinds = kinds;
    this.rules = rules;
    for (const action of actions) this.add(action);
  }

  add(action: ActionDefinition): void {
    this.checkConditions(action.id, action.preconditions);
    for (const e of action.effects) if (!this.rules.effects.has(e.op)) throw new Error(`Action ${action.id}: unknown effect "${e.op}".`);
    const standRule = action.target.standRule;
    if (standRule !== undefined && !this.rules.places.has(standRule)) throw new Error(`Action ${action.id}: unknown place rule "${standRule}".`);
    const tileRule = action.target.tileRule;
    if (tileRule !== undefined && !this.rules.tiles.has(tileRule)) throw new Error(`Action ${action.id}: unknown tile rule "${tileRule}".`);
    for (const item of Object.keys(action.costs)) if (!this.kinds.items.has(item)) throw new Error(`Action ${action.id}: unknown item "${item}".`);
    for (const e of action.effects) {
      const kind = e.params?.['kind'];
      if (typeof kind === 'string' && !this.kinds.features.has(kind)) throw new Error(`Action ${action.id}: unknown feature kind "${kind}".`);
    }
    // Partner actions must be registered first, so the catalogue never holds a dangling reference.
    if (action.partnerAction !== undefined && !this.actions.has(action.partnerAction)) {
      throw new Error(`Action ${action.id}: partner action "${action.partnerAction}" must be added before it.`);
    }
    this.actions.register(action);
  }

  get(id: string): ActionDefinition | undefined {
    return this.actions.get(id);
  }

  require(id: string): ActionDefinition {
    return this.actions.require(id);
  }

  all(): readonly ActionDefinition[] {
    return this.actions.all();
  }

  /** Actions the director and autonomy may choose. */
  public(): readonly ActionDefinition[] {
    return this.actions.all().filter((a) => a.internal !== true);
  }

  private checkConditions(actionId: string, specs: readonly ConditionSpec[]): void {
    for (const c of specs) {
      if (c.anyOf !== undefined) this.checkConditions(actionId, c.anyOf);
      else if (!this.rules.conditions.has(c.check)) throw new Error(`Action ${actionId}: unknown condition "${c.check}".`);
    }
  }
}
