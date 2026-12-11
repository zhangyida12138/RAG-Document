/**
 * 笔记（文档）REST：docs/implementation-gap.md §4 的验收用例。
 * 全部走真实 HTTP + 内存存储；「重启」用同一份 stores 再起一个 app 实例模拟。
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  CSRF_HEADER_NAME,
  NOTE_CONTENT_MAX_LENGTH,
  NOTE_DEFAULT_TITLE,
  NOTE_TITLE_MAX_LENGTH,
} from '@ragdoc/contracts';
import type { ApiErrorBody, NoteRecord, NoteSummary } from '@ragdoc/contracts';
import { createApp } from '../src/app.ts';
import type { AppConfig } from '../src/config.ts';
import type { Stores } from '../src/store/types.ts';
import { TEST_PASSWORD, createTestServer } from './helpers.ts';
import type { TestServer } from './helpers.ts';

async function register(server: TestServer, email: string): Promise<void> {
  const csrfToken = await server.ensureCsrf();
  const response = await server.request('/api/auth/register', {
    method: 'POST',
    body: { email, password: TEST_PASSWORD },
    headers: { [CSRF_HEADER_NAME]: csrfToken },
  });
  assert.equal(response.status, 201);
}

/** 带上当前 CSRF 头的写请求。 */
async function send(
  server: TestServer,
  method: string,
  path: string,
  body?: unknown,
): Promise<Response> {
  const csrfToken = await server.ensureCsrf();
  return server.request(path, { method, body, headers: { [CSRF_HEADER_NAME]: csrfToken } });
}

async function createNote(server: TestServer, body?: Record<string, unknown>): Promise<NoteRecord> {
  const response = await send(server, 'POST', '/api/notes', body);
  assert.equal(response.status, 201, '新建文档应返回 201');
  const parsed = (await response.json()) as { note: NoteRecord };
  return parsed.note;
}

async function listNotes(server: TestServer): Promise<NoteSummary[]> {
  const response = await server.request('/api/notes');
  assert.equal(response.status, 200);
  const parsed = (await response.json()) as { notes: NoteSummary[] };
  return parsed.notes;
}

/** PATCH /api/notes/:id/tree：同级重排（index）+ 缩进（parentId）。 */
async function moveNote(
  server: TestServer,
  id: string,
  body: Record<string, unknown>,
): Promise<Response> {
  return send(server, 'PATCH', `/api/notes/${id}/tree`, body);
}

/** 用同一份 stores 再起一个 app 实例（只关 http server，不关 stores），模拟服务重启。 */
async function restartApp(
  config: AppConfig,
  stores: Stores,
): Promise<{ request: (path: string, init?: RequestInit) => Promise<Response>; close: () => Promise<void> }> {
  const app = createApp({ config, stores });
  await new Promise<void>((resolve, reject) => {
    app.server.once('error', reject);
    app.server.listen(0, '127.0.0.1', () => {
      app.server.off('error', reject);
      resolve();
    });
  });
  const address = app.server.address();
  if (address === null || typeof address === 'string') {
    throw new Error('无法获取重启实例的监听地址');
  }
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    request: (path, init) => fetch(`${baseUrl}${path}`, init),
    close: async () => {
      app.server.closeAllConnections();
      await new Promise<void>((resolve) => {
        app.server.close(() => resolve());
      });
    },
  };
}

describe('笔记鉴权', () => {
  it('未登录：列表 / 读取 / 新建 / 保存 / 删除全部 401 UNAUTHENTICATED', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    const list = await server.request('/api/notes');
    assert.equal(list.status, 401);
    assert.equal(((await list.json()) as ApiErrorBody).error.code, 'UNAUTHENTICATED');

    const read = await server.request('/api/notes/00000000-0000-4000-8000-000000000000');
    assert.equal(read.status, 401);
    assert.equal(((await read.json()) as ApiErrorBody).error.code, 'UNAUTHENTICATED');

    // 写操作先过全局 CSRF 中间件，因此这里要带上合法 CSRF 头才能走到会话校验
    const created = await send(server, 'POST', '/api/notes', { title: '匿名' });
    assert.equal(created.status, 401);
    assert.equal(((await created.json()) as ApiErrorBody).error.code, 'UNAUTHENTICATED');

    const patched = await send(server, 'PATCH', '/api/notes/00000000-0000-4000-8000-000000000000', {
      title: '匿名',
    });
    assert.equal(patched.status, 401);
    assert.equal(((await patched.json()) as ApiErrorBody).error.code, 'UNAUTHENTICATED');

    const deleted = await send(server, 'DELETE', '/api/notes/00000000-0000-4000-8000-000000000000');
    assert.equal(deleted.status, 401);
    assert.equal(((await deleted.json()) as ApiErrorBody).error.code, 'UNAUTHENTICATED');
  });

  it('写操作缺 X-CSRF-Token → 403 CSRF_INVALID', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const response = await server.request('/api/notes', {
      method: 'POST',
      body: { title: '缺 CSRF' },
    });
    assert.equal(response.status, 403);
    assert.equal(((await response.json()) as ApiErrorBody).error.code, 'CSRF_INVALID');
  });
});

describe('笔记主路径', () => {
  it('新建（空 body）→ 标题缺省「无标题文档」，列表立即可见', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const note = await createNote(server);

    assert.equal(note.title, NOTE_DEFAULT_TITLE);
    assert.equal(note.content, '');
    assert.equal(note.archivedAt, null);
    assert.match(note.id, /^[0-9a-f-]{36}$/);

    const notes = await listNotes(server);
    assert.equal(notes.length, 1);
    assert.equal(notes[0]?.id, note.id);
    assert.deepEqual(Object.keys(notes[0] ?? {}).sort(), [
      'createdAt',
      'id',
      'parentId',
      'sortOrder',
      'title',
      'updatedAt',
    ]);
    assert.equal(note.parentId, null);
    assert.equal(note.sortOrder, 0);
  });

  it('读取单个文档返回正文；列表按 sort_order 返回同级顺序', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const first = await createNote(server, { title: '甲', content: '正文甲' });
    const second = await createNote(server, { title: '乙', content: '正文乙' });

    const read = await server.request(`/api/notes/${first.id}`);
    assert.equal(read.status, 200);
    const readBody = (await read.json()) as { note: NoteRecord };
    assert.equal(readBody.note.title, '甲');
    assert.equal(readBody.note.content, '正文甲');
    assert.equal(readBody.note.ownerId.length > 0, true);

    // 保存「乙」后 updated_at 必须前进；列表位置由 sort_order 决定，不随保存变化
    const saved = await send(server, 'PATCH', `/api/notes/${second.id}`, { content: '正文乙-改' });
    assert.equal(saved.status, 200);
    const savedBody = (await saved.json()) as { note: NoteRecord };
    assert.ok(
      new Date(savedBody.note.updatedAt).getTime() > new Date(second.updatedAt).getTime(),
      '保存后 updated_at 必须前进',
    );

    const notes = await listNotes(server);
    assert.deepEqual(
      notes.map((item) => item.id),
      [first.id, second.id],
    );
    assert.deepEqual(
      notes.map((item) => item.sortOrder),
      [0, 1],
    );
  });

  it('PATCH 只改传入字段，内容持久可再读', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const note = await createNote(server, { title: '标题', content: '初始正文' });

    const patched = await send(server, 'PATCH', `/api/notes/${note.id}`, { content: '改后的正文' });
    assert.equal(patched.status, 200);
    const patchedBody = (await patched.json()) as { note: NoteRecord };
    assert.equal(patchedBody.note.title, '标题', '未传 title 时标题不变');
    assert.equal(patchedBody.note.content, '改后的正文');
    assert.ok(
      new Date(patchedBody.note.updatedAt).getTime() > new Date(note.updatedAt).getTime(),
      'updated_at 必须前进',
    );

    const reread = await server.request(`/api/notes/${note.id}`);
    const rereadBody = (await reread.json()) as { note: NoteRecord };
    assert.equal(rereadBody.note.content, '改后的正文');
  });

  it('同一毫秒内连续保存 → updated_at 依然严格递增', async (t) => {
    // 冻结时钟：两次保存拿到的 ctx.now 完全相同，适配器必须自己保证前进
    const server = await createTestServer({ config: { now: () => 1_700_000_000_000 } });
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const note = await createNote(server, { title: '冻结时钟' });

    const first = await send(server, 'PATCH', `/api/notes/${note.id}`, { content: 'v1' });
    const firstBody = (await first.json()) as { note: NoteRecord };
    const second = await send(server, 'PATCH', `/api/notes/${note.id}`, { content: 'v2' });
    const secondBody = (await second.json()) as { note: NoteRecord };

    assert.ok(
      new Date(secondBody.note.updatedAt).getTime() > new Date(firstBody.note.updatedAt).getTime(),
      '同一毫秒内保存也必须能看出变化',
    );
  });

  it('重启（新 app 实例 + 同一 store）后仍能读取', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const note = await createNote(server, { title: '重启前', content: '需要活下来' });

    const restarted = await restartApp(server.config, server.stores);
    try {
      const cookie = server.jar.header() ?? '';
      const response = await restarted.request(`/api/notes/${note.id}`, { headers: { cookie } });
      assert.equal(response.status, 200);
      const body = (await response.json()) as { note: NoteRecord };
      assert.equal(body.note.title, '重启前');
      assert.equal(body.note.content, '需要活下来');
    } finally {
      await restarted.close();
    }
  });
});

describe('笔记校验与所有者隔离', () => {
  it('跨用户访问 → 404 NOTE_NOT_FOUND（读取、保存、删除都不可）', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const note = await createNote(server, { title: 'Alice 的文档', content: '私有' });

    // 换一个用户：清空 Cookie 罐后注册 bob
    server.jar.clear();
    await register(server, 'bob@example.com');

    const read = await server.request(`/api/notes/${note.id}`);
    assert.equal(read.status, 404);
    assert.equal(((await read.json()) as ApiErrorBody).error.code, 'NOTE_NOT_FOUND');

    const patched = await send(server, 'PATCH', `/api/notes/${note.id}`, { content: '篡改' });
    assert.equal(patched.status, 404);
    assert.equal(((await patched.json()) as ApiErrorBody).error.code, 'NOTE_NOT_FOUND');

    const deleted = await send(server, 'DELETE', `/api/notes/${note.id}`);
    assert.equal(deleted.status, 404);
    assert.equal(((await deleted.json()) as ApiErrorBody).error.code, 'NOTE_NOT_FOUND');

    const list = await listNotes(server);
    assert.equal(list.length, 0, '他人文档不能出现在列表里');
  });

  it('不存在或非法 id → 404 NOTE_NOT_FOUND', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');

    const missing = await server.request('/api/notes/00000000-0000-4000-8000-000000000000');
    assert.equal(missing.status, 404);
    assert.equal(((await missing.json()) as ApiErrorBody).error.code, 'NOTE_NOT_FOUND');

    const malformed = await server.request('/api/notes/not-a-uuid');
    assert.equal(malformed.status, 404);
    assert.equal(((await malformed.json()) as ApiErrorBody).error.code, 'NOTE_NOT_FOUND');
  });

  it('标题 / 正文超长 → 400 VALIDATION_ERROR 且 details 指向字段', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');

    const longTitle = await send(server, 'POST', '/api/notes', {
      title: 'x'.repeat(NOTE_TITLE_MAX_LENGTH + 1),
    });
    assert.equal(longTitle.status, 400);
    const longTitleBody = (await longTitle.json()) as ApiErrorBody;
    assert.equal(longTitleBody.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(
      longTitleBody.error.details?.map((item) => item.field),
      ['title'],
    );

    const note = await createNote(server, { title: '正常' });
    const longContent = await send(server, 'PATCH', `/api/notes/${note.id}`, {
      content: 'x'.repeat(NOTE_CONTENT_MAX_LENGTH + 1),
    });
    assert.equal(longContent.status, 400);
    const longContentBody = (await longContent.json()) as ApiErrorBody;
    assert.equal(longContentBody.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(
      longContentBody.error.details?.map((item) => item.field),
      ['content'],
    );
  });

  it('空 PATCH body → 400 VALIDATION_ERROR', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const note = await createNote(server, { title: '空保存' });

    const empty = await send(server, 'PATCH', `/api/notes/${note.id}`);
    assert.equal(empty.status, 400);
    const emptyBody = (await empty.json()) as ApiErrorBody;
    assert.equal(emptyBody.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(
      emptyBody.error.details?.map((item) => item.field),
      ['body'],
    );

    const noFields = await send(server, 'PATCH', `/api/notes/${note.id}`, {});
    assert.equal(noFields.status, 400);
    const noFieldsBody = (await noFields.json()) as ApiErrorBody;
    assert.equal(noFieldsBody.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(
      noFieldsBody.error.details?.map((item) => item.field),
      ['body'],
    );
  });

  it('保留字路径不受 :id 影响：未知路径仍是 404 NOT_FOUND', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');

    const unknown = await server.request('/api/notes/00000000-0000-4000-8000-000000000000/comments');
    assert.equal(unknown.status, 404);
    assert.equal(((await unknown.json()) as ApiErrorBody).error.code, 'NOT_FOUND');

    // 静态路径的方法不匹配仍走 405，不被动态路由吞掉（写方法需先过 CSRF 中间件）
    const wrongMethod = await send(server, 'DELETE', '/api/notes');
    assert.equal(wrongMethod.status, 405);
    assert.equal(((await wrongMethod.json()) as ApiErrorBody).error.code, 'METHOD_NOT_ALLOWED');
  });
});

describe('文档树（拖拽重排 / 缩进）', () => {
  it('同级重排：移动到 index 0 后列表顺序与 sort_order 一起更新', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const first = await createNote(server, { title: '甲' });
    const second = await createNote(server, { title: '乙' });
    const third = await createNote(server, { title: '丙' });

    // 新建默认追加到末尾：sort_order 0,1,2
    assert.deepEqual(
      (await listNotes(server)).map((item) => item.sortOrder),
      [0, 1, 2],
    );

    const moved = await moveNote(server, third.id, { parentId: null, index: 0 });
    assert.equal(moved.status, 200);
    const movedBody = (await moved.json()) as { note: NoteRecord };
    assert.equal(movedBody.note.parentId, null);
    assert.equal(movedBody.note.sortOrder, 0);
    assert.ok(
      new Date(movedBody.note.updatedAt).getTime() > new Date(third.updatedAt).getTime(),
      '移动会刷新被移动行的 updated_at',
    );

    const notes = await listNotes(server);
    assert.deepEqual(
      notes.map((item) => item.id),
      [third.id, first.id, second.id],
    );
    assert.deepEqual(
      notes.map((item) => item.sortOrder),
      [0, 1, 2],
    );
  });

  it('缩进成子节点：parentId / sortOrder 正确，越界 index 按 clamp 追加到末尾', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const parent = await createNote(server, { title: '父' });
    const child = await createNote(server, { title: '子一' });
    const sibling = await createNote(server, { title: '子二' });

    const firstMove = await moveNote(server, child.id, { parentId: parent.id, index: 0 });
    assert.equal(firstMove.status, 200);
    const firstBody = (await firstMove.json()) as { note: NoteRecord };
    assert.equal(firstBody.note.parentId, parent.id);
    assert.equal(firstBody.note.sortOrder, 0);

    // index 越界（99 > 子节点数）→ clamp 到末尾
    const secondMove = await moveNote(server, sibling.id, { parentId: parent.id, index: 99 });
    assert.equal(secondMove.status, 200);
    const secondBody = (await secondMove.json()) as { note: NoteRecord };
    assert.equal(secondBody.note.parentId, parent.id);
    assert.equal(secondBody.note.sortOrder, 1);

    const notes = await listNotes(server);
    const byId = new Map(notes.map((item) => [item.id, item]));
    assert.equal(byId.get(parent.id)?.parentId, null);
    assert.equal(byId.get(parent.id)?.sortOrder, 0, '顶层只剩父文档，密排后仍是 0');
    assert.equal(byId.get(child.id)?.parentId, parent.id);
    assert.equal(byId.get(child.id)?.sortOrder, 0);
    assert.equal(byId.get(sibling.id)?.parentId, parent.id);
    assert.equal(byId.get(sibling.id)?.sortOrder, 1);
  });

  it('把父节点拖进自己的子节点 → 400 NOTE_TREE_INVALID，树结构不变', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const parent = await createNote(server, { title: '父' });
    const child = await createNote(server, { title: '子' });

    const nested = await moveNote(server, child.id, { parentId: parent.id, index: 0 });
    assert.equal(nested.status, 200);

    const cyclic = await moveNote(server, parent.id, { parentId: child.id, index: 0 });
    assert.equal(cyclic.status, 400);
    assert.equal(((await cyclic.json()) as ApiErrorBody).error.code, 'NOTE_TREE_INVALID');

    const selfMove = await moveNote(server, parent.id, { parentId: parent.id, index: 0 });
    assert.equal(selfMove.status, 400);
    assert.equal(((await selfMove.json()) as ApiErrorBody).error.code, 'NOTE_TREE_INVALID');

    // 环检测只在内存里拦，不应留下半写状态：父子关系仍是「子挂在父下」
    const notes = await listNotes(server);
    const byId = new Map(notes.map((item) => [item.id, item]));
    assert.equal(byId.get(parent.id)?.parentId, null);
    assert.equal(byId.get(child.id)?.parentId, parent.id);
  });

  it('跨用户移动 → 404 NOTE_NOT_FOUND，目标文档不受影响', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const aliceRoot = await createNote(server, { title: 'Alice 顶层' });
    const aliceChild = await createNote(server, { title: 'Alice 子' });
    const nested = await moveNote(server, aliceChild.id, { parentId: aliceRoot.id, index: 0 });
    assert.equal(nested.status, 200);

    server.jar.clear();
    await register(server, 'bob@example.com');

    // Bob 移动 Alice 的文档：目标文档不属于 Bob → 404
    const crossUser = await moveNote(server, aliceChild.id, { parentId: null, index: 0 });
    assert.equal(crossUser.status, 404);
    assert.equal(((await crossUser.json()) as ApiErrorBody).error.code, 'NOTE_NOT_FOUND');

    // Bob 把自己的文档挂到 Alice 的文档下：父级不可见 → 400 NOTE_TREE_INVALID
    const bobNote = await createNote(server, { title: 'Bob 的文档' });
    const foreignParent = await moveNote(server, bobNote.id, { parentId: aliceRoot.id, index: 0 });
    assert.equal(foreignParent.status, 400);
    assert.equal(((await foreignParent.json()) as ApiErrorBody).error.code, 'NOTE_TREE_INVALID');

    // Alice 的树没被改动
    server.jar.clear();
    const csrfToken = await server.ensureCsrf();
    assert.ok(csrfToken.length > 0);
    const relogin = await server.request('/api/auth/login', {
      method: 'POST',
      body: { email: 'alice@example.com', password: TEST_PASSWORD },
      headers: { [CSRF_HEADER_NAME]: csrfToken },
    });
    assert.equal(relogin.status, 200);

    const notes = await listNotes(server);
    const byId = new Map(notes.map((item) => [item.id, item]));
    assert.equal(byId.get(aliceChild.id)?.parentId, aliceRoot.id);
    assert.equal(byId.get(aliceChild.id)?.sortOrder, 0);
  });

  it('移动请求校验：index 非整数 / parentId 空串 → 400 VALIDATION_ERROR', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const note = await createNote(server, { title: '校验' });

    const badIndex = await moveNote(server, note.id, { parentId: null, index: 1.5 });
    assert.equal(badIndex.status, 400);
    const badIndexBody = (await badIndex.json()) as ApiErrorBody;
    assert.equal(badIndexBody.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(
      badIndexBody.error.details?.map((item) => item.field),
      ['index'],
    );

    const emptyParent = await moveNote(server, note.id, { parentId: '', index: 0 });
    assert.equal(emptyParent.status, 400);
    const emptyParentBody = (await emptyParent.json()) as ApiErrorBody;
    assert.equal(emptyParentBody.error.code, 'VALIDATION_ERROR');
    assert.deepEqual(
      emptyParentBody.error.details?.map((item) => item.field),
      ['parentId'],
    );
  });
});

describe('笔记删除（软删除）', () => {
  it('作者删除 → 204，列表移除，按 id 保留归档记录', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const keep = await createNote(server, { title: '保留' });
    const doomed = await createNote(server, { title: '待删', content: '正文' });

    const response = await send(server, 'DELETE', `/api/notes/${doomed.id}`);
    assert.equal(response.status, 204);
    assert.equal(await response.text(), '', '204 不应带响应体');

    const list = await listNotes(server);
    assert.deepEqual(
      list.map((item) => item.id),
      [keep.id],
      '删除的文档不应再出现在列表里',
    );

    // 软删除：行保留（archived_at 非空），仍可按 id 读到——types.ts 的既有存储契约
    const read = await server.request(`/api/notes/${doomed.id}`);
    assert.equal(read.status, 200);
    const parsed = (await read.json()) as { note: NoteRecord };
    assert.notEqual(parsed.note.archivedAt, null);
  });

  it('重复删除已归档文档 → 404 NOTE_NOT_FOUND', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const note = await createNote(server, { title: '删两次' });

    const first = await send(server, 'DELETE', `/api/notes/${note.id}`);
    assert.equal(first.status, 204);

    const second = await send(server, 'DELETE', `/api/notes/${note.id}`);
    assert.equal(second.status, 404);
    assert.equal(((await second.json()) as ApiErrorBody).error.code, 'NOTE_NOT_FOUND');
  });

  it('删除缺 CSRF → 403 CSRF_INVALID', async (t) => {
    const server = await createTestServer();
    t.after(() => server.close());

    await register(server, 'alice@example.com');
    const note = await createNote(server, { title: 'CSRF' });

    const response = await server.request(`/api/notes/${note.id}`, { method: 'DELETE' });
    assert.equal(response.status, 403);
    assert.equal(((await response.json()) as ApiErrorBody).error.code, 'CSRF_INVALID');

    const list = await listNotes(server);
    assert.deepEqual(
      list.map((item) => item.id),
      [note.id],
      '被拒绝的删除不能改动数据',
    );
  });
});
