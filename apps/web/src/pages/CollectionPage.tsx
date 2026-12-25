import type { ReactNode } from 'react';
import { pageIcons } from '@ragdoc/contracts';
import { Link } from 'react-router-dom';
import { Button, Container, Group, Paper, Stack, Text, Title } from '@mantine/core';
import { ArrowLeft, FileText, Folder, Library, PenTool, SearchX, Trash2 } from 'lucide-react';
import styles from './CollectionPage.module.css';

type Section = 'library' | 'trash' | 'admin';
const headings = {
  library: ['我的知识库', '浏览和整理知识库、文档与画板'],
  trash: ['回收站', '查找和恢复已删除的文档、目录与画板'],
  admin: ['管理中心', '管理用户权限与账号状态，查看、删除和恢复全站文章'],
};

function Illustration({ section }: { section: Section }) {
  return (
    <svg
      className={styles.art}
      aria-hidden="true"
      viewBox="0 0 200 96"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.7"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <circle cx="105" cy="49" r="44" fill="currentColor" opacity=".07" stroke="none" />
      <path d="M17 83h151m6 0h9M32 38v10m-5-5h10m116-26v14m-7-7h14" opacity=".5" />
      <g fill="var(--app-surface)">
        {section === 'library' ? (
          <>
            <rect x="50" y="24" width="19" height="59" rx="3" />
            <rect x="69" y="12" width="23" height="71" rx="3" fill="var(--art-fill)" />
            <rect x="92" y="32" width="14" height="51" rx="2" />
            <path d="M55 33h9m-9 4h9m-9 35h9M69 22h23M69 65h23M69 70h23m7-28v16" />
            <g transform="rotate(-19 135 82)">
              <rect x="128" y="22" width="19" height="61" rx="3" />
              <path d="M128 30h19m-19 43h19m-10-31v13" />
            </g>
          </>
        ) : section === 'trash' ? (
          <>
            <g transform="rotate(-15 90 50)">
              <rect x="65" y="14" width="50" height="54" rx="4" />
              <path d="M75 25h27m-27 7h18" />
            </g>
            <path d="M50 60l10-19h78l10 19" fill="var(--art-fill)" />
            <path d="M50 60h32l6 9h22l6-9h32v19q0 4-4 4H54q-4 0-4-4Z" />
            <path d="M117 28a13 13 0 1 1 13 13m-13-21v9h9" />
          </>
        ) : (
          <>
            <rect x="41" y="14" width="102" height="69" rx="7" />
            <path d="M41 30h102M50 22h2m5 0h2m5 0h2M53 46h57M53 58h57M53 70h57" />
            <circle cx="69" cy="46" r="4" />
            <circle cx="94" cy="58" r="4" />
            <circle cx="77" cy="70" r="4" />
            <path d="M140 37l22 8v13q0 16-22 25-22-9-22-25V45Z" fill="var(--art-fill)" />
            <path d="M131 59l6 6 12-13" />
          </>
        )}
      </g>
      {section !== 'admin' && (
        <path d="M166 56q0 14-10 21m9-13q-9-2-9-10 9 2 9 10Zm-2 6q10 0 12-9-9 0-12 9Z" />
      )}
    </svg>
  );
}

export function CollectionPage({
  section,
  link,
  children,
}: {
  section: Section;
  link?: 'trash' | 'library';
  children: ReactNode;
}) {
  const [title, description] = headings[section];
  return (
    <Container size={1040} className={styles.page}>
      <Group justify="space-between" wrap="nowrap" component="nav">
        <Button
          component={Link}
          to="/"
          variant="subtle"
          color="gray"
          px={6}
          leftSection={<ArrowLeft size={16} />}
        >
          返回工作区
        </Button>
        {link && (
          <Button
            component={Link}
            to={'/' + link}
            variant="default"
            size="sm"
            leftSection={link === 'trash' ? <Trash2 size={15} /> : <Library size={15} />}
          >
            {headings[link][0]}
          </Button>
        )}
      </Group>
      <header className={styles.header}>
        <div>
          <Title order={2}>{title}</Title>
          <Text size="sm" c="dimmed" mt={6}>
            {description}
          </Text>
        </div>
        <Illustration section={section} />
      </header>
      <Paper className={styles.panel} withBorder>
        {children}
      </Paper>
    </Container>
  );
}

export function ItemIcon({ folder, board, icon }: { folder?: boolean; board?: boolean; icon?: number | null }) {
  const Icon = folder ? Folder : board ? PenTool : FileText;
  return (
    <span className={styles.icon} data-kind={folder ? 'folder' : board ? 'board' : 'file'}>
      {icon != null && pageIcons[icon] ? <span aria-hidden="true" style={{fontSize:20}}>{pageIcons[icon]}</span>
        : <Icon size={19} strokeWidth={1.8} />}
    </span>
  );
}

export function EmptyList({ children, trash }: { children: ReactNode; trash?: boolean }) {
  const Icon = trash ? Trash2 : SearchX;
  return (
    <Stack align="center" gap="sm" py={72} c="dimmed">
      <Icon size={36} strokeWidth={1.4} />
      <Text size="sm">{children}</Text>
    </Stack>
  );
}
