import { mergeAttributes, Node } from '@tiptap/core';
import { ReactNodeViewRenderer } from '@tiptap/react';
import MermaidBlockView from '../node-views/MermaidBlockView';

declare module '@tiptap/core' {
  interface Commands<ReturnType> {
    mermaidBlock: {
      insertMermaidBlock: (code?: string) => ReturnType;
    };
  }
}

export const MermaidBlock = Node.create({
  name: 'mermaidBlock',
  group: 'block',
  atom: true,
  selectable: true,
  isolating: true,

  addAttributes() {
    return {
      code: {
        default: '',
      },
    };
  },

  parseHTML() {
    return [{ tag: 'div[data-type="mermaid-block"]' }];
  },

  renderHTML({ HTMLAttributes, node }) {
    return [
      'div',
      mergeAttributes(HTMLAttributes, {
        'data-type': 'mermaid-block',
        'data-code': node.attrs.code,
      }),
      node.attrs.code,
    ];
  },

  addNodeView() {
    return ReactNodeViewRenderer(MermaidBlockView, {
      update: ({ oldNode, newNode, updateProps }) => {
        if (oldNode.type !== newNode.type) {
          return false;
        }

        if (oldNode.attrs.code === newNode.attrs.code) {
          return true;
        }

        updateProps();
        return true;
      },
    });
  },

  addCommands() {
    return {
      insertMermaidBlock:
        (code = '') =>
        ({ state, tr, dispatch }) => {
          const mermaidNode = state.schema.nodes[this.name]?.create({ code });
          if (!mermaidNode) {
            return false;
          }

          const { $from } = state.selection;
          // If the caret is inside a container (e.g. blockquote, list item),
          // insert the Mermaid diagram cleanly at top-level after that container
          // rather than nesting a diagram inside a quote/list.
          if ($from.depth > 1) {
            const insertPos = $from.after(1);
            const paragraphNode = state.schema.nodes.paragraph?.create();
            const nodesToInsert =
              insertPos >= state.doc.content.size && paragraphNode
                ? [mermaidNode, paragraphNode]
                : [mermaidNode];
            tr.insert(insertPos, nodesToInsert);
            if (dispatch) {
              dispatch(tr.scrollIntoView());
            }
            return true;
          }

          tr.replaceSelectionWith(mermaidNode, false);
          if (dispatch) {
            dispatch(tr.scrollIntoView());
          }
          return true;
        },
    };
  },
});
