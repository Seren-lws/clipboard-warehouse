-- ========================================
-- 剪贴板仓库 - Supabase 数据库初始化
-- 在 Supabase Dashboard → SQL Editor 中运行
-- 全新建库、或者给旧库补字段，都可以直接整段运行（重复运行不会出错）
-- ========================================

-- 1. 创建记录表
create table if not exists records (
  id uuid default gen_random_uuid() primary key,
  content text not null default '',
  tags text[] default '{}',
  pinned boolean default false,
  images text[] default '{}',
  created_at timestamptz default now()
);

-- 1.1 后来加的字段（备注、收藏、附件文件）
alter table records add column if not exists notes text default '';
alter table records add column if not exists favorited boolean default false;
alter table records add column if not exists files jsonb default '[]'::jsonb;

-- 2. 创建索引（加速查询）
create index if not exists idx_records_created_at on records(created_at desc);
create index if not exists idx_records_pinned on records(pinned);
create index if not exists idx_records_tags on records using gin(tags);

-- 3. 创建自定义标签表（存储用户添加的标签）
create table if not exists custom_tags (
  id serial primary key,
  name text unique not null,
  created_at timestamptz default now()
);

-- 3.1 标签的颜色和分组（不填就自动配色、归到「未分组」）
alter table custom_tags add column if not exists color text;
alter table custom_tags add column if not exists group_name text;

-- 4. 开启行级安全（RLS）：没登录的人什么都读不到、改不了
alter table records enable row level security;
alter table custom_tags enable row level security;

-- 5. 只允许「已登录」的用户读写（个人工具，只有你一个账号）
drop policy if exists "Allow all on records" on records;
drop policy if exists "Allow all on custom_tags" on custom_tags;
drop policy if exists "Logged-in users on records" on records;
drop policy if exists "Logged-in users on custom_tags" on custom_tags;
create policy "Logged-in users on records" on records
  for all to authenticated using (true) with check (true);
create policy "Logged-in users on custom_tags" on custom_tags
  for all to authenticated using (true) with check (true);

-- 6. 创建图片/文件存储桶（公开读取，文件名是随机的）
insert into storage.buckets (id, name, public)
values ('clipboard-images', 'clipboard-images', true)
on conflict (id) do nothing;

-- 7. 存储桶访问策略：谁都能看（为了图片能直接显示），只有登录的人能上传和删除
drop policy if exists "Public read clipboard-images" on storage.objects;
drop policy if exists "Public insert clipboard-images" on storage.objects;
drop policy if exists "Public delete clipboard-images" on storage.objects;
drop policy if exists "Logged-in insert clipboard-images" on storage.objects;
drop policy if exists "Logged-in delete clipboard-images" on storage.objects;

create policy "Public read clipboard-images" on storage.objects
  for select using (bucket_id = 'clipboard-images');

create policy "Logged-in insert clipboard-images" on storage.objects
  for insert to authenticated with check (bucket_id = 'clipboard-images');

create policy "Logged-in delete clipboard-images" on storage.objects
  for delete to authenticated using (bucket_id = 'clipboard-images');
