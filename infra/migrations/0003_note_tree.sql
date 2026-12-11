-- 0003: 文档树（侧栏页面层级，对应任务 tsk_mxhef2dv）
-- 幂等：全部用 add column if not exists / create index if not exists，可重复执行。
-- parent_id 非空表示挂在另一篇文档下；on delete set null 让父文档被删后子文档回到顶层，
-- 而不是跟着级联消失（文档本身不该被误删整棵子树）。
-- sort_order 是同父级内的显示顺序：应用层维护为密排 0..n-1，越界一律 clamp 后重排。

alter table notes add column if not exists parent_id uuid null references notes (id) on delete set null;
alter table notes add column if not exists sort_order integer not null default 0;

-- 树查询 / 同级重排：按 owner + 父级过滤后按 sort_order 取，列表接口直接吃这条索引
create index if not exists notes_owner_parent_sort_idx on notes (owner_id, parent_id, sort_order);
