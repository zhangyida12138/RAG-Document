import { Select } from '@mantine/core';
import { createLowlight } from 'lowlight';
import { useSyncExternalStore } from 'react';

export const lowlight = createLowlight();
const listeners = new Set<() => void>();
let loading: Promise<void> | undefined;
export function loadLanguages() {
  return (loading ??= import('./grammars.ts')
    .then(({ all }) => {
      lowlight.register(all);
      languages = languageOptions();
      listeners.forEach((notify) => notify());
    })
    .catch((error) => {
      loading = undefined;
      throw error;
    }));
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => {
    listeners.delete(notify);
  };
}
const names: Record<string, string> = {
  plaintext: '纯文本',
  cpp: 'C++',
  csharp: 'C#',
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  xml: 'HTML / XML',
  bash: 'Bash',
  python: 'Python',
  sql: 'SQL',
  json: 'JSON',
  css: 'CSS',
};
const aliases: Record<string, string> = {
  javascript: 'js jsx',
  typescript: 'ts tsx',
  python: 'py',
  bash: 'sh shell',
  plaintext: 'text txt',
  markdown: 'md',
  ruby: 'rb',
  rust: 'rs',
  yaml: 'yml',
};
const languageOptions = () =>
  [...new Set([...Object.keys(names), ...lowlight.listLanguages().sort()])].map((value) => ({
    value,
    label: names[value] ?? value,
  }));
let languages = languageOptions();

export type LanguageProps = {
  language: string;
  disabled: boolean;
  choose: (value: string) => void;
};

export function CodeLanguage({ language, disabled, choose }: LanguageProps) {
  const options = useSyncExternalStore(subscribe, () => languages);
  const data = options.some((item) => item.value === language)
    ? options
    : [{ value: language, label: language }, ...options];
  return (
    <Select
      aria-label="代码块语言"
      size="xs"
      searchable
      selectFirstOptionOnChange
      allowDeselect={false}
      disabled={disabled}
      value={language}
      data={data}
      nothingFoundMessage="未找到匹配的语言"
      onChange={(value) => {
        if (value) choose(value);
      }}
      onFocus={(event) => event.currentTarget.select()}
      filter={({ options, search }) => {
        const query = search.trim().toLowerCase();
        return options.filter(
          (item) =>
            'value' in item &&
            (item.label.toLowerCase().includes(query) ||
              item.value.toLowerCase().includes(query) ||
              aliases[item.value]?.split(' ').includes(query)),
        );
      }}
    />
  );
}
