import { useState } from 'react';
import { Popover, UnstyledButton } from '@mantine/core';
import { useEditorState, type Editor } from '@tiptap/react';
import { Check, ChevronDown, Heading1, Heading2, Heading3, Pilcrow } from 'lucide-react';
import { TEXT_TYPES, resolveTextTypeLevel, type TextTypeLevel } from './textTypes.ts';
import styles from './BlockEditor.module.css';

const icons = [Pilcrow, Heading1, Heading2, Heading3] as const;

/** 选区文本类型选择器：支持正文 / 一级标题 / 二级标题 / 三级标题。 */
export function TextTypeMenu({ editor }: { editor: Editor }) {
  const [opened, setOpened] = useState(false);
  const level = useEditorState({
    editor,
    selector: ({ editor: e }) => resolveTextTypeLevel((name, attrs) => e.isActive(name, attrs)),
  });
  const inCode = useEditorState({
    editor,
    selector: ({ editor: e }) => e.isActive('codeBlock'),
  });
  const current: TextTypeLevel = level ?? 0;
  const CurrentIcon = icons[current];
  const label = TEXT_TYPES.find(item => item.level === current)?.label ?? '正文';

  function apply(target: TextTypeLevel) {
    const chain = editor.chain().focus();
    if (target === 0) chain.setParagraph().run();
    else chain.setHeading({ level: target }).run();
    setOpened(false);
  }

  return (
    <Popover
      opened={opened && !inCode}
      onChange={setOpened}
      position="bottom-start"
      offset={4}
      withinPortal
      trapFocus={false}
      shadow="md"
      zIndex={1100}
    >
      <Popover.Target>
        <UnstyledButton
          type="button"
          className={styles.typeTrigger}
          aria-label={`文本类型：${label}`}
          title={inCode ? '代码块内不支持切换文本类型' : `文本类型：${label}`}
          aria-haspopup="menu"
          aria-expanded={opened && !inCode}
          disabled={inCode}
          onMouseDown={event => event.preventDefault()}
          onClick={() => { if (!inCode) setOpened(open => !open); }}
        >
          <CurrentIcon size={16} strokeWidth={1.8} />
          <span>{label}</span>
          <ChevronDown size={12} />
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown className={styles.typeMenu} role="menu" aria-label="文本类型">
        {TEXT_TYPES.map(item => {
          const Icon = icons[item.level];
          const active = item.level === current;
          return (
            <UnstyledButton
              key={item.level}
              type="button"
              role="menuitemradio"
              aria-checked={active}
              aria-pressed={active}
              className={styles.typeItem}
              onMouseDown={event => event.preventDefault()}
              onClick={() => apply(item.level)}
            >
              <Icon size={16} strokeWidth={1.8} />
              <span>{item.label}</span>
              <small>{item.hint}</small>
              {active && <Check size={14} />}
            </UnstyledButton>
          );
        })}
      </Popover.Dropdown>
    </Popover>
  );
}
