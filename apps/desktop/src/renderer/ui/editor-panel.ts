import type { BuildMode, PlaceableInfo, PlacementMode } from '@agent-village/protocol';
import { formatAdvice, groupEntries, formatCost, formatFootprint } from '../editor/editor-format.js';
import type { EditorController, EditorSnapshot, EditorTool } from '../editor/editor-controller.js';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import { button, el } from './dom.js';
import type { PaletteArt } from './palette-art.js';
import { SidePanel } from './side-panel.js';

const TOOLS: readonly { readonly id: EditorTool; readonly label: string; readonly hint: string }[] = [
  { id: 'select', label: 'Select', hint: 'Select and move: drag a tree, rock or building to move it' },
  { id: 'place', label: 'Place', hint: 'Place: choose something from the palette first' },
  { id: 'erase', label: 'Erase', hint: 'Erase: click something to remove it' },
];

const SHAPE_LABELS: Readonly<Record<PlacementMode, string>> = { single: 'One', water: 'On water', line: 'Line', rectangle: 'Area', perimeter: 'Ring' };

const BUILD_CHOICES: readonly { readonly id: BuildMode; readonly label: string; readonly hint: string }[] = [
  { id: 'instantly', label: 'Build instantly', hint: 'It appears at once' },
  { id: 'by-villagers', label: 'Have villagers build it', hint: 'It becomes a construction site that villagers supply and build' },
];

/** The shortcut for undo as the platform writes it. */
function undoKey(): string {
  return /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z';
}

/**
 * The map editor pane: tools, how things are built, a status line that says what the tool will do
 * here, the palette of everything that can be placed, and undo. It slides in like the other
 * panels and leaves the map visible beside it. It only shows what the controller says and sends
 * its choices as commands.
 */
export class EditorPanel {
  private readonly panel: SidePanel;
  private readonly toolButtons = new Map<EditorTool, HTMLButtonElement>();
  private readonly buildButtons = new Map<BuildMode, HTMLButtonElement>();
  private readonly shapeRow: HTMLDivElement;
  private readonly shapeButtons: HTMLDivElement;
  private readonly status: HTMLParagraphElement;
  private readonly statusText: HTMLSpanElement;
  private readonly advice: HTMLSpanElement;
  private readonly adviceText: HTMLSpanElement;
  private readonly palette: HTMLDivElement;
  private readonly tiles = new Map<string, HTMLButtonElement>();
  private readonly undoButton: HTMLButtonElement;
  private readonly finishButton: HTMLButtonElement;
  private paletteFor: readonly PlaceableInfo[] | undefined;
  private shapeFor: string | undefined;

  constructor(
    layer: HTMLElement,
    private readonly editor: EditorController,
    private readonly icons: PaletteArt,
    private readonly commands: CommandRegistry<VillageCommands>,
  ) {
    this.panel = new SidePanel(layer, 'editor-panel');
    this.panel.setTitle('Map editor');
    this.panel.setSubtitle('Place, move and remove things on the map');

    const tools = el('div', { className: 'editor-row', attrs: { role: 'group', 'aria-label': 'Tool' } });
    for (const tool of TOOLS) {
      const toolButton = button(tool.label, () => this.commands.execute('editor.setTool', { tool: tool.id }), 'button');
      toolButton.title = tool.hint;
      this.toolButtons.set(tool.id, toolButton);
      tools.append(toolButton);
    }

    const build = el('div', { className: 'editor-row', attrs: { role: 'group', 'aria-label': 'How things are built' } });
    for (const choice of BUILD_CHOICES) {
      const buildButton = button(choice.label, () => this.commands.execute('editor.setBuildMode', { mode: choice.id }), 'button small');
      buildButton.title = choice.hint;
      this.buildButtons.set(choice.id, buildButton);
      build.append(buildButton);
    }

    this.shapeButtons = el('div', { className: 'editor-row', attrs: { role: 'group', 'aria-label': 'Shape' } });
    this.shapeRow = el('div', { className: 'editor-field' }, el('span', { className: 'label', text: 'Shape' }), this.shapeButtons);
    this.shapeRow.hidden = true;

    this.statusText = el('span');
    this.adviceText = el('span');
    this.advice = el('span', { className: 'editor-advice' }, el('strong', { text: '! ', attrs: { 'aria-hidden': 'true' } }), this.adviceText);
    this.status = el('p', { className: 'editor-status', attrs: { role: 'status', 'aria-live': 'polite' } }, this.statusText, this.advice);
    this.palette = el('div', { className: 'editor-palette', attrs: { tabindex: '-1' } });
    this.undoButton = button('Undo', () => this.commands.execute('editor.undo', {}), 'button small');
    this.undoButton.append(' ', el('kbd', { text: undoKey() }));
    this.finishButton = button('Finish building', () => this.commands.execute('editor.finishNow', {}), 'button small');
    this.finishButton.title = 'Finish every construction site at once';

    this.panel.body.classList.add('editor-body');
    this.panel.body.append(
      el(
        'div',
        { className: 'editor-controls' },
        el('div', { className: 'editor-field' }, el('span', { className: 'label', text: 'Tool' }), tools),
        el('div', { className: 'editor-field' }, el('span', { className: 'label', text: 'Building' }), build),
        this.shapeRow,
        this.status,
      ),
      this.palette,
      el('div', { className: 'editor-footer' }, this.undoButton, this.finishButton),
    );
    // Escape puts the chosen thing away before it closes the pane; the pane's own handler would close it first.
    this.panel.element.addEventListener(
      'keydown',
      (event) => {
        if (event.key === 'Escape' && this.commands.execute('editor.escape', {})) {
          event.stopPropagation();
          event.preventDefault();
        }
      },
      true,
    );
    editor.subscribe(() => this.render());
    this.render();
  }

  get isOpen(): boolean {
    return this.panel.isOpen;
  }

  coveredWidth(viewportWidth: number): number {
    return this.panel.coveredWidth(viewportWidth);
  }

  onClose(listener: () => void): void {
    this.panel.onClose(listener);
  }

  open(): void {
    this.render();
    this.panel.open();
  }

  close(): void {
    this.panel.close();
  }

  private render(): void {
    const s = this.editor.snapshot();
    this.renderTools(s);
    // Painting ground is always at once: the build choices are shown dim, not hidden, while a ground is chosen.
    const painting = s.catalogue.find((p) => p.id === s.entryId)?.category === 'ground';
    for (const choice of BUILD_CHOICES) {
      const choiceButton = this.buildButtons.get(choice.id);
      setPressed(choiceButton, s.build === choice.id);
      choiceButton?.classList.toggle('is-dim', painting);
      choiceButton?.setAttribute('aria-disabled', String(painting));
    }
    this.renderShape(s);
    this.statusText.textContent = s.status;
    const advice = formatAdvice(s.advice);
    this.adviceText.textContent = advice;
    this.advice.title = s.advice?.join(' ') ?? '';
    this.advice.hidden = advice === '';
    this.status.classList.toggle('refusal', s.tone === 'refusal');
    if (this.paletteFor !== s.catalogue) {
      this.paletteFor = s.catalogue;
      this.renderPalette(s.catalogue);
    }
    for (const [id, tile] of this.tiles) tile.setAttribute('aria-pressed', String(id === s.entryId));
    this.undoButton.disabled = s.undoDepth === 0;
    this.undoButton.title = s.undoNext ? `Undo ${s.undoNext}` : 'Nothing to undo';
    this.finishButton.disabled = s.openSites === 0;
    this.finishButton.textContent = s.openSites > 0 ? `Finish building (${s.openSites})` : 'Finish building';
  }

  private renderTools(s: EditorSnapshot): void {
    for (const tool of TOOLS) {
      const toolButton = this.toolButtons.get(tool.id);
      if (!toolButton) continue;
      setPressed(toolButton, s.tool === tool.id);
      // Place is on only while something is chosen; it is shown dim, not hidden, so the tool is still found.
      toolButton.classList.toggle('is-dim', tool.id === 'place' && s.tool !== 'place');
      toolButton.setAttribute('aria-disabled', String(tool.id === 'place' && s.tool !== 'place'));
    }
  }

  private renderShape(s: EditorSnapshot): void {
    const entry = s.catalogue.find((p) => p.id === s.entryId);
    const choices = entry && entry.modes.length > 1 ? entry.modes : [];
    this.shapeRow.hidden = choices.length === 0;
    const key = `${entry?.id ?? ''}|${s.mode ?? ''}`;
    if (key === this.shapeFor) return;
    this.shapeFor = key;
    this.shapeButtons.replaceChildren(
      ...choices.map((mode) => {
        const shapeButton = button(SHAPE_LABELS[mode], () => this.commands.execute('editor.setShape', { mode }), 'button small');
        setPressed(shapeButton, s.mode === mode);
        return shapeButton;
      }),
    );
  }

  private renderPalette(catalogue: readonly PlaceableInfo[]): void {
    this.tiles.clear();
    const sections = groupEntries(catalogue)
      .filter((group) => group.entries.length > 0 || group.id === 'custom')
      .map((group) => {
        const heading = el('h3', { text: group.title });
        if (group.entries.length === 0) {
          return el(
            'section',
            { className: 'palette-group' },
            heading,
            el('p', { className: 'palette-empty', text: 'Nothing here yet. Custom pieces you or your agents make, like castle towers and flags, will appear here.' }),
          );
        }
        const grid = el('div', { className: 'palette-grid' });
        for (const entry of group.entries) grid.append(this.tile(entry));
        return el('section', { className: 'palette-group' }, heading, grid);
      });
    this.palette.replaceChildren(...sections);
  }

  private tile(entry: PlaceableInfo): HTMLButtonElement {
    // Painting has no footprint or cost to show.
    const meta = entry.category === 'ground' ? 'paint' : [formatFootprint(entry), ...(entry.natural ? [] : [formatCost(entry.cost)])].join(' · ');
    const tile = el(
      'button',
      { className: 'palette-tile', attrs: { type: 'button', 'aria-pressed': 'false', title: entry.description } },
      el('span', { className: 'palette-icon' }, this.icons.icon(entry)),
      el('span', { className: 'palette-name', text: entry.title }),
      el('span', { className: 'palette-meta', text: meta }),
    );
    tile.addEventListener('click', () => this.commands.execute('editor.chooseEntry', { placeableId: entry.id }));
    this.tiles.set(entry.id, tile);
    return tile;
  }
}

function setPressed(target: HTMLButtonElement | undefined, pressed: boolean): void {
  if (!target) return;
  target.classList.toggle('primary', pressed);
  target.classList.toggle('is-pressed', pressed);
  target.setAttribute('aria-pressed', String(pressed));
}
