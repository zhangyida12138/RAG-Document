import { useEffect, useRef, useState } from 'react';
import { useLocalStorage } from '@mantine/hooks';
import { ActionIcon, Button, Group, Menu, Text } from '@mantine/core';
import { Clock3, Star, FileText, PanelRight, PenTool, X, Plus } from 'lucide-react';
import type { UseDocumentResult } from './useDocument.ts';
import { useCan } from './permissions.ts';
import { currentSpaceId } from './api.ts';
import { useSession } from '../auth/session.tsx';
import ui from './WorkspaceTools.module.css';
import { message } from '../../components/message.tsx';
import { settleChanges } from './live.ts';
import { useFavorites } from './useFavorites.ts';

export const embedded = window.parent !== window && new URLSearchParams(location.search).has('pane');
declare global { interface Window { flushPane?: () => Promise<boolean> } }
export function useNavigation(doc: UseDocumentResult) {
  const { state } = useSession();
  const prefix = 'ragdoc.' + (state.status==='authenticated'? state.user.id : '') + '.' + currentSpaceId();
  const [recent, setRecent] = useLocalStorage<string[]>({key:prefix+'.recent',defaultValue:[]});
  const favorites = useFavorites(prefix + '.stars', doc.activeId);
  const [tabs,setTabs] = useState<string[]>([]);
  const [split,setSplit] = useState('');
  const frame = useRef<HTMLIFrameElement>(null);
  const closing = useRef('');
  const id = doc.activeId;
  useEffect(()=>{
    if(!id || !doc.draft) return;
    setRecent(prev=>[id,...prev.filter(n=>n!==id)].slice(0,16));
    const remove=closing.current;
    setTabs(prev=>{
      const next = prev.filter(n=>n!==remove);
      return next.includes(id)?next:[...next,id];
    });
    closing.current='';
  },[id, !!doc.draft]);
  useEffect(()=>{
    if(!embedded) return;
    window.flushPane=async()=> (await doc.saveNow()) && (await settleChanges());
    return ()=>{delete window.flushPane};
  },[doc.saveNow]);
  async function flush(){
    const child=frame.current?.contentWindow;
    if(!child) return true;
    try { if(await child.flushPane?.()) return true; } catch { /* navigation in progress */ }
    message.error('右侧文档仍在加载或保存，请稍后再试');
    return false;
  }
  const docs=doc.notes.filter(n=>!n.folder).map(n=>({...n, name: !n.name || n.name.startsWith('无标题') ? (n.id===id?doc.draft?.title:n.title) || n.name : n.name}));
  const byId=(key:string)=>docs.find(n=>n.id===key);
  function close(key:string){
    const rest=tabs.filter(n=>n!==key && byId(n));
    if(key!==id) setTabs(rest);
    else if(rest.length) {closing.current=key;void Promise.resolve(doc.selectNote(rest.at(-1)!)).then(()=>{if(closing.current===key && location.hash==='#'+key)closing.current=''});}
  }
  return {recent,...favorites,tabs,id,split,frame,flush,close,byId,docs,
    async openSplit(key:string){if(await flush()) setSplit(key)}};
}
type Nav = ReturnType<typeof useNavigation>;
export function QuickLinks({nav,doc,create,go}: {nav:Nav;doc:UseDocumentResult;create:boolean;go:()=>void}){
  const [section,show]=useState('');
  const can=useCan();
  return <>
    {create && <Group gap={2} wrap="nowrap">
      <button className={ui.nav} aria-label="新建" disabled={doc.creating} onClick={()=>{doc.createDocument();go()}}><Plus size={17}/>新建文档</button>
      {can('board') && <ActionIcon variant="subtle" color="gray" title="新建画板" aria-label="新建画板" onClick={()=>{void doc.createWith('无标题画板','ragdoc:canvas:1');go()}}><PenTool size={15}/></ActionIcon>}
    </Group>}
    {([['最近浏览',Clock3,nav.recent],['我的收藏',Star,nav.stars]] as const).map(([label,Icon,list])=>{
      const items=list.flatMap(k=>nav.byId(k)??[]);
      return <div key={label}><button className={ui.nav} aria-expanded={section===label} onClick={()=>{
        if (label === '我的收藏' && section !== label) nav.refreshStars();
        show(section===label?'':label);
      }}>
        <Icon size={16}/>{label}<kbd>{items.length || ''}</kbd></button>
        {section===label && <div className={ui.links}>{items.map(n=><button className={ui.nav} key={n.id} onClick={()=>{doc.selectNote(n.id);go()}}>
          <FileText size={14}/><span>{n.name||n.title}</span></button>)}
          {!items.length && <Text size="xs" c="dimmed" p="xs">{label==='我的收藏'?'点击标题旁的星标收藏文档':'暂无记录'}</Text>}
        </div>}
      </div>
    })}
  </>;
}
export function TabsBar({nav,doc}:{nav:Nav;doc:UseDocumentResult}){
  const bar=useRef<HTMLDivElement>(null);
  const items=nav.tabs.flatMap(k=>nav.byId(k)??[]);
  useEffect(()=>{bar.current?.querySelector('[data-active]')?.scrollIntoView({block:'nearest',inline:'nearest'})},[nav.id,items.length]);
  if(items.length<2 || embedded) return null;
  return <div ref={bar} className={ui.tabs} aria-label="打开的文档">{items.map(n=>
    <div className={ui.tab} key={n.id} data-active={n.id===nav.id || undefined}>
      <button aria-current={n.id===nav.id} onClick={()=>doc.selectNote(n.id)}><FileText size={14}/><span>{n.name||n.title}</span></button>
      <button aria-label={'关闭标签 '+(n.name||n.title)} onClick={()=>nav.close(n.id)}><X size={13}/></button>
    </div>)}</div>;
}
export function SplitControl({nav}:{nav:Nav}){
  return <Menu position="bottom-end" shadow="md" width={240}>
    <Menu.Target><ActionIcon color="gray" variant="subtle" title="分屏" aria-label="分屏"><PanelRight size={16}/></ActionIcon></Menu.Target>
    <Menu.Dropdown mah="55dvh" style={{overflowY:'auto'}}><Menu.Label>在另一侧打开</Menu.Label>
      {nav.docs.filter(n=>n.id!==nav.id).map(n=><Menu.Item key={n.id} onClick={()=>void nav.openSplit(n.id)}>{n.name||n.title}</Menu.Item>)}
      {nav.docs.length<2 && <Menu.Label>先创建第二篇文档</Menu.Label>}
    </Menu.Dropdown>
  </Menu>
}
export function SecondPane({nav}:{nav:Nav}){
  if(!nav.split || embedded) return null;
  const params=new URLSearchParams(location.search);
  params.set('pane','1');
  return <div className={ui.secondary}>
    <Group justify="space-between" wrap="nowrap" px="sm" py={4}>
      <Text size="sm" truncate>{nav.byId(nav.split)?.name || nav.byId(nav.split)?.title}</Text>
      <Button size="compact-xs" variant="subtle" color="gray" onClick={()=>void nav.openSplit('')}>关闭分屏</Button>
    </Group>
    <iframe title="分屏文档" ref={nav.frame} src={'/?'+params+'#'+nav.split}/>
  </div>
}
