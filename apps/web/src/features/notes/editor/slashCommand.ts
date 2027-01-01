import { Extension, type Editor, type Range } from '@tiptap/core';
import Suggestion, { exitSuggestion } from '@tiptap/suggestion';
import { ReactRenderer } from '@tiptap/react';
import { SLASH_COMMAND_ITEMS, type SlashCommandItem } from './slashCommandItems';
import { SlashCommandList, type SlashCommandListRef } from './SlashCommandList';

function filterItems(query: string): SlashCommandItem[] {
  const q = query.toLowerCase().trim();
  if (!q) return SLASH_COMMAND_ITEMS;
  return SLASH_COMMAND_ITEMS.filter((item) => item.title.toLowerCase().includes(q));
}

// A `/`-triggered menu over the same fixed extension set ADR 0009 already
// settled on (docs/decisions/0009-note-editor-and-concurrency.md) — this is
// a faster way to reach an existing command, not a new node/mark type.
export const SlashCommand = Extension.create({
  name: 'slashCommand',

  addProseMirrorPlugins() {
    const editor = this.editor;

    return [
      Suggestion({
        editor,
        char: '/',
        startOfLine: false,
        items: ({ query }) => filterItems(query),
        command: ({
          editor: cmdEditor,
          range,
          props,
        }: {
          editor: Editor;
          range: Range;
          props: SlashCommandItem;
        }) => {
          cmdEditor.chain().focus().deleteRange(range).run();
          props.run(cmdEditor);
        },
        render: () => {
          let component: ReactRenderer<SlashCommandListRef> | null = null;
          let unmount: (() => void) | null = null;

          return {
            onStart: (props) => {
              component = new ReactRenderer(SlashCommandList, {
                editor: props.editor,
                props: {
                  items: props.items,
                  command: (item: SlashCommandItem) => props.command(item),
                },
              });
              unmount = props.mount(component.element as HTMLElement);
            },
            onUpdate: (props) => {
              component?.updateProps({
                items: props.items,
                command: (item: SlashCommandItem) => props.command(item),
              });
            },
            onKeyDown: (props) => {
              if (props.event.key === 'Escape') {
                exitSuggestion(props.view);
                return true;
              }
              return component?.ref?.onKeyDown(props.event) ?? false;
            },
            onExit: () => {
              unmount?.();
              unmount = null;
              component?.destroy();
              component = null;
            },
          };
        },
      }),
    ];
  },
});
