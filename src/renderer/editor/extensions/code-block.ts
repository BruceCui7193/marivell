import { ReactNodeViewRenderer } from '@tiptap/react';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { moveCursorAroundBlockNode } from '../block-node-cursor';
import CodeBlockView from '../node-views/CodeBlockView';

export const CodeBlock = CodeBlockLowlight.extend({
  addNodeView() {
    return ReactNodeViewRenderer(CodeBlockView, {
      contentDOMElementTag: 'code',
      stopEvent: ({ event }) => {
        const target = event.target as HTMLElement | null;
        return Boolean(target?.closest?.('.code-block-node__toolbar'));
      },
      ignoreMutation: ({ mutation }) => {
        if (mutation.type === 'selection') {
          return false;
        }
        const target = mutation.target;
        const element = target instanceof HTMLElement ? target : target.parentElement;
        if (!element) {
          return true;
        }
        const contentDom = element.closest('[data-node-view-content-react]');
        if (!contentDom) {
          return true;
        }
        if (mutation.type === 'attributes' && target === contentDom) {
          return true;
        }
        return false;
      },
    });
  },

  addKeyboardShortcuts() {
    return {
      ...this.parent?.(),
      ArrowLeft: () => {
        const { selection } = this.editor.state;
        const { $from } = selection;

        if (!selection.empty || $from.parent.type.name !== this.name || $from.parentOffset !== 0) {
          return false;
        }

        return moveCursorAroundBlockNode(this.editor, $from.before($from.depth), $from.parent.nodeSize, 'before');
      },
      ArrowRight: () => {
        const { selection } = this.editor.state;
        const { $from } = selection;

        if (
          !selection.empty ||
          $from.parent.type.name !== this.name ||
          $from.parentOffset !== $from.parent.content.size
        ) {
          return false;
        }

        return moveCursorAroundBlockNode(this.editor, $from.before($from.depth), $from.parent.nodeSize, 'after');
      },
    };
  },
});
