import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import { ActionIcon, Button, Group, Menu, Modal, Portal } from '@mantine/core';
import { useMediaQuery } from '@mantine/hooks';
import { Bold, ImagePlus, Italic, Link2, List, Minus, Paperclip, Plus, Redo2, Smile, Underline, Undo2 } from 'lucide-react';
import type { Doc } from 'yjs';
import type { Editor } from '@tiptap/react';
import css from './WritingTools.module.css';
import { MEDIA_LIMIT, mediaTypes, referenceId, pageIcons as symbols } from '@ragdoc/contracts';
import { postJson } from '../../api/http.ts';
import { message } from '../../components/message.tsx';

const covers = [
  ['林间','linear-gradient(155deg,transparent 58%,#487967 58%),linear-gradient(28deg,#79a693 46%,#d0e3cc 46%)'],
  ['山岚','radial-gradient(circle at 70% 38%,#fbe5ae 0 6%,transparent 6.3%),linear-gradient(165deg,transparent 55%,#707e8a 55%),linear-gradient(20deg,#abb7c2 44%,#e6e0d8 44%)'],
  ['杏色','linear-gradient(120deg,#dfb397,#f2dbc0,#c99779)'],
  ['薄暮','linear-gradient(130deg,#797594,#c6b3ce,#e3c2af)'],
] as const;

export function PageStyle({doc, editable, noteId}:{doc:Doc;editable:boolean;noteId:string}) {
  const map=doc.getMap<number | string>('pageAppearance');
  const input = useRef<HTMLInputElement>(null);
  const [uploading, setUploading] = useState(false);
  async function upload(file: File) {
    if (!mediaTypes.image.includes(file.type) || !file.size || file.size > MEDIA_LIMIT)
      return message.error('请选择不超过 25 MB 的 PNG、JPEG、WebP 或 GIF 图片');
    setUploading(true);
    try {
      const { id } = await postJson<{id:string}>(
        '/api/notes/' + noteId + '/media?type=' + encodeURIComponent(file.type), file);
      if (input.current && !doc.isDestroyed) map.set('cover', id);
    } catch (error) {
      message.error((error as Error).message);
    } finally {
      setUploading(false);
    }
  }
  function subscribe(refresh:()=>void){map.observe(refresh);return ()=>map.unobserve(refresh)}
  const cover=useSyncExternalStore(subscribe,()=>map.get('cover')??-1);
  const icon=Number(useSyncExternalStore(subscribe,()=>map.get('icon')??-1));
  return <div className={css.decoration}>
    {typeof cover === 'string' && referenceId.test(cover) &&
      <img alt="自定义封面" className={css.cover} style={{display:'block',width:'100%',objectFit:'cover'}} src={'/api/media/'+cover}/>}
    {typeof cover === 'number' && covers[cover] && <div className={css.cover} style={{background:covers[cover][1]}}/>}
    {symbols[icon] && <div className={css.symbol}>{symbols[icon]}</div>}
    {editable && <Group gap={4} className={css.decorate} role="group" aria-label="文档外观">
      <Menu position="bottom-start" shadow="md"><Menu.Target>
        <Button size="compact-xs" variant="subtle" color="gray" leftSection={<Smile size={14}/>}>{icon<0?'添加图标':'更换图标'}</Button>
      </Menu.Target><Menu.Dropdown>
        <Group gap={2} w={180}>{symbols.map((v,i)=><Menu.Item w={34} p={5} key={v} onClick={()=>map.set('icon',i)}>{v}</Menu.Item>)}</Group>
        {icon>=0 && <Menu.Item onClick={()=>map.delete('icon')}>移除图标</Menu.Item>}
      </Menu.Dropdown></Menu>
      <Menu position="bottom-start" shadow="md"><Menu.Target>
        <Button loading={uploading} size="compact-xs" variant="subtle" color="gray" leftSection={<ImagePlus size={14}/>}>{cover===-1?'添加封面':'更换封面'}</Button>
      </Menu.Target><Menu.Dropdown>
        <Menu.Item leftSection={<ImagePlus size={16}/>} onClick={()=>input.current?.click()}>上传本地图片</Menu.Item>
        <Menu.Divider/>
        {covers.map(([name,bg],i)=><Menu.Item key={name} leftSection={<span style={{background:bg,width:56,height:24,borderRadius:5}}/>}
          onClick={()=>map.set('cover',i)}>{name}</Menu.Item>)}
        {cover!==-1 && <Menu.Item onClick={()=>map.delete('cover')}>移除封面</Menu.Item>}
      </Menu.Dropdown></Menu>
      <input hidden type="file" ref={input} accept={mediaTypes.image.join(',')} onChange={e=>{
        const file=e.currentTarget.files?.[0];
        e.currentTarget.value='';
        if(file) void upload(file);
      }}/>
    </Group>}
  </div>
}

export function MobileTools({editor,pick,link}:{editor:Editor;pick:()=>void;link:()=>void}) {
  const mobile=useMediaQuery('(max-width: 48em)') && (window.parent === window || navigator.maxTouchPoints>0);
  const [active,setActive]=useState(false);
  const ref=useRef<HTMLDivElement>(null);
  useEffect(()=>{
    if(!mobile)return;
    const viewport=window.visualViewport;
    function update(){
      setActive(editor.isFocused);
      if(ref.current && viewport)ref.current.style.bottom=Math.max(0,window.innerHeight-viewport.height-viewport.offsetTop)+'px';
    }
    editor.on('focus',update); editor.on('blur',update);
    viewport?.addEventListener('resize',update);viewport?.addEventListener('scroll',update);
    update();
    return ()=>{editor.off('focus',update);editor.off('blur',update);viewport?.removeEventListener('resize',update);viewport?.removeEventListener('scroll',update)}
  },[editor,mobile,active]);
  if(!mobile || !active)return null;
  const tools=[
    ['插入内容',Plus,()=>editor.chain().focus().insertContent('/').run()],
    ['插入媒体',Paperclip,pick], ['粗体',Bold,()=>editor.chain().focus().toggleBold().run()],
    ['斜体',Italic,()=>editor.chain().focus().toggleItalic().run()],
    ['下划线',Underline,()=>editor.chain().focus().toggleUnderline().run()],
    ['列表',List,()=>editor.chain().focus().toggleBulletList().run()],
    ['链接',Link2,link], ['撤销',Undo2,()=>editor.chain().focus().undo().run()],
    ['重做',Redo2,()=>editor.chain().focus().redo().run()],
  ] as const;
  return <Portal><div ref={ref} role="toolbar" aria-label="移动编辑工具" className={css.mobile}>
    {tools.map(([label,Icon,run])=><ActionIcon key={label} variant="subtle" size={36} color="gray" aria-label={label}
      onPointerDown={e=>e.preventDefault()} onClick={()=>run()}><Icon size={17}/></ActionIcon>)}
  </div></Portal>
}

export function ImageViewer({image,close}:{image:HTMLImageElement;close:()=>void}) {
  const [scale,zoom]=useState(1);
  function adjust(n:number){zoom(v=>Math.min(5,Math.max(.25,v+n)))}
  return <Modal opened onClose={close} size="90vw" centered title={image.alt||'预览图片'}>
    <div className={css.viewer} onWheel={e=>adjust(e.deltaY<0?.15:-.15)}>
      <img src={image.src} alt={image.alt} style={{width:scale*100+'%'}}/>
    </div>
    <Group justify="center" mt="xs">
      <ActionIcon aria-label="缩小图片" onClick={()=>adjust(-.25)}><Minus size={16}/></ActionIcon>
      <Button variant="subtle" onClick={()=>zoom(1)}>{Math.round(scale*100)}%</Button>
      <ActionIcon aria-label="放大图片" onClick={()=>adjust(.25)}><Plus size={16}/></ActionIcon>
    </Group>
  </Modal>
}
