-- ============================================================================
-- Yuyelight Launcher 1.3.0 — Community Kingdom
-- Migration 001: Core Relational Schema (Supabase Project: hjdpcphndyajoefnbqif)
-- ============================================================================
-- Safe & idempotent schema creation for:
--   1. Profiles & Public Access Requests (RBAC + Membership Lifecycle)
--   2. Community Plaza (Posts, Threaded Comments, Reactions)
--   3. Colonies (Colonies, Members, Goals, Photos)
--   4. Collaborative Projects (Projects, Tasks, Comments)
--   5. Community Events & Registrations
--   6. Notifications Center
--   7. Moderation (Reports, User Blocks, Immutable Admin Audit Log)
-- ============================================================================

create extension if not exists pgcrypto;

-- ----------------------------------------------------------------------------
-- 1. ENUMS (idempotent via DO block)
-- ----------------------------------------------------------------------------
do $$ begin
  create type public.app_role as enum ('member', 'moderator', 'admin');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.membership_status as enum ('pending', 'approved', 'rejected', 'suspended');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.post_type as enum ('update', 'screenshot', 'news', 'showcase');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.reaction_type as enum ('heart', 'crown', 'pickaxe', 'flame', 'star');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.colony_member_role as enum ('leader', 'officer', 'builder', 'member');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.goal_status as enum ('open', 'in_progress', 'completed');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.project_category as enum ('build', 'infrastructure', 'redstone', 'terraform', 'idea');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.project_status as enum ('proposal', 'planning', 'in_progress', 'completed', 'paused');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.task_status as enum ('todo', 'in_progress', 'done');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.event_type as enum ('build', 'expedition', 'contest', 'server');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.event_status as enum ('scheduled', 'live', 'completed', 'cancelled');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.registration_status as enum ('registered', 'waitlist', 'cancelled');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.notification_kind as enum (
    'comment',
    'reply',
    'reaction',
    'access_approved',
    'access_rejected',
    'colony_invite',
    'project_update',
    'event_reminder',
    'admin_announcement'
  );
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.report_target_type as enum ('post', 'comment', 'project_comment', 'profile');
exception when duplicate_object then null; end $$;

do $$ begin
  create type public.report_status as enum ('open', 'reviewing', 'resolved', 'dismissed');
exception when duplicate_object then null; end $$;

-- ----------------------------------------------------------------------------
-- 2. PROFILES (1:1 with auth.users)
-- ----------------------------------------------------------------------------
create table if not exists public.profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  username text not null unique check (username ~ '^[a-zA-Z0-9_]{3,24}$'),
  display_name text not null default '' check (char_length(display_name) <= 48),
  minecraft_username text not null default '' check (minecraft_username = '' or minecraft_username ~ '^[a-zA-Z0-9_]{3,16}$'),
  avatar_url text not null default '' check (avatar_url = '' or avatar_url ~ '^https://'),
  bio text not null default '' check (char_length(bio) <= 400),
  role public.app_role not null default 'member',
  membership_status public.membership_status not null default 'pending',
  suspension_reason text,
  joined_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_profiles_status on public.profiles(membership_status);
create index if not exists idx_profiles_role on public.profiles(role);

-- ----------------------------------------------------------------------------
-- 3. ACCESS REQUESTS (Public Registration & Approval Queue)
-- ----------------------------------------------------------------------------
create table if not exists public.access_requests (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null unique references public.profiles(id) on delete cascade,
  minecraft_username text not null check (minecraft_username ~ '^[a-zA-Z0-9_]{3,16}$'),
  motivation text not null check (char_length(trim(motivation)) between 15 and 1000),
  playstyle text not null default '' check (char_length(playstyle) <= 200),
  status public.membership_status not null default 'pending',
  reviewed_by uuid references public.profiles(id) on delete set null,
  reviewed_at timestamptz,
  reviewer_notes text not null default '' check (char_length(reviewer_notes) <= 500),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_access_requests_status_created on public.access_requests(status, created_at desc);

-- ----------------------------------------------------------------------------
-- 4. COLONIES
-- ----------------------------------------------------------------------------
create table if not exists public.colonies (
  id uuid primary key default gen_random_uuid(),
  slug text not null unique check (slug ~ '^[a-z0-9-]{3,40}$'),
  name text not null unique check (char_length(trim(name)) between 3 and 50),
  description text not null check (char_length(trim(description)) between 10 and 1500),
  emblem_url text not null default '' check (emblem_url = '' or emblem_url ~ '^https://'),
  banner_url text not null default '' check (banner_url = '' or banner_url ~ '^https://'),
  coordinates_hint text not null default '' check (char_length(coordinates_hint) <= 80),
  leader_id uuid not null references public.profiles(id) on delete restrict,
  created_by uuid not null references public.profiles(id) on delete restrict,
  is_recruiting boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.colony_members (
  id uuid primary key default gen_random_uuid(),
  colony_id uuid not null references public.colonies(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  role public.colony_member_role not null default 'member',
  joined_at timestamptz not null default now(),
  unique (colony_id, user_id)
);

create index if not exists idx_colony_members_user on public.colony_members(user_id);

create table if not exists public.colony_goals (
  id uuid primary key default gen_random_uuid(),
  colony_id uuid not null references public.colonies(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 3 and 120),
  description text not null default '' check (char_length(description) <= 800),
  status public.goal_status not null default 'open',
  progress_pct smallint not null default 0 check (progress_pct between 0 and 100),
  assigned_to uuid references public.profiles(id) on delete set null,
  created_by uuid not null references public.profiles(id) on delete restrict,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_colony_goals_colony on public.colony_goals(colony_id, created_at desc);

create table if not exists public.colony_photos (
  id uuid primary key default gen_random_uuid(),
  colony_id uuid not null references public.colonies(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  image_url text not null check (image_url ~ '^https://'),
  caption text not null default '' check (char_length(caption) <= 300),
  created_at timestamptz not null default now()
);

create index if not exists idx_colony_photos_colony on public.colony_photos(colony_id, created_at desc);

-- ----------------------------------------------------------------------------
-- 5. COLLABORATIVE PROJECTS
-- ----------------------------------------------------------------------------
create table if not exists public.projects (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 3 and 120),
  summary text not null check (char_length(trim(summary)) between 10 and 280),
  description text not null check (char_length(trim(description)) between 10 and 4000),
  colony_id uuid references public.colonies(id) on delete set null,
  category public.project_category not null default 'build',
  status public.project_status not null default 'proposal',
  progress_pct smallint not null default 0 check (progress_pct between 0 and 100),
  cover_image_url text not null default '' check (cover_image_url = '' or cover_image_url ~ '^https://'),
  created_by uuid not null references public.profiles(id) on delete restrict,
  lead_id uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_projects_status on public.projects(status, updated_at desc);
create index if not exists idx_projects_colony on public.projects(colony_id);

create table if not exists public.project_tasks (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  title text not null check (char_length(trim(title)) between 3 and 140),
  description text not null default '' check (char_length(description) <= 800),
  status public.task_status not null default 'todo',
  assignee_id uuid references public.profiles(id) on delete set null,
  created_by uuid not null references public.profiles(id) on delete restrict,
  due_date date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_project_tasks_project on public.project_tasks(project_id, status);

create table if not exists public.project_comments (
  id uuid primary key default gen_random_uuid(),
  project_id uuid not null references public.projects(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  content text not null check (char_length(trim(content)) between 1 and 1500),
  image_url text not null default '' check (image_url = '' or image_url ~ '^https://'),
  is_hidden boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_project_comments_project on public.project_comments(project_id, created_at asc);

-- ----------------------------------------------------------------------------
-- 6. COMMUNITY PLAZA (Posts, Threaded Comments, Reactions)
-- ----------------------------------------------------------------------------
create table if not exists public.community_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null references public.profiles(id) on delete cascade,
  post_type public.post_type not null default 'update',
  title text not null default '' check (char_length(title) <= 140),
  content text not null check (char_length(trim(content)) between 2 and 3000),
  image_url text not null default '' check (image_url = '' or image_url ~ '^https://'),
  colony_id uuid references public.colonies(id) on delete set null,
  project_id uuid references public.projects(id) on delete set null,
  is_featured boolean not null default false,
  is_official boolean not null default false,
  is_hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_posts_feed on public.community_posts(is_hidden, is_featured desc, created_at desc);
create index if not exists idx_posts_author on public.community_posts(author_id, created_at desc);

create table if not exists public.post_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.community_posts(id) on delete cascade,
  author_id uuid not null references public.profiles(id) on delete cascade,
  parent_comment_id uuid references public.post_comments(id) on delete cascade,
  content text not null check (char_length(trim(content)) between 1 and 1500),
  is_hidden boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_post_comments_post on public.post_comments(post_id, created_at asc);

create table if not exists public.post_reactions (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.community_posts(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  reaction public.reaction_type not null,
  created_at timestamptz not null default now(),
  unique (post_id, user_id, reaction)
);

create index if not exists idx_post_reactions_post on public.post_reactions(post_id);

-- ----------------------------------------------------------------------------
-- 7. COMMUNITY EVENTS & REGISTRATIONS
-- ----------------------------------------------------------------------------
create table if not exists public.community_events (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(trim(title)) between 3 and 140),
  description text not null check (char_length(trim(description)) between 10 and 3000),
  event_type public.event_type not null default 'server',
  starts_at timestamptz not null,
  ends_at timestamptz,
  location_hint text not null default '' check (char_length(location_hint) <= 120),
  max_participants integer check (max_participants is null or max_participants between 2 and 500),
  cover_image_url text not null default '' check (cover_image_url = '' or cover_image_url ~ '^https://'),
  host_id uuid not null references public.profiles(id) on delete restrict,
  colony_id uuid references public.colonies(id) on delete set null,
  status public.event_status not null default 'scheduled',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (ends_at is null or ends_at > starts_at)
);

create index if not exists idx_events_starts on public.community_events(starts_at asc);

create table if not exists public.event_registrations (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.community_events(id) on delete cascade,
  user_id uuid not null references public.profiles(id) on delete cascade,
  status public.registration_status not null default 'registered',
  note text not null default '' check (char_length(note) <= 240),
  registered_at timestamptz not null default now(),
  unique (event_id, user_id)
);

create index if not exists idx_event_reg_event on public.event_registrations(event_id);

-- ----------------------------------------------------------------------------
-- 8. NOTIFICATIONS CENTER
-- ----------------------------------------------------------------------------
create table if not exists public.notifications (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references public.profiles(id) on delete cascade,
  actor_id uuid references public.profiles(id) on delete set null,
  kind public.notification_kind not null,
  title text not null check (char_length(trim(title)) between 1 and 140),
  body text not null default '' check (char_length(body) <= 500),
  link_section text not null default 'comunidad',
  entity_id uuid,
  is_read boolean not null default false,
  created_at timestamptz not null default now()
);

create index if not exists idx_notifications_user_unread on public.notifications(user_id, is_read, created_at desc);

-- ----------------------------------------------------------------------------
-- 9. MODERATION, REPORTS, BLOCKS & IMMUTABLE AUDIT LOG
-- ----------------------------------------------------------------------------
create table if not exists public.content_reports (
  id uuid primary key default gen_random_uuid(),
  reporter_id uuid not null references public.profiles(id) on delete cascade,
  target_type public.report_target_type not null,
  target_id uuid not null,
  reason text not null check (char_length(trim(reason)) between 3 and 120),
  details text not null default '' check (char_length(details) <= 1000),
  status public.report_status not null default 'open',
  resolved_by uuid references public.profiles(id) on delete set null,
  resolution_note text not null default '' check (char_length(resolution_note) <= 500),
  created_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists idx_reports_status on public.content_reports(status, created_at desc);

create table if not exists public.user_blocks (
  id uuid primary key default gen_random_uuid(),
  blocker_id uuid not null references public.profiles(id) on delete cascade,
  blocked_id uuid not null references public.profiles(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (blocker_id, blocked_id),
  check (blocker_id <> blocked_id)
);

create table if not exists public.moderation_audit_log (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid not null references public.profiles(id) on delete restrict,
  action text not null check (char_length(trim(action)) between 2 and 80),
  target_type text not null check (char_length(trim(target_type)) between 2 and 40),
  target_id uuid,
  previous_state jsonb,
  new_state jsonb,
  reason text not null default '' check (char_length(reason) <= 500),
  created_at timestamptz not null default now()
);

create index if not exists idx_audit_log_created on public.moderation_audit_log(created_at desc);
