import { useEffect, useState } from 'react';
import { NodeViewContent, NodeViewWrapper } from '@tiptap/react';
import type { NodeViewProps } from '@tiptap/react';

export default function FootnoteDefinitionView({ editor, node, updateAttributes }: NodeViewProps) {
  const [labelDraft, setLabelDraft] = useState(String(node.attrs.label ?? '1'));
  const [isEditable, setIsEditable] = useState(() => editor.isEditable);

  useEffect(() => {
    setLabelDraft(String(node.attrs.label ?? '1'));
  }, [node.attrs.label]);

  useEffect(() => {
    const syncEditable = () => setIsEditable(editor.isEditable);
    syncEditable();
    editor.on('transaction', syncEditable);
    editor.on('update', syncEditable);
    return () => {
      editor.off('transaction', syncEditable);
      editor.off('update', syncEditable);
    };
  }, [editor]);

  const commitLabel = () => {
    if (!editor.isEditable) {
      setLabelDraft(String(node.attrs.label ?? '1'));
      return;
    }
    const nextLabel = labelDraft.trim();
    if (!nextLabel) {
      setLabelDraft(String(node.attrs.label ?? '1'));
      return;
    }

    updateAttributes({ label: nextLabel });
  };

  return (
    <NodeViewWrapper className="footnote-definition-node">
      <div className="footnote-definition-node__meta" contentEditable={false}>
        <span className="footnote-definition-node__label-prefix">[^</span>
        <input
          className="footnote-definition-node__label-input"
          onBlur={commitLabel}
          onChange={(event) => {
            if (!editor.isEditable) {
              return;
            }
            setLabelDraft(event.target.value);
          }}
          onKeyDown={(event) => {
            if (!editor.isEditable) {
              return;
            }
            if (event.key === 'Enter') {
              event.preventDefault();
              commitLabel();
              (event.target as HTMLInputElement).blur();
            }
          }}
          readOnly={!isEditable}
          spellCheck={false}
          tabIndex={isEditable ? 0 : -1}
          type="text"
          value={labelDraft}
        />
        <span className="footnote-definition-node__label-prefix">]:</span>
      </div>
      <NodeViewContent className="footnote-definition-node__content" />
    </NodeViewWrapper>
  );
}
