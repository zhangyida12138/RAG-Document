import assert from 'node:assert/strict';
import { chromium } from 'playwright';
import { build } from 'vite';

// Run from repository root. Exercise the real hook and IndexedDB without a database.
const result = await build({
  configFile: false, logLevel: 'error',
  plugins: [{
    name: 'recovery-fixture', enforce: 'pre',
    resolveId(id) {
      if (id === 'fixture' || id === '../auth/session.tsx') return '\0' + id;
    },
    load(id) {
      if (id === '\0../auth/session.tsx') return "export function useSession(){return {state:{status:'authenticated',user:{id:'alice'}}}}";
      if (id === '\0fixture') return `
        import {createElement} from 'react';
        import {createRoot} from 'react-dom/client';
        import {useLive} from '/apps/web/src/features/notes/live.ts';
        window.sent = [];
        window.WebSocket = class {
          static OPEN = 1;
          readyState = 1;
          constructor(){ window.ws = this; }
          send(data){ if(typeof data !== 'string') sent.push(data); }
          close(code){ this.readyState = 3; queueMicrotask(()=>this.onclose({code})); }
          receive(message){ this.onmessage({data:JSON.stringify(message)}); }
        };
        function App({id}){ window.live = useLive(id); return null; }
        const root = createRoot(document.body);
        window.selectNote = id => root.render(createElement(App,{key:id,id}));
        selectNote('note');
      `;
    }
  }],
  build: {write:false, rollupOptions:{input:'fixture'}, minify:false}
});
const browser = await chromium.launch({channel:'chrome'});
try {
  const page = await browser.newPage();
  page.setDefaultTimeout(5000);
  page.on('pageerror', error => console.error(error));
  await page.route('http://localhost/**', route => route.fulfill({contentType:'text/html',body:'<body></body>'}));
  async function open(userId = 'alice', role = 'editor') {
    await page.goto('http://localhost/');
    await page.addScriptTag({type:'module',content:result.output[0].code});
    await page.waitForFunction(() => window.ws);
    await page.evaluate(({userId,role}) => ws.receive({initial:'AAA=',userId,role}), {userId,role});
  }
  await open();
  await page.waitForFunction(() => live.room);
  await page.evaluate(() => live.room.doc.getText('test').insert(0,'未保存'));
  await page.waitForFunction(() => sent.length === 1);
  await page.evaluate(() => ws.close(4009));
  await page.waitForFunction(() => live.blocked && live.exportDraft);
  await page.evaluate(() => live.retry());
  await page.waitForFunction(() => ws.readyState === 1);
  await page.evaluate(() => ws.receive({initial:'AAA=',userId:'alice',role:'editor'}));
  await page.waitForFunction(() => sent.length === 2);
  await page.evaluate(() => { window.old = ws; selectNote('other'); });
  await page.waitForFunction(() => ws !== old);
  await page.evaluate(() => {
    old.close(4009);
    ws.receive({initial:'AAA=',userId:'alice',role:'editor'});
  });
  await page.waitForFunction(() => live.room && live.otherPending.includes('note'));
  assert.equal(await page.evaluate(() => live.room.doc.getText('test').toString()), '');
  await open('bob');
  await page.waitForFunction(() => live.blocked);
  assert.equal(await page.evaluate(() => sent.length), 0);
  await open('alice','reader');
  await page.waitForFunction(() => live.blocked);
  assert.equal(await page.evaluate(() => sent.length), 0);
  await open();
  await page.waitForFunction(() => sent.length === 1);
  assert.equal(await page.evaluate(() => live.room.doc.getText('test').toString()), '未保存');
  await page.evaluate(() => {
    live.room.doc.getText('test').insert(3,'第二批');
    ws.receive({ack:true});
  });
  await page.waitForFunction(() => sent.length === 2 && live.pending);
  await page.evaluate(() => ws.close(1011));
  await page.waitForFunction(() => ws.readyState === 1);
  await page.evaluate(() => ws.receive({initial:'AAA=',userId:'alice',role:'editor'}));
  await page.waitForFunction(() => sent.length === 3);
  await page.evaluate(() => ws.receive({ack:true}));
  await page.waitForFunction(() => !live.pending);
  await open();
  await page.waitForFunction(() => live.room);
  assert.equal(await page.evaluate(() => sent.length), 0);
  console.log('Draft recovery passed');
} finally { await browser.close(); }
