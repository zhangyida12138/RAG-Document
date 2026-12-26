import { useState, type ReactNode } from 'react';
import { Group, Kbd, SegmentedControl, Slider, Stack, Text, TextInput, useMantineColorScheme } from '@mantine/core';
import { BookOpen, Database, Keyboard, LockKeyhole, LogOut, MonitorSmartphone, Palette, Search, UserRound, Users } from 'lucide-react';
import { Profile } from './Profile.tsx';
import { AuthorizedApps } from '../../pages/OAuth.tsx';
import { ShieldCheck } from 'lucide-react';
import { AccountPassword } from './AccountPassword.tsx';
import { OtherLogin } from '../auth/OtherLogin.tsx';
import { FontSettings } from './Fonts.tsx';
import { useSession } from '../auth/session.tsx';
import { keyGuide, useWritingPreferences } from './preferences.ts';
import styles from './WorkspaceTools.module.css';

const sections = [
  ['个人资料', UserRound], ['账号与安全', LockKeyhole], ['已授权应用', ShieldCheck], ['外观', Palette], ['编辑器', BookOpen],
  ['快捷键', Keyboard], ['会话与设备', MonitorSmartphone], ['工作空间', Users], ['数据管理', Database],
] as const;
export type Page = typeof sections[number][0];
export function SettingsCenter({ page, select, logout, children, spaces, data }: {
  page: Page; select: (page: Page) => void; logout: () => void; children: ReactNode; spaces: ReactNode; data: ReactNode;
}) {
  const { state } = useSession();
  const { colorScheme, setColorScheme } = useMantineColorScheme();
  const { width, setWidth, size, setSize, line, setLine } = useWritingPreferences();
  const [query, setQuery] = useState('');
  const matches = keyGuide.filter(pair => pair.join(' ').toLowerCase().includes(query.trim().toLowerCase()));
  return <div className={styles.settings}>
    <div className={styles.rail} role="menu" aria-label="设置分类">
      {sections.map(([label, Icon]) => <button type="button" key={label} role="menuitem"
        aria-current={page === label} onClick={() => select(label)}><Icon size={16}/>{label}</button>)}
      <button type="button" role="menuitem" onClick={logout}><LogOut size={16}/>退出登录</button>
    </div>
    <Stack className={styles.detail}>
      <Text fw={650} size="lg">{page}</Text>
      {page === '个人资料' && <Profile/>}
      {page === '已授权应用' && <AuthorizedApps/>}
      {page === '账号与安全' && <>
        {state.status === 'authenticated' && !state.user.email.endsWith('@phone.invalid') &&
          <Text size="sm">登录邮箱　{state.user.email}</Text>}
        <details open><summary>修改密码</summary><AccountPassword/></details>
        <details><summary>绑定手机号</summary><OtherLogin bind/></details>
      </>}
      {page === '外观' && <>
        <SegmentedControl value={colorScheme} fullWidth onChange={v => setColorScheme(v as typeof colorScheme)}
          data={[{ value:'light', label:'白天模式' }, { value:'dark', label:'夜间模式' }, { value:'auto', label:'跟随系统' }]}/>
        <Text fw={600} size="sm">字体管理</Text><FontSettings/>
      </>}
      {page === '编辑器' && <>
        <Text size="sm">页面宽度</Text>
        <SegmentedControl value={width} onChange={setWidth} data={[{value:'normal',label:'标准'}, {value:'wide',label:'宽屏'}, {value:'full',label:'全宽'}]}/>
        <Text size="sm">正文字号　{size} px</Text>
        <Slider aria-label="正文字号" min={14} max={22} value={size} onChange={setSize}/>
        <Text size="sm">段落行高　{line}</Text>
        <Slider aria-label="段落行高" min={1.4} max={2.2} step={0.1} value={line} onChange={setLine}/>
        <Text p="md" bg="var(--app-bg)" style={{fontSize:size,lineHeight:line}}>写下第一个想法。<br/>这里预览正文的字号和行距。</Text>
      </>}
      {page === '快捷键' && <>
        <TextInput aria-label="搜索快捷键" placeholder="搜索操作或按键" leftSection={<Search size={15}/>} value={query} onChange={e=>setQuery(e.currentTarget.value)}/>
        <Text size="xs" c="dimmed">Mac 上使用 ⌘ 代替 Ctrl，重做使用 ⌘ Shift Z。</Text>
        {matches.map(([label,keys])=><Group key={label} justify="space-between"><Text size="sm">{label}</Text><Kbd>{keys}</Kbd></Group>)}
        {!matches.length && <Text size="sm">没有匹配的快捷键</Text>}
      </>}
      {page === '会话与设备' && children}
      {page === '工作空间' && spaces}
      {page === '数据管理' && data}
    </Stack>
  </div>;
}
