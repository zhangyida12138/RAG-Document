import { TextSelection } from '@tiptap/pm/state';
import CodeBlockLowlight from '@tiptap/extension-code-block-lowlight';
import { ReactRenderer } from '@tiptap/react';
import { CodeLanguage, lowlight, type LanguageProps } from './CodeLanguage.tsx';
import 'highlight.js/styles/github.css';

export const HighlightCode = CodeBlockLowlight.extend({
  addNodeView() {
    return ({ editor, getPos, node }) => {
      const dom = document.createElement('pre');
      const choose = (language: string) => {
        const pos = getPos();
        if (editor.isEditable && pos !== undefined) {
          const tr = editor.state.tr.setNodeAttribute(pos, 'language', language);
          if (tr.selection.$head.start() !== pos + 1)
            tr.setSelection(TextSelection.create(tr.doc, pos + 1));
          editor.view.dispatch(tr);
          editor.view.focus();
        }
      };
      const props = (next: typeof node) => ({
        language: next.attrs.language || 'plaintext', disabled: !editor.isEditable, choose,
      });
      const picker = new ReactRenderer<unknown, LanguageProps>(CodeLanguage, {
        editor, props: props(node), className: 'code-language',
      });
      picker.element.contentEditable = 'false';
      const contentDOM = document.createElement('code');
      dom.append(picker.element, contentDOM);
      dom.dataset.blockId = node.attrs.blockId ?? '';
      return {
        dom, contentDOM,
        update(next) {
          if (next.type !== node.type) return false;
          dom.dataset.blockId = next.attrs.blockId ?? '';
          const nextProps = props(next);
          if (nextProps.language !== picker.props.language || nextProps.disabled !== picker.props.disabled)
            picker.updateProps(nextProps);
          return true;
        },
        destroy: () => picker.destroy(),
        stopEvent: event => picker.element.contains(event.target as Node),
        ignoreMutation: mutation => picker.element.contains(mutation.target),
      };
    };
  },
}).configure({ lowlight, defaultLanguage: 'plaintext' });
