import Image from '@tiptap/extension-image';
import { Plugin, PluginKey } from '@tiptap/pm/state';
import type { EditorView } from '@tiptap/pm/view';
import { ReactNodeViewRenderer } from '@tiptap/react';
import ImageView from '../node-views/ImageView';

const imageCaretPluginKey = new PluginKey('marivell-image-caret');

export interface EditableImageOptions {
  inline: boolean;
  allowBase64: boolean;
  HTMLAttributes: Record<string, unknown>;
  resolveImageSource: (src: string) => string;
}

export const EditableImage = Image.extend<EditableImageOptions>({
  addOptions() {
    return {
      ...this.parent?.(),
      resolveImageSource: (src: string) => src,
    };
  },

  addProseMirrorPlugins() {
    return [
      ...(this.parent?.() ?? []),
      new Plugin({
        key: imageCaretPluginKey,
        view(editorView: EditorView) {
          let markedEl: HTMLElement | null = null;

          const sync = (view: EditorView) => {
            const { selection } = view.state;
            let nextEl: HTMLElement | null = null;
            if (selection.empty) {
              const { $from } = selection;
              const after = $from.nodeAfter;
              if (after && after.type.name === 'image' && !$from.nodeBefore?.isText) {
                const dom = view.nodeDOM($from.pos);
                if (dom instanceof HTMLElement) {
                  nextEl = dom;
                }
              }
            }
            if (markedEl && markedEl !== nextEl) {
              markedEl.classList.remove('is-caret-before');
            }
            if (nextEl) {
              nextEl.classList.add('is-caret-before');
            }
            markedEl = nextEl;
          };

          sync(editorView);

          return {
            update(view: EditorView, prevState) {
              if (
                view.state.selection.eq(prevState.selection) &&
                view.state.doc.eq(prevState.doc)
              ) {
                return;
              }
              sync(view);
            },
            destroy() {
              markedEl?.classList.remove('is-caret-before');
              markedEl = null;
            },
          };
        },
      }),
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(ImageView, {
      update: ({ oldNode, newNode, updateProps }) => {
        if (oldNode.type !== newNode.type) {
          return false;
        }

        const oldAttrs = oldNode.attrs ?? {};
        const newAttrs = newNode.attrs ?? {};
        const unchanged =
          oldAttrs.src === newAttrs.src &&
          oldAttrs.alt === newAttrs.alt &&
          oldAttrs.title === newAttrs.title;

        if (unchanged) {
          return true;
        }

        updateProps();
        return true;
      },
    });
  },
});
