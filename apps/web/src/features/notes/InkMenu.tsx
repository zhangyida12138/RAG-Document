import { useState } from 'react';
import { message } from '../../components/message.tsx';
import { Button, ColorPicker, Group, Popover, TextInput, UnstyledButton, convertHsvaTo, parseColor } from '@mantine/core';
import { Check, ChevronDown, RotateCcw, X } from 'lucide-react';
import styles from './InkMenu.module.css';

const palette = [
  '#202938', '#475569', '#64748b', '#94a3b8', '#cbd5e1', '#e2e8f0', '#ffffff',
  '#991b1b', '#9a3412', '#854d0e', '#166534', '#115e59', '#1e40af', '#6b21a8',
  '#e03131', '#f76707', '#e5a000', '#2f9e44', '#0ca678', '#1664d9', '#9333ea',
  '#fda4af', '#fdba74', '#fde68a', '#86efac', '#5eead4', '#93c5fd', '#d8b4fe',
  '#ffe4e6', '#ffedd5', '#fef9c3', '#dcfce7', '#ccfbf1', '#dbeafe', '#f3e8ff',
];

type Props = {
  label: string;
  value: string;
  onChange: (color: string) => void;
  onReset?: () => void;
  compact?: boolean;
};

export function InkMenu({ label, value, onChange, onReset, compact }: Props) {
  const [opened, setOpened] = useState(false);
  const [custom, setCustom] = useState(false);
  const color = convertHsvaTo('hex', parseColor(value)).toLowerCase();
  const [draft, setDraft] = useState(color);
  const valid = /^#[0-9a-f]{6}$/i.test(draft);
  function apply(next: string) {
    if (!/^#[0-9a-f]{6}$/i.test(next)) return message.error('请输入六位十六进制色值，例如 #1664D9');
    setOpened(false);
    onChange(next);
  }
  return (
    <Popover opened={opened} onChange={setOpened} width={268} position="bottom-start"
      shadow="lg" radius="lg" offset={8} zIndex={1100} withinPortal
      middlewares={{ flip: true, shift: { padding: 8, crossAxis: true } }}>
      <Popover.Target>
        <UnstyledButton className={styles.trigger} title={label} aria-label={label}
          onMouseDown={e => e.preventDefault()}
          onClick={() => {
            setDraft(color);
            setCustom(false);
            setOpened(!opened);
          }}>
          {onReset ? <span className={styles.letter} style={{ borderColor: color }}>A</span>
            : <span className={styles.dot} style={{ background: color }} />}
          {!compact && label}
          <ChevronDown size={12} />
        </UnstyledButton>
      </Popover.Target>
      <Popover.Dropdown p={14} className={styles.panel}>
        <Group justify="space-between" mb={12}>
          <strong>{label}</strong>
          <Group gap={6}>
            <span className={styles.dot} style={{ background: color }} />
            <code>{color.toUpperCase()}</code>
            <UnstyledButton className={styles.close} aria-label="关闭调色板" onClick={() => setOpened(false)}>
              <X size={15} />
            </UnstyledButton>
          </Group>
        </Group>
        <div className={styles.grid}>
          {palette.map(hex => (
            <UnstyledButton key={hex} className={styles.tile} style={{ background: hex }}
              aria-label={hex} title={hex} aria-pressed={color === hex} onClick={() => apply(hex)}>
              {color === hex && <Check size={15} strokeWidth={3} />}
            </UnstyledButton>
          ))}
        </div>
        <Group justify="space-between" mt={12} gap={4}>
          <Button size="compact-xs" variant={custom ? 'light' : 'subtle'} aria-expanded={custom}
            leftSection={<span className={styles.wheel} />} onClick={() => setCustom(!custom)}>自定义颜色</Button>
          {onReset && <Button size="compact-xs" variant="subtle" color="gray" leftSection={<RotateCcw size={13} />}
            onClick={() => { setOpened(false); onReset(); }}>恢复默认</Button>}
        </Group>
        {custom && <>
          <ColorPicker mt="sm" fullWidth format="hex" value={valid ? draft : color} onChange={setDraft}
            saturationLabel="饱和度和明度" hueLabel="色相" />
          <Group mt="sm" gap={8} wrap="nowrap">
            <TextInput size="xs" aria-label="十六进制色值" value={draft} error={!valid} maxLength={7}
              leftSection={<span className={styles.dot} style={{ background: valid ? draft : color }} />}
              onChange={e => setDraft(e.currentTarget.value.replace(/^#?/, '#'))}
              onKeyDown={e => { if (e.key === 'Enter') { e.preventDefault(); apply(draft); } }} />
            <Button size="xs" onClick={() => apply(draft)}>应用</Button>
          </Group>
        </>}
      </Popover.Dropdown>
    </Popover>
  );
}

