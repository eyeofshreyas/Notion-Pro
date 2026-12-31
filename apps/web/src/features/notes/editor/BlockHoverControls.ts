import { Extension } from '@tiptap/core';
import { Plugin, PluginKey, TextSelection } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';

const CONTROL_SIZE = 24;

interface TopLevelBlock {
  pos: number;
  node: { nodeSize: number };
}

// Resolves whatever's under the cursor to its top-level ancestor (a direct
// child of the doc) — block controls and reordering only ever operate on
// whole top-level blocks, never into a list item or table cell's interior.
function findTopLevelBlock(
  view: EditorView,
  clientX: number,
  clientY: number,
): TopLevelBlock | null {
  const coords = view.posAtCoords({ left: clientX, top: clientY });
  if (!coords) return null;
  const $pos = view.state.doc.resolve(coords.pos);
  if ($pos.depth < 1) return null;
  const pos = $pos.before(1);
  const node = view.state.doc.nodeAt(pos);
  if (!node) return null;
  return { pos, node };
}

class BlockHoverView {
  private view: EditorView;
  private wrapper: HTMLElement;
  private controls: HTMLElement;
  private plusButton: HTMLButtonElement;
  private gripButton: HTMLButtonElement;
  private dropIndicator: HTMLElement;
  private hovered: TopLevelBlock | null = null;
  private dragRange: { from: number; to: number } | null = null;
  private dropTarget: { pos: number; placeBefore: boolean } | null = null;

  constructor(view: EditorView) {
    this.view = view;
    // `EditorContent` inserts its own unstyled wrapper div around the
    // ProseMirror root, so `view.dom.parentElement` is that div, not the
    // positioned container NoteEditor.tsx actually renders — walk up to the
    // element it marks instead. Falls back to the immediate parent so this
    // doesn't throw if that marker is ever missing (e.g. a test harness
    // that mounts the editor without NoteEditor's own wrapper).
    this.wrapper =
      (view.dom.closest('[data-note-editor-root]') as HTMLElement | null) ??
      view.dom.parentElement ??
      view.dom;

    this.controls = document.createElement('div');
    this.controls.style.cssText =
      'position:absolute;display:none;align-items:center;gap:2px;z-index:20;';

    this.plusButton = document.createElement('button');
    this.plusButton.type = 'button';
    this.plusButton.setAttribute('aria-label', 'Add block below');
    this.plusButton.className =
      'flex h-6 w-6 items-center justify-center rounded-card text-text-muted hover:bg-accent-soft hover:text-text';
    this.plusButton.textContent = '+';
    this.plusButton.addEventListener('mousedown', (event) => {
      event.preventDefault();
      this.insertBelow();
    });

    this.gripButton = document.createElement('button');
    this.gripButton.type = 'button';
    this.gripButton.draggable = true;
    this.gripButton.setAttribute('aria-label', 'Drag to reorder');
    this.gripButton.className =
      'flex h-6 w-6 cursor-grab items-center justify-center rounded-card text-text-muted hover:bg-accent-soft hover:text-text';
    this.gripButton.textContent = '⠿';
    this.gripButton.addEventListener('dragstart', (event) => this.handleDragStart(event));
    this.gripButton.addEventListener('dragend', () => this.handleDragEnd());

    this.controls.append(this.plusButton, this.gripButton);

    this.dropIndicator = document.createElement('div');
    this.dropIndicator.style.cssText =
      'position:absolute;height:3px;border-radius:2px;background:var(--accent);display:none;z-index:20;pointer-events:none;';

    this.wrapper.style.position = this.wrapper.style.position || 'relative';
    this.wrapper.append(this.controls, this.dropIndicator);

    this.wrapper.addEventListener('mousemove', this.handleMouseMove);
    this.wrapper.addEventListener('mouseleave', this.handleMouseLeave);
    this.wrapper.addEventListener('dragover', this.handleDragOver);
    this.wrapper.addEventListener('drop', this.handleDrop);
  }

  private handleMouseMove = (event: MouseEvent): void => {
    if (this.dragRange) return; // mid-drag: leave the hover controls alone
    const block = findTopLevelBlock(this.view, event.clientX, event.clientY);
    this.hovered = block;
    if (!block) {
      this.controls.style.display = 'none';
      return;
    }
    this.positionControlsOn(block.pos);
  };

  private handleMouseLeave = (): void => {
    if (this.dragRange) return;
    this.controls.style.display = 'none';
  };

  private positionControlsOn(pos: number): void {
    const dom = this.view.nodeDOM(pos) as HTMLElement | null;
    if (!dom || !dom.getBoundingClientRect) {
      this.controls.style.display = 'none';
      return;
    }
    const rect = dom.getBoundingClientRect();
    const wrapperRect = this.wrapper.getBoundingClientRect();
    this.controls.style.top = `${rect.top - wrapperRect.top + rect.height / 2 - CONTROL_SIZE / 2}px`;
    this.controls.style.left = '8px';
    this.controls.style.display = 'flex';
  }

  private insertBelow(): void {
    if (!this.hovered) return;
    const insertPos = this.hovered.pos + this.hovered.node.nodeSize;
    const { tr } = this.view.state;
    const paragraph = this.view.state.schema.nodes.paragraph.create();
    tr.insert(insertPos, paragraph);
    // +1: past the inserted paragraph's own opening boundary, into its
    // (empty) text content, so focus lands ready to type immediately.
    tr.setSelection(TextSelection.near(tr.doc.resolve(insertPos + 1)));
    this.view.dispatch(tr);
    this.view.focus();
  }

  private handleDragStart = (event: DragEvent): void => {
    if (!this.hovered) return;
    this.dragRange = { from: this.hovered.pos, to: this.hovered.pos + this.hovered.node.nodeSize };
    event.dataTransfer?.setData('text/plain', '');
    if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
  };

  private handleDragOver = (event: DragEvent): void => {
    if (!this.dragRange) return;
    event.preventDefault();
    const block = findTopLevelBlock(this.view, event.clientX, event.clientY);
    if (!block) {
      this.dropIndicator.style.display = 'none';
      this.dropTarget = null;
      return;
    }
    const dom = this.view.nodeDOM(block.pos) as HTMLElement | null;
    if (!dom) return;
    const rect = dom.getBoundingClientRect();
    const placeBefore = event.clientY < rect.top + rect.height / 2;
    this.dropTarget = { pos: block.pos, placeBefore };

    const wrapperRect = this.wrapper.getBoundingClientRect();
    const lineY = placeBefore ? rect.top : rect.bottom;
    this.dropIndicator.style.top = `${lineY - wrapperRect.top - 1}px`;
    this.dropIndicator.style.left = '64px';
    this.dropIndicator.style.right = '16px';
    this.dropIndicator.style.display = 'block';
  };

  private handleDrop = (event: DragEvent): void => {
    if (!this.dragRange) return;
    event.preventDefault();
    const { from, to } = this.dragRange;
    const target = this.dropTarget;
    this.cleanupDrag();
    if (!target) return;

    // Dropping on (or just past) the block being dragged is a no-op, not a
    // move — both land back where the block already was.
    if (target.pos >= from && target.pos < to) return;

    const targetNode = this.view.state.doc.nodeAt(target.pos);
    const insertBeforePos = target.placeBefore
      ? target.pos
      : target.pos + (targetNode?.nodeSize ?? 0);

    const slice = this.view.state.doc.slice(from, to);
    let tr = this.view.state.tr.delete(from, to);
    const mappedInsertPos = tr.mapping.map(insertBeforePos);
    tr = tr.insert(mappedInsertPos, slice.content);
    this.view.dispatch(tr);
  };

  private handleDragEnd(): void {
    this.cleanupDrag();
  }

  private cleanupDrag(): void {
    this.dragRange = null;
    this.dropTarget = null;
    this.dropIndicator.style.display = 'none';
  }

  destroy(): void {
    this.wrapper.removeEventListener('mousemove', this.handleMouseMove);
    this.wrapper.removeEventListener('mouseleave', this.handleMouseLeave);
    this.wrapper.removeEventListener('dragover', this.handleDragOver);
    this.wrapper.removeEventListener('drop', this.handleDrop);
    this.controls.remove();
    this.dropIndicator.remove();
  }
}

// Notion's other signature interaction, alongside the slash menu: hover a
// line to reveal a "+" (insert a block below) and a drag handle (reorder
// top-level blocks). Pure UI/interaction — no new node types, so this
// doesn't touch ADR 0009's fixed extension set.
export const BlockHoverControls = Extension.create({
  name: 'blockHoverControls',

  addProseMirrorPlugins() {
    return [
      new Plugin({
        key: new PluginKey('blockHoverControls'),
        view(editorView) {
          return new BlockHoverView(editorView);
        },
      }),
    ];
  },
});
