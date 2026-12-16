/** 管理后台文档列表查询：管理员应能看到全部文档，而不是仅已发布到资料库的文档。 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { adminArticlesQuery } from '../src/routes/admin.ts';

describe('管理后台文档列表查询', () => {
  it('不按发布/可见状态过滤，缺失节点或发布记录时用 LEFT JOIN 兜底', () => {
    const { sql } = adminArticlesQuery('', 0);
    assert.doesNotMatch(sql, /p\.published\s*=\s*1/);
    assert.doesNotMatch(sql, /p\.visible\s*=\s*1/);
    assert.match(sql, /FROM notes n LEFT JOIN knowledge_nodes k ON k\.note_id=n\.id/);
    assert.match(sql, /LEFT JOIN publications p ON p\.node_id=COALESCE\(k\.id,n\.id\)/);
    assert.match(sql, /LEFT JOIN users u ON u\.id=COALESCE\(p\.author_id,k\.owner_id,n\.owner_id\)/);
    assert.match(sql, /COALESCE\(k\.name,n\.title\) AS name/);
    assert.match(sql, /COALESCE\(u\.email,''\) AS email/);
  });

  it('搜索参数转为小写，空查询可命中全部文档', () => {
    assert.deepEqual(adminArticlesQuery('  RAG  ', 0).params, ['  rag  ']);
    assert.deepEqual(adminArticlesQuery('', 0).params, ['']);
  });

  it('分页偏移归一化为非负整数，避免拼接异常值', () => {
    assert.match(adminArticlesQuery('', 50).sql, /LIMIT 26 OFFSET 50$/);
    assert.match(adminArticlesQuery('', -3).sql, /LIMIT 26 OFFSET 0$/);
    assert.match(adminArticlesQuery('', Number.NaN).sql, /LIMIT 26 OFFSET 0$/);
  });
});
