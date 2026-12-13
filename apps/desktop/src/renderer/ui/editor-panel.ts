import type { PlaceableInfo, PlacementMode } from '@agentverse/protocol';
import { CREATIVE_ONLY_NOTE, cannotCover, groupEntries, groupOf, formatCost, formatFootprint, isCreativeOnly, shortfallText, type GroupId } from '../editor/editor-format.js';
import type { EditorController, EditorSnapshot, EditorTool } from '../editor/editor-controller.js';
import type { CommandRegistry } from '../input/command-registry.js';
import type { VillageCommands } from '../input/commands.js';
import { button, el } from './dom.js';
import { renderStatus } from './editor-status.js';
import type { PaletteArt } from './palette-art.js';
import { SidePanel } from './side-panel.js';

const TOOLS: readonly { readonly id: EditorTool; readonly label: string; readonly hint: string }[] = [
  { id: 'select', label: 'Select', hint: 'Select and move: drag a tree, rock or building to move it' },
  { id: 'place', label: 'Place', hint: 'Place: choose something from the palette first' },
  { id: 'erase', label: 'Erase', hint: 'Erase: click something to remove it' },
];

const SHAPE_LABELS: Readonly<Record<PlacementMode, string>> = { single: 'One', water: 'On water', line: 'Line', rectangle: 'Area', perimeter: 'Ring' };

/** The shortcut for undo as the platform writes it. */
function undoKey(): string {
  return /Mac|iPhone|iPad/.test(navigator.platform) ? '⌘Z' : 'Ctrl+Z';
}

/**
 * The map editor pane: tools, a status line that says what the tool will do here, the palette of
 * everything that can be placed, undo and Done. How things are built follows the world's game
 * mode. It slides in like the other panels and leaves the map visible beside it. It only shows
 * what the controller says and sends its choices as commands.
 */
export class EditorPanel {
  private readonly panel: SidePanel;
  private readonly toolButtons = new Map<EditorTool, HTMLButtonElement>();
  private readonly groups = new Map<GroupId, HTMLElement>();
  private readonly entries = new Map<string, PlaceableInfo>();
  private readonly doneButton: HTMLButtonElement;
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
    this.finishButton = button('Complete all building', () => this.commands.execute('editor.finishNow', {}), 'button small');
    this.finishButton.title = 'Finish every construction site at once, materials and work included';
    // Done closes the editor exactly as its close control and the B key do.
    this.doneButton = button('Done', () => this.commands.execute('editor.toggle', {}), 'button primary');
    this.doneButton.title = 'Close the map editor (B)';

    this.panel.body.classList.add('editor-body');
    this.panel.body.append(
      el(
        'div',
        { className: 'editor-controls' },
        el('div', { className: 'editor-field' }, el('span', { className: 'label', text: 'Tool' }), tools),
        this.shapeRow,
        this.status,
      ),
      this.palette,
      el('div', { className: 'editor-footer' }, this.undoButton, this.finishButton, this.doneButton),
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

  /** Pixels at the bottom of the window hidden by this panel as a sheet; see SidePanel.coveredHeight. */
  coveredHeight(viewport: { readonly width: number; readonly height: number }): number {
    return this.panel.coveredHeight(viewport);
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
    this.renderShape(s);
    renderStatus({ status: this.status, statusText: this.statusText, advice: this.advice, adviceText: this.adviceText }, s);
    if (this.paletteFor !== s.catalogue) {
      this.paletteFor = s.catalogue;
      this.renderPalette(s.catalogue);
    }
    this.renderModeMarks(s);
    this.undoButton.disabled = s.undoDepth === 0;
    this.undoButton.title = s.undoNext ? `Undo ${s.undoNext}` : 'Nothing to undo';
    // Only in creative, and only while something is being built. It keeps its place when absent, so the others do not shift.
    const absent = s.gameMode !== 'creative' || s.openSites === 0;
    this.finishButton.classList.toggle('is-absent', absent);
    this.finishButton.disabled = absent;
    this.finishButton.textContent = `Complete all building (${s.openSites})`;
  }

  /** Survival dims the creative-only groups and marks what the village cannot cover right now. */
  private renderModeMarks(s: EditorSnapshot): void {
    for (const [id, section] of this.groups) {
      const off = isCreativeOnly(id, s.gameMode);
      section.classList.toggle('is-creative-only', off);
      const note = section.querySelector<HTMLElement>('.palette-mode-note');
      if (note) note.hidden = !off;
    }
    for (const [id, tile] of this.tiles) {
      tile.setAttribute('aria-pressed', String(id === s.entryId));
      const entry = this.entries.get(id);
      tile.disabled = entry !== undefined && isCreativeOnly(groupOf(entry), s.gameMode);
      const short = entry !== undefined && cannotCover(entry, s.gameMode, s.resources);
      tile.classList.toggle('is-short', short);
      tile.title = entry === undefined ? '' : short ? `${entry.description} ${shortfallText(entry.cost, s.resources) ?? ''}.` : entry.description;
    }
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
    this.entries.clear();
    this.groups.clear();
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
        const note = el('p', { className: 'palette-mode-note', text: CREATIVE_ONLY_NOTE });
        note.hidden = true;
        const section = el('section', { className: 'palette-group' }, heading, note, grid);
        this.groups.set(group.id, section);
        return section;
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
    this.entries.set(entry.id, entry);
    return tile;
  }
}

function setPressed(target: HTMLButtonElement | undefined, pressed: boolean): void {
  if (!target) return;
  target.classList.toggle('primary', pressed);
  target.classList.toggle('is-pressed', pressed);
  target.setAttribute('aria-pressed', String(pressed));
}
