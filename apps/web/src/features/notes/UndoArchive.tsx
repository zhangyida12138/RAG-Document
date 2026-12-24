import { useEffect, useState } from 'react';
import { Button, Group, Paper, Portal, Text } from '@mantine/core';
import { postJson } from '../../api/http.ts';
import { message } from '../../components/message.tsx';
const key = 'ragdoc.undo-archive';
export function rememberDeletion(id: string) {
  try { sessionStorage.setItem(key,JSON.stringify({id, until: Date.now()+15000})); } catch { /* trash remains available */ }
  window.dispatchEvent(new Event(key));
}
export function UndoArchive({refresh}: {refresh:()=>void}) {
  const [id,setId] = useState('');
  const [busy,setBusy] = useState(false);
  useEffect(()=>{
    let timer: number;
    function read(){
      try {
        const pending = JSON.parse(sessionStorage.getItem(key) ?? 'null');
        if(!pending || pending.until <= Date.now()) return;
        setId(pending.id);
        clearTimeout(timer);
        timer = window.setTimeout(()=>setId(''),pending.until-Date.now());
      } catch { /* unavailable */ }
    }
    read(); window.addEventListener(key,read);
    return ()=>{clearTimeout(timer);window.removeEventListener(key,read)};
  },[]);
  if(!id) return null;
  return <Portal><Paper role="status" withBorder shadow="md" px="md" py="xs" style={{position:'fixed', bottom:28,left:'50%', transform:'translateX(-50%)',zIndex:350}}>
    <Group wrap="nowrap"><Text size="sm" style={{whiteSpace:'nowrap'}}>已移入回收站</Text>
      <Button size="compact-sm" variant="light" loading={busy} onClick={async()=>{
        setBusy(true);
        try {
          await postJson('/api/trash',{id});
          setId(''); sessionStorage.removeItem(key); refresh();
        } catch(e){message.error((e as Error).message)}
        finally{setBusy(false)}
      }}>撤销</Button>
    </Group>
  </Paper></Portal>;
}
