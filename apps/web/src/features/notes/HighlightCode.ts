import { TextSelection } from '@tiptap/pm/state';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { all, createLowlight } from 'lowlight';
import 'highlight.js/styles/github.css';

const lowlight = createLowlight(all);
const names: Record<string, string> = {
  plaintext: '纯文本', cpp: 'C++', csharp: 'C#', javascript: 'JavaScript', typescript: 'TypeScript',
  xml: 'HTML / XML', bash: 'Bash', python: 'Python', sql: 'SQL', json: 'JSON', css: 'CSS',
};
const languages = [...new Set([...Object.keys(names), ...lowlight.listLanguages().sort()])];

export const HighlightCode = CodeBlockLowlight.extend({
  addNodeView() {
    return ({ editor, getPos, node }) => {
      const dom = document.createElement('pre');
      const select = document.createElement('select');
      select.contentEditable = 'false';
      select.setAttribute('aria-label', '代码块语言');
      const contentDOM = document.createElement('code');
      dom.append(select, contentDOM);
      const update = (next: typeof node) => {
        if (next.type !== node.type) return false;
        dom.dataset.blockId = next.attrs.blockId ?? '';
        const language = next.attrs.language || 'plaintext';
        if (!select.options.length) {
          for (const id of languages) select.add(new Option(names[id] ?? id, id));
        }
        select.value = language;
        if (!select.value) select.add(new Option(language, language, false, true));
        select.disabled = !editor.isEditable;
        return true;
      };
      update(node);
      select.onchange = () => {
        const pos = getPos();
        if (editor.isEditable && pos !== undefined) {
          const tr = editor.state.tr.setNodeAttribute(pos, 'language', select.value);
          if (tr.selection.$head.start() !== pos + 1)
            tr.setSelection(TextSelection.create(tr.doc, pos + 1));
          editor.view.dispatch(tr);
          editor.view.focus();
        }
      };
      return { dom, contentDOM, update, stopEvent: event => event.target === select,
        ignoreMutation: mutation => select.contains(mutation.target) };
    };
  },
}).configure({ lowlight, defaultLanguage: 'plaintext' });
