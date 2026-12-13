import { useState } from 'react';
import { Button, Group, TextInput, Stack, NativeSelect, Text, ActionIcon } from '@mantine/core';
import { ArrowUp, ArrowDown, X } from 'lucide-react';
import { validSequence, type SequenceData } from '@ragdoc/contracts';
export function SequenceEditor({
  initial,
  save,
}: {
  initial: SequenceData;
  save: (d: SequenceData) => void;
}) {
  const [actors, setActors] = useState(initial.actors),
    [messages, setMessages] = useState(initial.messages);
  const options = actors.map((name, i) => ({ value: String(i), label: name || '参与者 ' + (i + 1) }));
  function move(i: number, j: number) {
    const next = [...messages];
    next.splice(j, 0, ...next.splice(i, 1));
    setMessages(next);
  }
  return (
    <Stack>
      <Group justify="space-between">
        <Text fw={600}>参与者</Text>
        <Button
          size="compact-sm"
          variant="light"
          disabled={actors.length >= 16}
          onClick={() => setActors([...actors, '参与者 ' + (actors.length + 1)])}
        >
          添加参与者
        </Button>
      </Group>
      <Group gap="xs">
        {actors.map((name, i) => {
          const used = messages.some((m) => m.from === i || m.to === i);
          return (
            <TextInput
              key={i}
              aria-label={'参与者 ' + (i + 1)}
              w={164}
              maxLength={24}
              value={name}
              onChange={(e) => setActors(actors.map((a, k) => (k === i ? e.currentTarget.value : a)))}
              rightSection={
                <ActionIcon
                  aria-label={'移除参与者 ' + (i + 1)}
                  title={used ? '先移除或修改相关消息' : '移除参与者'}
                  variant="subtle"
                  color="gray"
                  disabled={actors.length <= 2 || used}
                  onClick={() => {
                    setActors(actors.filter((_, k) => k !== i));
                    setMessages(
                      messages.map((m) => ({
                        ...m,
                        from: m.from > i ? m.from - 1 : m.from,
                        to: m.to > i ? m.to - 1 : m.to,
                      })),
                    );
                  }}
                >
                  <X size={14} />
                </ActionIcon>
              }
            />
          );
        })}
      </Group>
      <Text fw={600}>消息顺序</Text>
      {messages.map((m, i) => {
        const update = (patch: Partial<typeof m>) =>
          setMessages(messages.map((v, k) => (k === i ? { ...v, ...patch } : v)));
        return (
          <Group key={i} gap={6}>
            <Text size="sm" c="dimmed" w={22}>
              {i + 1}
            </Text>
            <NativeSelect
              w={110}
              aria-label={'发送方 ' + (i + 1)}
              data={options}
              value={String(m.from)}
              onChange={(e) => update({ from: +e.currentTarget.value })}
            />
            <Text>→</Text>
            <NativeSelect
              w={110}
              aria-label={'接收方 ' + (i + 1)}
              data={options}
              value={String(m.to)}
              onChange={(e) => update({ to: +e.currentTarget.value })}
            />
            <NativeSelect
              w={80}
              aria-label={'类型 ' + (i + 1)}
              data={['调用', '返回']}
              value={m.reply ? '返回' : '调用'}
              onChange={(e) => update({ reply: e.currentTarget.value === '返回' })}
            />
            <TextInput
              style={{ flex: '1 1 140px' }}
              aria-label={'消息 ' + (i + 1)}
              maxLength={80}
              value={m.label}
              onChange={(e) => update({ label: e.currentTarget.value })}
            />
            <ActionIcon
              aria-label={'上移消息 ' + (i + 1)}
              variant="subtle"
              disabled={!i}
              onClick={() => move(i, i - 1)}
            >
              <ArrowUp size={15} />
            </ActionIcon>
            <ActionIcon
              aria-label={'下移消息 ' + (i + 1)}
              variant="subtle"
              disabled={i === messages.length - 1}
              onClick={() => move(i, i + 1)}
            >
              <ArrowDown size={15} />
            </ActionIcon>
            <ActionIcon
              aria-label={'删除消息 ' + (i + 1)}
              variant="subtle"
              color="gray"
              onClick={() => setMessages(messages.filter((_, k) => k !== i))}
            >
              <X size={15} />
            </ActionIcon>
          </Group>
        );
      })}
      <Group justify="space-between">
        <Button
          variant="light"
          disabled={messages.length >= 100}
          onClick={() =>
            setMessages([
              ...messages,
              {
                from: messages.at(-1)?.to ?? 0,
                to: messages.at(-1)?.from ?? 1,
                label: '新消息',
                reply: false,
              },
            ])
          }
        >
          添加消息
        </Button>
        <Button disabled={!validSequence({ actors, messages })} onClick={() => save({ actors, messages })}>
          保存时序图
        </Button>
      </Group>
    </Stack>
  );
}
