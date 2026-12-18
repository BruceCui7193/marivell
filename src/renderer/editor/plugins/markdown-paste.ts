import { Extension } from '@tiptap/core';
import type { JSONContent } from '@tiptap/core';
import { DOMParser as ProseMirrorDOMParser, Fragment, Slice } from '@tiptap/pm/model';
import { Plugin, TextSelection } from '@tiptap/pm/state';
import { ReplaceStep } from '@tiptap/pm/transform';
import type { EditorView } from '@tiptap/pm/view';
import { isInsideTableCell, pasteRequiresPlainText } from '../clipboard';
import { convertHtmlToMarkdown, looksLikeStructuredHtml } from '../html-to-markdown';
import { parseMarkdownFragment } from '../markdown';
import { forceActivateViewport } from '../virtualization/activation-controller';
import { activateInlineMathGroupsInViewport } from '../virtualization/inline-math-group-registry';

function hasMarkdownListStructure(text: string): boolean {
  // `\S.*` so single-character items like `- a` still count.
  const bulletMatches = text.match(/^(?:[-*+])\s+\S.*$/gm) ?? [];
  if (bulletMatches.length >= 2) {
    return true;
  }

  const orderedMatches = text.match(/^\d+\.\s+\S.*$/gm) ?? [];
  return orderedMatches.length >= 2;
}

function hasExclusiveMarkdownStructure(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) {
    return false;
  }

  return [
    /^#{1,6}\s+\S/m,
    /^ {0,3}(?:-{3,}|\*{3,}|_{3,})$/m,
    /^>\s+\S/m,
    /^\[[^\]]+]:\s+\S+/m,
    /^```[\s\S]*```$/m,
    /^~~~[\s\S]*~~~$/m,
    /!\[[^\]]*]\([^)]+\)/,
    /\[[^\]]+]\([^)]+\)/,
    /^\|.+\|$/m,
    /^\[\^[^\]]+]:/m,
    /^[-*+]\s+\[[ xX]\]\s+/m,
  ].some((pattern) => pattern.test(trimmed));
}

function stripMarkdownContainerPrefixes(text: string): string {
  return text.split('\n').map((line) => {
    let value = line;
    for (;;) {
      const quote = value.match(/^[ \t]*(?:>[ \t]?)+/);
      if (quote) {
        value = value.slice(quote[0].length);
      }

      const list = value.match(
        /^[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+(?:\[[ xX]][ \t]+)?(.*)$/,
      );
      if (list) {
        return list[1] ?? '';
      }
      if (!quote) {
        return value;
      }
      break;
    }
    return value;
  }).join('\n');
}

function containsMathSyntax(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) {
    return false;
  }

  if (/\\\([\s\S]+?\\\)/.test(trimmed) || /\\\[[\s\S]+?\\\]/.test(trimmed)) {
    return true;
  }

  if (/\$\$[\s\S]+?\$\$/.test(trimmed)) {
    return true;
  }

  const singleDollar = trimmed.match(/(?<![\\$])\$([^$\n]+)\$(?!\$)/g) ?? [];
  return singleDollar.some((match) => {
    const inner = match.slice(1, -1).trim();
    return /[a-zA-Z\\^_{}]/.test(inner) && !/^[\d\s.,]+$/.test(inner);
  });
}

function contentContainsInlineMath(nodes: JSONContent[]): boolean {
  for (const node of nodes) {
    if (node.type === 'inlineMath') {
      return true;
    }
    if (Array.isArray(node.content) && contentContainsInlineMath(node.content)) {
      return true;
    }
  }
  return false;
}

function looksLikeMarkdown(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) {
    return false;
  }

  if (
    hasExclusiveMarkdownStructure(trimmed) ||
    hasExclusiveMarkdownStructure(stripMarkdownContainerPrefixes(trimmed)) ||
    hasMarkdownListStructure(trimmed)
  ) {
    return true;
  }

  // Prefer unambiguous math delimiters. Single `$...$` is handled more
  // carefully by the parser; here we only treat it as Markdown when the
  // expression looks LaTeX-like (avoids `$5` currency false positives).
  if (containsMathSyntax(trimmed)) {
    return true;
  }

  // CommonMark escapable punctuation is meaningful Markdown even when the escaped source
  // would otherwise look like ordinary prose (for example: \# not a heading).
  if (/\\[!"#$%&'()*+,./:;<=>?@[\\\]^_`{|}~-]/.test(trimmed)) {
    return true;
  }

  return false;
}

function parseContentFromMarkdown(markdown: string) {
  if (!markdown.trim()) {
    return null;
  }

  try {
    const content = parseMarkdownFragment(markdown);
    return content.length > 0 ? content : null;
  } catch {
    return null;
  }
}

/** Last-resort fallback: insert plain text as paragraphs, preserving line breaks */
function createPlainTextContent(text: string): JSONContent[] {
  const normalized = text.replace(/\r\n/g, '\n');
  if (!normalized.trim()) {
    return [{ type: 'paragraph' }];
  }

  const paragraphs = normalized.split(/\n{2,}/);
  const content: JSONContent[] = [];

  for (const paragraph of paragraphs) {
    const lines = paragraph.split('\n');
    if (lines.length === 0) continue;

    const inlineContent = lines.flatMap((line, index) => {
      const nodes: JSONContent[] = [];
      if (index > 0) {
        nodes.push({ type: 'hardBreak' });
      }
      if (line) {
        nodes.push({ type: 'text', text: line });
      }
      return nodes;
    });

    content.push({
      type: 'paragraph',
      content: inlineContent.length > 0 ? inlineContent : undefined,
    });
  }

  return content.length > 0 ? content : [{ type: 'paragraph' }];
}

function escapeMarkdownTableCell(text: string): string {
  return text.replace(/\|/g, '\\|').replace(/\n/g, ' ').trim();
}

function looksLikeTabularPlainText(text: string): boolean {
  const rows = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((row) => row.trimEnd())
    .filter((row) => row.length > 0);

  return rows.length >= 2 && rows.every((row) => row.includes('\t'));
}

function tabularTextToMarkdown(text: string): string {
  const rows = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .map((row) => row.trimEnd())
    .filter((row) => row.length > 0)
    .map((row) => row.split('\t').map((cell) => escapeMarkdownTableCell(cell)));

  if (rows.length < 2) {
    return '';
  }

  const columnCount = Math.max(...rows.map((row) => row.length));
  const paddedRows = rows.map((row) => [
    ...row,
    ...Array.from({ length: Math.max(columnCount - row.length, 0) }, () => ''),
  ]);
  const header = paddedRows[0];
  const bodyRows = paddedRows.slice(1);
  const separator = Array.from({ length: columnCount }, () => '---');

  return [
    `| ${header.join(' | ')} |`,
    `| ${separator.join(' | ')} |`,
    ...bodyRows.map((row) => `| ${row.join(' | ')} |`),
  ].join('\n');
}

function extractHtmlTableElement(html: string): HTMLTableElement | null {
  if (!html.trim()) {
    return null;
  }

  const documentFragment = new window.DOMParser().parseFromString(html, 'text/html');
  return documentFragment.querySelector('table');
}

const TRANSPARENT_HTML_WRAPPERS = new Set([
  'article', 'aside', 'div', 'figure', 'figcaption', 'font', 'footer',
  'header', 'main', 'nav', 'section', 'span', 'template',
]);

function containsMeaningfulHtmlOutsideTables(root: ParentNode): boolean {
  for (const node of Array.from(root.childNodes)) {
    if (node.nodeType === Node.TEXT_NODE) {
      if ((node.textContent ?? '').trim()) return true;
      continue;
    }
    if (!(node instanceof HTMLElement)) continue;

    const tagName = node.tagName.toLowerCase();
    if (tagName === 'table' || ['script', 'style', 'noscript'].includes(tagName)) continue;
    if (TRANSPARENT_HTML_WRAPPERS.has(tagName)) {
      if (containsMeaningfulHtmlOutsideTables(node)) return true;
      continue;
    }
    return true;
  }
  return false;
}

function insertHtmlTable(view: EditorView, tableElement: HTMLTableElement): boolean {
  const wrapper = window.document.createElement('div');
  wrapper.appendChild(tableElement.cloneNode(true));

  const slice = ProseMirrorDOMParser.fromSchema(view.state.schema).parseSlice(wrapper, {
    preserveWhitespace: true,
  });

  if (!slice.content.size) {
    return false;
  }

  view.dispatch(view.state.tr.replaceSelection(slice).scrollIntoView());
  return true;
}

function buildContentSlice(state: any, content: JSONContent[], anchorPos?: number): Slice | null {
  // Markdown parsing promotes display math to a top-level inline node.  When
  // it is followed by another block, maxOpen would unwrap that node and turn
  // the formula into ordinary text, so give it a paragraph boundary instead.
  const normalizedContent = content.length > 1
    ? content.map((node) => (
      node.type === 'inlineMath'
        ? { type: 'paragraph', content: [node] }
        : node
    ))
    : content;
  const nodes = normalizedContent.map((node) => state.schema.nodeFromJSON(node));
  const fragment = Fragment.from(nodes);

  if (!fragment.size) {
    return null;
  }

  const $from = anchorPos != null ? state.doc.resolve(anchorPos) : state.selection.$from;

  // Single paragraph/heading pasted into a textblock → open both ends so the
  // inline content joins the surrounding block (Typora-like mid-line paste).
  if (
    fragment.childCount === 1 &&
    fragment.firstChild?.isTextblock &&
    $from.parent.isTextblock &&
    fragment.firstChild.type.name === $from.parent.type.name
  ) {
    return new Slice(fragment, 1, 1);
  }
  if (
    fragment.childCount === 1 &&
    fragment.firstChild?.isTextblock &&
    $from.parent.isTextblock
  ) {
    // e.g. pasting a heading into a paragraph: still open so text merges when possible.
    return new Slice(fragment, 1, 1);
  }
  if (
    fragment.childCount === 1 &&
    fragment.firstChild?.type.name === 'inlineMath'
  ) {
    // Whole math nodes must not be opened; that would strip $ / $$ wrappers
    // and paste only the raw LaTeX body as plain text.
    return new Slice(fragment, 0, 0);
  }

  // Open only a boundary paragraph/heading so mid-paragraph paste can merge.
  // Opening through containers such as lists, quotes, tables, code or math
  // destroys the outer structure and turns rich content back into text.
  let openStart = 0;
  for (
    let node = fragment.firstChild;
    node && (node.type.name === 'paragraph' || node.type.name === 'heading');
    node = node.firstChild
  ) {
    openStart += 1;
  }
  let openEnd = 0;
  for (
    let node = fragment.lastChild;
    node && (node.type.name === 'paragraph' || node.type.name === 'heading');
    node = node.lastChild
  ) {
    openEnd += 1;
  }
  return new Slice(fragment, openStart, openEnd);
}

/**
 * Insert JSON content with open slice edges so mid-paragraph paste merges
 * into the surrounding textblock instead of forcing closed block nodes.
 */
function insertContentDirect(editor: any, content: JSONContent[]): boolean {
  const { state, view } = editor;
  const slice = buildContentSlice(state, content);
  if (!slice) {
    return false;
  }

  const tr = state.tr.replaceSelection(slice).setMeta('skipMathAutoParse', true);
  tr.setSelection(TextSelection.near(tr.doc.resolve(tr.selection.to)));
  view.dispatch(tr.scrollIntoView());
  return true;
}

function replaceRangeWithMarkdown(
  editor: any,
  from: number,
  to: number,
  text: string,
): boolean {
  const content = parseContentFromMarkdown(text);
  if (!content) {
    return false;
  }
  const { state, view } = editor;
  const slice = buildContentSlice(state, content, from);
  if (!slice) {
    return false;
  }
  const tr = state.tr.replaceRange(from, to, slice).setMeta('skipMathAutoParse', true);
  tr.setSelection(TextSelection.near(tr.doc.resolve(tr.selection.to)));
  view.dispatch(tr.scrollIntoView());
  flushNodeViews(editor);
  return true;
}

/** Insert plain characters without re-parsing as Markdown. */
function insertPlainText(view: EditorView, text: string): boolean {
  const normalized = text.replace(/\r\n/g, '\n');
  if (!normalized) {
    return false;
  }

  // Inside a single textblock (math, code, paragraph, cell), keep it simple.
  const { state } = view;
  if (state.selection.$from.parent.isTextblock && !normalized.includes('\n\n')) {
    // Single newlines → hard breaks when the parent allows; otherwise keep \n
    // for code blocks which store them as text.
    if (
      state.selection.$from.parent.type.name === 'codeBlock' ||
      state.selection.$from.parent.type.name === 'inlineMath'
    ) {
      view.dispatch(state.tr.insertText(normalized).scrollIntoView());
      return true;
    }

    if (!normalized.includes('\n')) {
      view.dispatch(state.tr.insertText(normalized).scrollIntoView());
      return true;
    }
  }

  // Multi-paragraph plain text → structured paragraphs with open edges.
  try {
    const editor = { state: view.state, view };
    return insertContentDirect(editor, createPlainTextContent(normalized));
  } catch {
    view.dispatch(state.tr.insertText(normalized).scrollIntoView());
    return true;
  }
}

function isOurMarkdownHtml(html: string): boolean {
  return /data-marivell\s*=\s*["']?1["']?/.test(html);
}

function extractMarkdownFromClipboard(event: ClipboardEvent): string {
  const markdown =
    event.clipboardData?.getData('text/markdown') ||
    event.clipboardData?.getData('text/x-markdown') ||
    '';
  return markdown;
}

export interface ClipboardPastePayload {
  text: string;
  html: string;
  markdown?: string;
  files?: File[];
}

export function pasteClipboardPayload(editor: any, payload: ClipboardPastePayload): boolean {
  const { view } = editor;
  const text = payload.text ?? '';
  const html = payload.html ?? '';
  const clipboardMarkdown = payload.markdown ?? '';
  const imageFiles = (payload.files ?? []).filter((file) => file.type.startsWith('image/'));
  const hasStructuredHtml = looksLikeStructuredHtml(html) && !isOurMarkdownHtml(html);
  const hasExclusiveMarkdown = hasExclusiveMarkdownStructure(
    clipboardMarkdown || (hasStructuredHtml ? '' : text),
  );
  const htmlTable = extractHtmlTableElement(html);
  const hasTabularText = looksLikeTabularPlainText(text);
  const insideTable = isInsideTableCell(view);

  // Code blocks / math: always paste as raw text.
  if (pasteRequiresPlainText(view)) {
    if (!text) {
      return false;
    }
    return insertPlainText(view, text);
  }

  if (imageFiles.length > 0 && !htmlTable && !hasStructuredHtml && !hasTabularText) {
    return false;
  }

  // Inside a table cell: never paste a whole nested table / block
  // structure — flatten to plain text so the cell content stays usable.
  if (insideTable) {
    if (text) {
      const cellText = text.replace(/\r\n/g, '\n').replace(/\n+/g, ' ').trim();
      return insertPlainText(view, cellText || text);
    }
    return false;
  }

  // Prefer first-party Markdown MIME from our own copy handler.
  if (clipboardMarkdown && looksLikeMarkdown(clipboardMarkdown)) {
    const content = parseContentFromMarkdown(clipboardMarkdown);
    if (content) {
      try {
        insertContentDirect(editor, content);
        flushNodeViews(editor);
        return true;
      } catch {
        try {
          editor.chain().insertContent(content).scrollIntoView().run();
          flushNodeViews(editor);
          return true;
        } catch {
          /* fall through */
        }
      }
    }
  }

  // A browser selection often contains a table *and* surrounding paragraphs.
  // The direct-table fast path is only for an actual table-only fragment;
  // mixed selections must go through full HTML → Markdown conversion.
  if (htmlTable && !hasExclusiveMarkdown && html.trim()) {
    const parsedHtml = new window.DOMParser().parseFromString(html, 'text/html');
    const isSingleTable = parsedHtml.querySelectorAll('table').length === 1;
    if (isSingleTable && !containsMeaningfulHtmlOutsideTables(parsedHtml.body)) {
      return insertHtmlTable(view, htmlTable);
    }
  }

  if (hasStructuredHtml && !hasExclusiveMarkdown) {
    const content =
      parseContentFromMarkdown(convertHtmlToMarkdown(html)) ??
      (text ? createPlainTextContent(text) : null);
    if (content) {
      try {
        insertContentDirect(editor, content);
      } catch {
        try {
          editor.chain().insertContent(content).scrollIntoView().run();
        } catch {
          /* fall through */
        }
      }
      flushNodeViews(editor);
      return true;
    }
  }

  if (hasTabularText) {
    const content = parseContentFromMarkdown(tabularTextToMarkdown(text));
    if (content) {
      try {
        insertContentDirect(editor, content);
      } catch {
        try {
          editor.chain().insertContent(content).scrollIntoView().run();
        } catch {
          /* fall through */
        }
      }
      flushNodeViews(editor);
      return true;
    }
  }

  if (looksLikeMarkdown(text)) {
    const content = parseContentFromMarkdown(text);
    if (content) {
      try {
        insertContentDirect(editor, content);
        flushNodeViews(editor);
        return true;
      } catch {
        try {
          editor.chain().insertContent(content).scrollIntoView().run();
          flushNodeViews(editor);
          return true;
        } catch {
          // Schema mismatch — fall through to plain text.
        }
      }
    }

    // Markdown was detected but parsing/insert failed: never drop content.
    if (text) {
      insertPlainText(view, text);
      flushNodeViews(editor);
      return true;
    }
  }

  if (hasStructuredHtml) {
    const content =
      parseContentFromMarkdown(convertHtmlToMarkdown(html)) ??
      (text ? createPlainTextContent(text) : null);
    if (content) {
      try {
        insertContentDirect(editor, content);
      } catch {
        try {
          editor.chain().insertContent(content).scrollIntoView().run();
        } catch {
          /* nothing */
        }
      }
      flushNodeViews(editor);
      return true;
    }
  }

  // Plain text with no Markdown structure: let ProseMirror handle it
  // for correct mid-paragraph insertion. Only force-insert when we
  // already know structured paste failed above.
  if (text && !html) {
    return false;
  }

  // HTML that isn't structured (e.g. a single <span>) — prefer plain text.
  if (text) {
    insertPlainText(view, text);
    return true;
  }

  return false;
}

export function createMarkdownPasteExtension() {
  return Extension.create({
    name: 'markdownPaste',

    addProseMirrorPlugins() {
      const editor = this.editor;
      return [
        new Plugin({
          props: {
            handlePaste: (_view, event) => {
              const text = event.clipboardData?.getData('text/plain') ?? '';
              const html = event.clipboardData?.getData('text/html') ?? '';
              const markdown = extractMarkdownFromClipboard(event);
              const files = Array.from(event.clipboardData?.files ?? []);

              // On some Android OEM WebViews, a native paste event can arrive with
              // an empty clipboardData payload even though Android ClipboardManager
              // holds text. Fall back to the native clipboard bridge when available.
              if (
                !text &&
                !html &&
                !markdown &&
                files.length === 0 &&
                typeof window !== 'undefined' &&
                window.markdownEditor?.readClipboard
              ) {
                event.preventDefault();
                void window.markdownEditor.readClipboard().then((nativeClip) => {
                  if (editor.isDestroyed || !nativeClip) {
                    return;
                  }
                  const nativeText = nativeClip.text ?? '';
                  const nativeHtml = nativeClip.html ?? '';
                  if (!nativeText && !nativeHtml) {
                    return;
                  }
                  const handledNative = pasteClipboardPayload(editor, {
                    text: nativeText,
                    html: nativeHtml,
                  });
                  if (!handledNative && nativeText) {
                    insertPlainText(editor.view, nativeText);
                  }
                });
                return true;
              }

              const handled = pasteClipboardPayload(editor, {
                text,
                html,
                markdown,
                files,
              });
              if (handled) {
                event.preventDefault();
              }
              return handled;
            },

            handleTextInput: (view, from, to, text) => {
              // Android IME clipboard managers (Gboard, Sogou, Baidu, etc.) commit
              // multi-character strings via InputConnection.commitText instead of
              // firing a DOM paste event. Parse math or multi-line Markdown commits
              // so formulas render immediately while keeping single-key typing untouched.
              if (
                text.length < 3 ||
                pasteRequiresPlainText(view) ||
                isInsideTableCell(view)
              ) {
                return false;
              }
              const shouldParse =
                containsMathSyntax(text) || (text.includes('\n') && looksLikeMarkdown(text));
              if (!shouldParse) {
                return false;
              }
              try {
                return replaceRangeWithMarkdown(editor, from, to, text);
              } catch {
                return false;
              }
            },

            handleDOMEvents: {
              beforeinput: (view, rawEvent) => {
                const event = rawEvent as InputEvent;
                if (
                  event.inputType !== 'insertFromPaste' &&
                  event.inputType !== 'insertText' &&
                  event.inputType !== 'insertReplacementText'
                ) {
                  return false;
                }
                if (pasteRequiresPlainText(view) || isInsideTableCell(view)) {
                  return false;
                }
                const text =
                  event.data ?? event.dataTransfer?.getData('text/plain') ?? '';
                const html = event.dataTransfer?.getData('text/html') ?? '';
                if (text.length < 3) {
                  return false;
                }
                const shouldParse =
                  containsMathSyntax(text) ||
                  (text.includes('\n') && looksLikeMarkdown(text));
                if (!shouldParse) {
                  return false;
                }
                const handled = pasteClipboardPayload(editor, { text, html });
                if (handled) {
                  event.preventDefault();
                }
                return handled;
              },

              compositionend: (view, rawEvent) => {
                const event = rawEvent as CompositionEvent;
                const data = event.data ?? '';
                if (data.length < 3 || !containsMathSyntax(data)) {
                  return false;
                }
                queueMicrotask(() => {
                  if (editor.isDestroyed || view.composing) {
                    return;
                  }
                  if (pasteRequiresPlainText(view) || isInsideTableCell(view)) {
                    return;
                  }
                  const { state } = view;
                  const { $from, empty } = state.selection;
                  if (!empty || !$from.parent.isTextblock) {
                    return;
                  }
                  const blockStart = $from.start();
                  const offsetInBlock = $from.parentOffset;
                  const textBefore = $from.parent.textBetween(0, offsetInBlock, '\n', '\0');
                  if (!textBefore.endsWith(data)) {
                    return;
                  }
                  const replaceFrom = $from.pos - data.length;
                  if (replaceFrom < blockStart) {
                    return;
                  }
                  try {
                    replaceRangeWithMarkdown(editor, replaceFrom, $from.pos, data);
                  } catch {
                    // Leave committed text intact if parsing fails.
                  }
                });
                return false;
              },
            },
          },

          appendTransaction: (transactions, _oldState, newState) => {
            if (!transactions.some((tr) => tr.docChanged)) {
              return null;
            }
            if (editor.view?.composing) {
              return null;
            }
            for (const tr of transactions) {
              if (
                tr.getMeta('skipMathAutoParse') ||
                tr.getMeta('pasteFlush') ||
                tr.getMeta('addToHistory') === false ||
                tr.getMeta('history$')
              ) {
                return null;
              }
            }

            // Safety net for Android IME commits applied directly via ProseMirror's
            // DOMObserver (bypassing paste, beforeinput, and handleTextInput).
            let candidate: { from: number; to: number; text: string } | null = null;
            for (let tIndex = 0; tIndex < transactions.length; tIndex += 1) {
              const tr = transactions[tIndex]!;
              for (let sIndex = 0; sIndex < tr.steps.length; sIndex += 1) {
                const step = tr.steps[sIndex];
                if (!(step instanceof ReplaceStep)) {
                  continue;
                }
                const insertedSize = step.slice.content.size;
                if (insertedSize < 3 || insertedSize > 20_000) {
                  continue;
                }
                const insertedText = step.slice.content.textBetween(
                  0,
                  insertedSize,
                  '\n',
                  '\0',
                );
                if (!containsMathSyntax(insertedText)) {
                  continue;
                }

                // Map [step.from, step.from + insertedSize] through remaining steps & transactions.
                let mappedFrom = step.from;
                let mappedTo = step.from + insertedSize;
                for (let laterStep = sIndex + 1; laterStep < tr.mapping.maps.length; laterStep += 1) {
                  mappedFrom = tr.mapping.maps[laterStep]!.map(mappedFrom, 1);
                  mappedTo = tr.mapping.maps[laterStep]!.map(mappedTo, -1);
                }
                for (let laterTr = tIndex + 1; laterTr < transactions.length; laterTr += 1) {
                  mappedFrom = transactions[laterTr]!.mapping.map(mappedFrom, 1);
                  mappedTo = transactions[laterTr]!.mapping.map(mappedTo, -1);
                }
                if (mappedTo <= mappedFrom || mappedTo > newState.doc.content.size) {
                  continue;
                }
                const actualText = newState.doc.textBetween(mappedFrom, mappedTo, '\n', '\0');
                if (actualText !== insertedText) {
                  continue;
                }
                const $pos = newState.doc.resolve(mappedFrom);
                if (
                  !$pos.parent.isTextblock ||
                  $pos.parent.type.name === 'codeBlock' ||
                  $pos.parent.type.name === 'inlineMath'
                ) {
                  continue;
                }
                let insideCell = false;
                for (let depth = $pos.depth; depth >= 0; depth -= 1) {
                  const name = $pos.node(depth).type.name;
                  if (name === 'tableCell' || name === 'tableHeader') {
                    insideCell = true;
                    break;
                  }
                }
                if (insideCell) {
                  continue;
                }
                candidate = { from: mappedFrom, to: mappedTo, text: insertedText };
              }
            }

            if (!candidate) {
              return null;
            }

            const parsed = parseContentFromMarkdown(candidate.text);
            if (!parsed || !contentContainsInlineMath(parsed)) {
              return null;
            }
            const slice = buildContentSlice(newState, parsed, candidate.from);
            if (!slice) {
              return null;
            }
            const nextTr = newState.tr
              .replaceRange(candidate.from, candidate.to, slice)
              .setMeta('skipMathAutoParse', true);
            nextTr.setSelection(TextSelection.near(nextTr.doc.resolve(nextTr.selection.to)));
            flushNodeViews(editor);
            return nextTr;
          },
        }),
      ];
    },
  });
}

/**
 * Work around a Tiptap React timing issue and lazy math virtualization:
 * 1) Re-dispatch a no-op transaction after a microtask so React NodeViews
 *    (e.g. code blocks) attach their contentDOM.
 * 2) Activate newly pasted/inserted virtual & inline-math nodes in the
 *    visible viewport so KaTeX renders immediately instead of staying as a
 *    raw placeholder until scroll.
 */
function flushNodeViews(editor: any): void {
  if (editor.isDestroyed) return;
  queueMicrotask(() => {
    if (editor.isDestroyed) return;
    // Use live editor.state — the state captured at paste time is stale.
    editor.view.dispatch(editor.state.tr.setMeta('pasteFlush', true));
    const activateVisible = () => {
      if (editor.isDestroyed) return;
      const frame = editor.view.dom.closest?.('.editor-frame') as HTMLElement | null;
      if (!frame) return;
      forceActivateViewport(frame, 400, undefined, true);
      activateInlineMathGroupsInViewport(frame, 1600, undefined, undefined, undefined, false, true);
    };
    activateVisible();
    if (typeof requestAnimationFrame === 'function') {
      requestAnimationFrame(activateVisible);
    }
  });
}

// Re-export helpers used in tests / diagnostics.
export { looksLikeMarkdown, hasExclusiveMarkdownStructure };
