import { Extension } from '@tiptap/core';
import { exitSuggestion, Suggestion, type SuggestionProps } from '@tiptap/suggestion';

type EmojiOption = { emoji: string; name: string };

async function findEmoji(query: string): Promise<EmojiOption[]> {
  const { gemoji } = await import('gemoji');
  const term = query.toLowerCase();
  const exact: EmojiOption[] = [];
  const prefixes: EmojiOption[] = [];
  const related: EmojiOption[] = [];

  for (const { emoji, names, tags } of gemoji) {
    const exactName = names.find(name => name === term);
    const prefix = names.find(name => name.startsWith(term));
    if (exactName) {
      exact.push({ emoji, name: exactName });
    } else if (prefix) {
      prefixes.push({ emoji, name: prefix });
    } else if ([...names, ...tags].some(name => name.includes(term))) {
      related.push({ emoji, name: names[0] });
    }
  }
  return [...exact, ...prefixes, ...related].slice(0, 8);
}

export const NotesEmojiSuggestions = Extension.create({
  name: 'notesEmojiSuggestions',

  onBlur() {
    exitSuggestion(this.editor.view);
  },

  addProseMirrorPlugins() {
    return [Suggestion<EmojiOption, EmojiOption>({
      editor: this.editor,
      char: ':',
      // Only offer suggestions in normal text, including inside Markdown formatting.
      allow: ({ state }) => !state.selection.$from.parent.type.spec.code
        && !state.schema.marks.code.isInSet(state.storedMarks ?? state.selection.$from.marks()),
      shouldShow: ({ editor, query }) => editor.view.hasFocus() && /^[a-z0-9_+-]*$/i.test(query),
      items: ({ query }) => findEmoji(query),
      command: ({ editor, range, props }) => {
        editor.chain().focus().insertContentAt(range, props.emoji).run();
      },
      render: renderEmojiSuggestions,
    })];
  },
});

function renderEmojiSuggestions() {
  let current: SuggestionProps<EmojiOption, EmojiOption> | undefined;
  let menu: HTMLElement | undefined;
  let unmount: (() => void) | undefined;
  let selected = 0;

  const close = () => {
    const editorElement = current?.editor.view.dom;
    editorElement?.removeAttribute('aria-controls');
    editorElement?.removeAttribute('aria-activedescendant');
    unmount?.();
    unmount = undefined;
    menu = undefined;
    current = undefined;
  };

  const highlightSelection = () => {
    if (!current || !menu) return;
    for (const [index, option] of Array.from(menu.children).entries()) {
      option.setAttribute('aria-selected', String(index === selected));
    }
    current.editor.view.dom.setAttribute('aria-activedescendant', menu.children[selected].id);
  };

  const update = (props: SuggestionProps<EmojiOption, EmojiOption>) => {
    if (props.loading) {
      current = props;
      return;
    }
    if (props.items.length === 0) {
      close();
      return;
    }

    current = props;
    selected = 0;
    const editorElement = props.editor.view.dom;
    const document = editorElement.ownerDocument;
    if (!menu) {
      menu = document.createElement('div');
      menu.id = `${editorElement.id}-emoji-suggestions`;
      menu.className = 'notes-emoji-suggestions';
      menu.setAttribute('role', 'listbox');
      menu.setAttribute('aria-label', 'Emoji suggestions');
      // Keep the caret and keyboard focus in the editor when clicking a result.
      menu.addEventListener('mousedown', event => event.preventDefault());
      editorElement.setAttribute('aria-controls', menu.id);
    }
    const menuId = menu.id;
    menu.replaceChildren(...props.items.map((item, index) => {
      const option = document.createElement('div');
      option.id = `${menuId}-${index}`;
      option.setAttribute('role', 'option');
      option.textContent = `${item.emoji}  :${item.name}:`;
      option.addEventListener('click', () => {
        if (current === props) props.command(item);
      });
      return option;
    }));
    highlightSelection();
    unmount ??= props.mount(menu);
  };

  return {
    onStart: update,
    onUpdate: update,
    onExit: close,
    onKeyDown: ({ event }: { event: KeyboardEvent }) => {
      if (!current || !menu || current.loading || event.isComposing) return false;
      const { items, command } = current;
      if (event.key === 'Enter') {
        command(items[selected]);
        return true;
      }
      if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return false;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      selected = (selected + step + items.length) % items.length;
      highlightSelection();
      return true;
    },
  };
}
