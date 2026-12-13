-- ============================================================================
-- Yuyelight Launcher 1.3.0 — Community Kingdom
-- Migration 002: Security Functions, Triggers, Rate Limits, RLS & Storage
-- Project Reference: hjdpcphndyajoefnbqif
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. SECURITY DEFINER HELPER FUNCTIONS (locked search_path, never trust client)
-- ----------------------------------------------------------------------------
create or replace function public.current_user_role()
returns public.app_role
language sql
stable
security definer
set search_path = public
as $$
  select p.role from public.profiles p where p.id = auth.uid();
$$;

create or replace function public.current_membership_status()
returns public.membership_status
language sql
stable
security definer
set search_path = public
as $$
  select p.membership_status from public.profiles p where p.id = auth.uid();
$$;

create or replace function public.is_approved_member()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.membership_status = 'approved'
  );
$$;

create or replace function public.is_moderator_or_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.membership_status = 'approved'
      and p.role in ('moderator', 'admin')
  );
$$;

create or replace function public.is_admin()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.profiles p
    where p.id = auth.uid()
      and p.membership_status = 'approved'
      and p.role = 'admin'
  );
$$;

create or replace function public.is_colony_manager(p_colony_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.colonies c
    where c.id = p_colony_id and c.leader_id = auth.uid()
  ) or exists (
    select 1 from public.colony_members cm
    where cm.colony_id = p_colony_id
      and cm.user_id = auth.uid()
      and cm.role in ('leader', 'officer')
  ) or public.is_moderator_or_admin();
$$;

create or replace function public.is_colony_member(p_colony_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1 from public.colony_members cm
    where cm.colony_id = p_colony_id and cm.user_id = auth.uid()
  );
$$;

-- ----------------------------------------------------------------------------
-- 2. UPDATED_AT & ANTI-PRIVILEGE-ESCALATION TRIGGERS
-- ----------------------------------------------------------------------------
create or replace function public.set_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- Automatically create a pending 'member' profile whenever a user registers via Supabase Auth
-- Never grants moderator or admin automatically.
create or replace function public.handle_new_auth_user()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  raw_name text;
  clean_base text;
  candidate text;
begin
  raw_name := coalesce(
    new.raw_user_meta_data->>'username',
    split_part(coalesce(new.email, 'player'), '@', 1)
  );
  clean_base := regexp_replace(raw_name, '[^a-zA-Z0-9_]', '_', 'g');
  clean_base := left(clean_base, 18);
  if char_length(clean_base) < 3 then
    clean_base := 'player';
  end if;
  candidate := clean_base;
  if exists (select 1 from public.profiles where lower(username) = lower(candidate)) then
    candidate := left(clean_base, 17) || '_' || substr(replace(new.id::text, '-', ''), 1, 5);
  end if;

  insert into public.profiles (id, username, display_name, minecraft_username, role, membership_status)
  values (
    new.id,
    candidate,
    coalesce(nullif(trim(new.raw_user_meta_data->>'display_name'), ''), candidate),
    coalesce(nullif(trim(new.raw_user_meta_data->>'minecraft_username'), ''), ''),
    'member',
    'pending'
  )
  on conflict (id) do nothing;

  return new;
end;
$$;

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created
  after insert on auth.users
  for each row execute function public.handle_new_auth_user();

-- Prevent non-admin clients from altering role, membership_status, or suspension_reason
create or replace function public.guard_profile_sensitive_columns()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  -- Allow trusted database / service_role sessions (auth.uid() is null) or verified admins
  if auth.uid() is not null and not public.is_admin() then
    if new.role is distinct from old.role then
      raise exception 'Forbidden: only administrators can change user roles';
    end if;
    if new.membership_status is distinct from old.membership_status then
      -- Moderators may suspend approved members, but cannot promote or alter admins
      if not (
        public.is_moderator_or_admin()
        and old.role = 'member'
        and new.membership_status in ('approved', 'rejected', 'suspended')
      ) then
        raise exception 'Forbidden: insufficient permissions to change membership_status';
      end if;
    end if;
    if new.suspension_reason is distinct from old.suspension_reason and not public.is_moderator_or_admin() then
      raise exception 'Forbidden: only staff can modify suspension_reason';
    end if;
  end if;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_guard_profile_sensitive_columns on public.profiles;
create trigger trg_guard_profile_sensitive_columns
  before update on public.profiles
  for each row execute function public.guard_profile_sensitive_columns();

-- Guard official / featured flags on posts so only staff can mark them
create or replace function public.guard_post_staff_flags()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if auth.uid() is not null and not public.is_moderator_or_admin() then
    if tg_op = 'INSERT' then
      new.is_featured := false;
      new.is_official := false;
      new.is_hidden := false;
    elsif tg_op = 'UPDATE' then
      new.is_featured := old.is_featured;
      new.is_official := old.is_official;
      new.is_hidden := old.is_hidden;
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_guard_post_staff_flags on public.community_posts;
create trigger trg_guard_post_staff_flags
  before insert or update on public.community_posts
  for each row execute function public.guard_post_staff_flags();

-- ----------------------------------------------------------------------------
-- 3. SERVER-SIDE ANTI-SPAM RATE LIMITING TRIGGERS
-- ----------------------------------------------------------------------------
create or replace function public.rate_limit_posts()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  recent_count integer;
begin
  if public.is_moderator_or_admin() then
    return new;
  end if;
  select count(*) into recent_count
  from public.community_posts
  where author_id = new.author_id
    and created_at > now() - interval '10 minutes';
  if recent_count >= 5 then
    raise exception 'Rate limit exceeded: maximum 5 posts per 10 minutes';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_rate_limit_posts on public.community_posts;
create trigger trg_rate_limit_posts
  before insert on public.community_posts
  for each row execute function public.rate_limit_posts();

create or replace function public.rate_limit_comments()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  recent_count integer;
begin
  if public.is_moderator_or_admin() then
    return new;
  end if;
  select count(*) into recent_count
  from public.post_comments
  where author_id = new.author_id
    and created_at > now() - interval '5 minutes';
  if recent_count >= 15 then
    raise exception 'Rate limit exceeded: maximum 15 comments per 5 minutes';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_rate_limit_comments on public.post_comments;
create trigger trg_rate_limit_comments
  before insert on public.post_comments
  for each row execute function public.rate_limit_comments();

create or replace function public.rate_limit_reports()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  recent_count integer;
begin
  select count(*) into recent_count
  from public.content_reports
  where reporter_id = new.reporter_id
    and created_at > now() - interval '1 hour';
  if recent_count >= 10 then
    raise exception 'Rate limit exceeded: maximum 10 reports per hour';
  end if;
  return new;
end;
$$;

drop trigger if exists trg_rate_limit_reports on public.content_reports;
create trigger trg_rate_limit_reports
  before insert on public.content_reports
  for each row execute function public.rate_limit_reports();

-- ----------------------------------------------------------------------------
-- 4. WORKFLOW & NOTIFICATION TRIGGERS
-- ----------------------------------------------------------------------------
-- Sync access_requests review -> profiles.membership_status + notification + audit log
create or replace function public.on_access_request_reviewed()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if new.status is distinct from old.status and new.status in ('approved', 'rejected', 'suspended') then
    update public.profiles
    set membership_status = new.status,
        minecraft_username = case
          when new.minecraft_username <> '' then new.minecraft_username
          else minecraft_username
        end,
        updated_at = now()
    where id = new.user_id;

    insert into public.notifications (user_id, actor_id, kind, title, body, link_section, entity_id)
    values (
      new.user_id,
      coalesce(new.reviewed_by, auth.uid()),
      case when new.status = 'approved' then 'access_approved' else 'access_rejected' end,
      case
        when new.status = 'approved' then '¡Solicitud aprobada en Yuyelight!'
        when new.status = 'suspended' then 'Cuenta suspendida'
        else 'Actualización de solicitud de acceso'
      end,
      coalesce(nullif(new.reviewer_notes, ''), 'Tu estado de membresía cambió a: ' || new.status::text),
      'comunidad',
      new.id
    );

    if coalesce(new.reviewed_by, auth.uid()) is not null then
      insert into public.moderation_audit_log (actor_id, action, target_type, target_id, previous_state, new_state, reason)
      values (
        coalesce(new.reviewed_by, auth.uid()),
        'access_request_' || new.status::text,
        'access_request',
        new.id,
        jsonb_build_object('status', old.status),
        jsonb_build_object('status', new.status, 'user_id', new.user_id),
        coalesce(new.reviewer_notes, '')
      );
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_access_request_reviewed on public.access_requests;
create trigger trg_access_request_reviewed
  after update on public.access_requests
  for each row execute function public.on_access_request_reviewed();

-- Auto-insert colony creator as 'leader' in colony_members
create or replace function public.on_colony_created()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.colony_members (colony_id, user_id, role)
  values (new.id, new.leader_id, 'leader')
  on conflict (colony_id, user_id) do update set role = 'leader';
  return new;
end;
$$;

drop trigger if exists trg_colony_created on public.colonies;
create trigger trg_colony_created
  after insert on public.colonies
  for each row execute function public.on_colony_created();

-- Notify post author or parent comment author on new comment/reply
create or replace function public.on_comment_created()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_post_author uuid;
  v_parent_author uuid;
  v_actor_name text;
begin
  select username into v_actor_name from public.profiles where id = new.author_id;
  select author_id into v_post_author from public.community_posts where id = new.post_id;

  if v_post_author is not null and v_post_author <> new.author_id then
    insert into public.notifications (user_id, actor_id, kind, title, body, link_section, entity_id)
    values (
      v_post_author,
      new.author_id,
      'comment',
      coalesce(v_actor_name, 'Un jugador') || ' comentó tu publicación',
      left(new.content, 180),
      'comunidad',
      new.post_id
    );
  end if;

  if new.parent_comment_id is not null then
    select author_id into v_parent_author from public.post_comments where id = new.parent_comment_id;
    if v_parent_author is not null and v_parent_author <> new.author_id and v_parent_author <> v_post_author then
      insert into public.notifications (user_id, actor_id, kind, title, body, link_section, entity_id)
      values (
        v_parent_author,
        new.author_id,
        'reply',
        coalesce(v_actor_name, 'Un jugador') || ' respondió a tu comentario',
        left(new.content, 180),
        'comunidad',
        new.post_id
      );
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_comment_created on public.post_comments;
create trigger trg_comment_created
  after insert on public.post_comments
  for each row execute function public.on_comment_created();

-- Notify post author on new reaction
create or replace function public.on_reaction_created()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_post_author uuid;
  v_actor_name text;
begin
  select author_id into v_post_author from public.community_posts where id = new.post_id;
  if v_post_author is not null and v_post_author <> new.user_id then
    select username into v_actor_name from public.profiles where id = new.user_id;
    insert into public.notifications (user_id, actor_id, kind, title, body, link_section, entity_id)
    values (
      v_post_author,
      new.user_id,
      'reaction',
      coalesce(v_actor_name, 'Un jugador') || ' reaccionó a tu publicación',
      'Reacción: ' || new.reaction::text,
      'comunidad',
      new.post_id
    );
  end if;
  return new;
end;
$$;

drop trigger if exists trg_reaction_created on public.post_reactions;
create trigger trg_reaction_created
  after insert on public.post_reactions
  for each row execute function public.on_reaction_created();

-- Notify task assignee when assigned on a collaborative project
create or replace function public.on_project_task_assigned()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_project_title text;
begin
  if new.assignee_id is not null
     and (tg_op = 'INSERT' or new.assignee_id is distinct from old.assignee_id)
     and new.assignee_id <> auth.uid() then
    select title into v_project_title from public.projects where id = new.project_id;
    insert into public.notifications (user_id, actor_id, kind, title, body, link_section, entity_id)
    values (
      new.assignee_id,
      auth.uid(),
      'project_update',
      'Nueva tarea asignada en ' || coalesce(v_project_title, 'un proyecto'),
      new.title,
      'proyectos',
      new.project_id
    );
  end if;
  return new;
end;
$$;

drop trigger if exists trg_project_task_assigned on public.project_tasks;
create trigger trg_project_task_assigned
  after insert or update on public.project_tasks
  for each row execute function public.on_project_task_assigned();

-- ----------------------------------------------------------------------------
-- 5. ENABLE ROW LEVEL SECURITY ON EVERY TABLE
-- ----------------------------------------------------------------------------
alter table public.profiles enable row level security;
alter table public.access_requests enable row level security;
alter table public.colonies enable row level security;
alter table public.colony_members enable row level security;
alter table public.colony_goals enable row level security;
alter table public.colony_photos enable row level security;
alter table public.projects enable row level security;
alter table public.project_tasks enable row level security;
alter table public.project_comments enable row level security;
alter table public.community_posts enable row level security;
alter table public.post_comments enable row level security;
alter table public.post_reactions enable row level security;
alter table public.community_events enable row level security;
alter table public.event_registrations enable row level security;
alter table public.notifications enable row level security;
alter table public.content_reports enable row level security;
alter table public.user_blocks enable row level security;
alter table public.moderation_audit_log enable row level security;

-- ----------------------------------------------------------------------------
-- 6. RLS POLICIES
-- Visitors (anon) = read-only public content.
-- Pending users = read public content + own profile + own access request.
-- Approved members = participate, create posts/comments/colonies/projects/events.
-- Moderators = hide content, resolve reports, suspend members.
-- Admins = full governance, approve/reject requests, manage roles, audit log.
-- ----------------------------------------------------------------------------

-- PROFILES
drop policy if exists "profiles_public_read" on public.profiles;
create policy "profiles_public_read" on public.profiles
  for select using (
    membership_status = 'approved'
    or id = auth.uid()
    or public.is_moderator_or_admin()
  );

drop policy if exists "profiles_self_or_staff_update" on public.profiles;
create policy "profiles_self_or_staff_update" on public.profiles
  for update using (
    id = auth.uid() or public.is_moderator_or_admin()
  )
  with check (
    id = auth.uid() or public.is_moderator_or_admin()
  );

-- ACCESS REQUESTS
drop policy if exists "access_requests_read_own_or_staff" on public.access_requests;
create policy "access_requests_read_own_or_staff" on public.access_requests
  for select using (
    user_id = auth.uid() or public.is_moderator_or_admin()
  );

drop policy if exists "access_requests_create_own" on public.access_requests;
create policy "access_requests_create_own" on public.access_requests
  for insert with check (
    user_id = auth.uid()
    and status = 'pending'
    and reviewed_by is null
  );

drop policy if exists "access_requests_update_own_pending_or_staff" on public.access_requests;
create policy "access_requests_update_own_pending_or_staff" on public.access_requests
  for update using (
    (user_id = auth.uid() and status = 'pending')
    or public.is_moderator_or_admin()
  )
  with check (
    (user_id = auth.uid() and status = 'pending' and reviewed_by is null)
    or public.is_moderator_or_admin()
  );

-- COMMUNITY POSTS
drop policy if exists "posts_public_read" on public.community_posts;
create policy "posts_public_read" on public.community_posts
  for select using (
    is_hidden = false or author_id = auth.uid() or public.is_moderator_or_admin()
  );

drop policy if exists "posts_approved_insert" on public.community_posts;
create policy "posts_approved_insert" on public.community_posts
  for insert with check (
    author_id = auth.uid() and public.is_approved_member()
  );

drop policy if exists "posts_author_or_staff_update" on public.community_posts;
create policy "posts_author_or_staff_update" on public.community_posts
  for update using (
    (author_id = auth.uid() and public.is_approved_member())
    or public.is_moderator_or_admin()
  );

drop policy if exists "posts_author_or_staff_delete" on public.community_posts;
create policy "posts_author_or_staff_delete" on public.community_posts
  for delete using (
    author_id = auth.uid() or public.is_moderator_or_admin()
  );

-- POST COMMENTS
drop policy if exists "comments_public_read" on public.post_comments;
create policy "comments_public_read" on public.post_comments
  for select using (
    is_hidden = false or author_id = auth.uid() or public.is_moderator_or_admin()
  );

drop policy if exists "comments_approved_insert" on public.post_comments;
create policy "comments_approved_insert" on public.post_comments
  for insert with check (
    author_id = auth.uid() and public.is_approved_member()
  );

drop policy if exists "comments_author_or_staff_update" on public.post_comments;
create policy "comments_author_or_staff_update" on public.post_comments
  for update using (
    author_id = auth.uid() or public.is_moderator_or_admin()
  );

drop policy if exists "comments_author_or_staff_delete" on public.post_comments;
create policy "comments_author_or_staff_delete" on public.post_comments
  for delete using (
    author_id = auth.uid() or public.is_moderator_or_admin()
  );

-- POST REACTIONS
drop policy if exists "reactions_public_read" on public.post_reactions;
create policy "reactions_public_read" on public.post_reactions
  for select using (true);

drop policy if exists "reactions_approved_insert" on public.post_reactions;
create policy "reactions_approved_insert" on public.post_reactions
  for insert with check (
    user_id = auth.uid() and public.is_approved_member()
  );

drop policy if exists "reactions_self_delete" on public.post_reactions;
create policy "reactions_self_delete" on public.post_reactions
  for delete using (user_id = auth.uid());

-- COLONIES
drop policy if exists "colonies_public_read" on public.colonies;
create policy "colonies_public_read" on public.colonies
  for select using (true);

drop policy if exists "colonies_approved_insert" on public.colonies;
create policy "colonies_approved_insert" on public.colonies
  for insert with check (
    created_by = auth.uid() and leader_id = auth.uid() and public.is_approved_member()
  );

drop policy if exists "colonies_manager_update" on public.colonies;
create policy "colonies_manager_update" on public.colonies
  for update using (public.is_colony_manager(id));

drop policy if exists "colonies_admin_or_leader_delete" on public.colonies;
create policy "colonies_admin_or_leader_delete" on public.colonies
  for delete using (leader_id = auth.uid() or public.is_admin());

-- COLONY MEMBERS
drop policy if exists "colony_members_public_read" on public.colony_members;
create policy "colony_members_public_read" on public.colony_members
  for select using (true);

drop policy if exists "colony_members_join_or_manage" on public.colony_members;
create policy "colony_members_join_or_manage" on public.colony_members
  for insert with check (
    public.is_approved_member()
    and (
      (user_id = auth.uid() and role = 'member')
      or public.is_colony_manager(colony_id)
    )
  );

drop policy if exists "colony_members_manager_update" on public.colony_members;
create policy "colony_members_manager_update" on public.colony_members
  for update using (public.is_colony_manager(colony_id));

drop policy if exists "colony_members_self_or_manager_delete" on public.colony_members;
create policy "colony_members_self_or_manager_delete" on public.colony_members
  for delete using (user_id = auth.uid() or public.is_colony_manager(colony_id));

-- COLONY GOALS
drop policy if exists "colony_goals_public_read" on public.colony_goals;
create policy "colony_goals_public_read" on public.colony_goals
  for select using (true);

drop policy if exists "colony_goals_member_insert" on public.colony_goals;
create policy "colony_goals_member_insert" on public.colony_goals
  for insert with check (
    created_by = auth.uid()
    and public.is_approved_member()
    and (public.is_colony_member(colony_id) or public.is_colony_manager(colony_id))
  );

drop policy if exists "colony_goals_member_update" on public.colony_goals;
create policy "colony_goals_member_update" on public.colony_goals
  for update using (
    public.is_colony_manager(colony_id) or assigned_to = auth.uid() or created_by = auth.uid()
  );

drop policy if exists "colony_goals_manager_delete" on public.colony_goals;
create policy "colony_goals_manager_delete" on public.colony_goals
  for delete using (public.is_colony_manager(colony_id) or created_by = auth.uid());

-- COLONY PHOTOS
drop policy if exists "colony_photos_public_read" on public.colony_photos;
create policy "colony_photos_public_read" on public.colony_photos
  for select using (true);

drop policy if exists "colony_photos_member_insert" on public.colony_photos;
create policy "colony_photos_member_insert" on public.colony_photos
  for insert with check (
    author_id = auth.uid()
    and public.is_approved_member()
    and (public.is_colony_member(colony_id) or public.is_colony_manager(colony_id))
  );

drop policy if exists "colony_photos_author_or_manager_delete" on public.colony_photos;
create policy "colony_photos_author_or_manager_delete" on public.colony_photos
  for delete using (author_id = auth.uid() or public.is_colony_manager(colony_id));

-- PROJECTS
drop policy if exists "projects_public_read" on public.projects;
create policy "projects_public_read" on public.projects
  for select using (true);

drop policy if exists "projects_approved_insert" on public.projects;
create policy "projects_approved_insert" on public.projects
  for insert with check (
    created_by = auth.uid() and public.is_approved_member()
  );

drop policy if exists "projects_owner_lead_staff_update" on public.projects;
create policy "projects_owner_lead_staff_update" on public.projects
  for update using (
    created_by = auth.uid() or lead_id = auth.uid() or public.is_moderator_or_admin()
  );

drop policy if exists "projects_owner_or_admin_delete" on public.projects;
create policy "projects_owner_or_admin_delete" on public.projects
  for delete using (created_by = auth.uid() or public.is_admin());

-- PROJECT TASKS
drop policy if exists "project_tasks_public_read" on public.project_tasks;
create policy "project_tasks_public_read" on public.project_tasks
  for select using (true);

drop policy if exists "project_tasks_approved_insert" on public.project_tasks;
create policy "project_tasks_approved_insert" on public.project_tasks
  for insert with check (
    created_by = auth.uid() and public.is_approved_member()
  );

drop policy if exists "project_tasks_approved_update" on public.project_tasks;
create policy "project_tasks_approved_update" on public.project_tasks
  for update using (
    public.is_approved_member()
    and (
      created_by = auth.uid()
      or assignee_id = auth.uid()
      or exists (select 1 from public.projects p where p.id = project_id and (p.created_by = auth.uid() or p.lead_id = auth.uid()))
      or public.is_moderator_or_admin()
    )
  );

drop policy if exists "project_tasks_delete" on public.project_tasks;
create policy "project_tasks_delete" on public.project_tasks
  for delete using (
    created_by = auth.uid()
    or exists (select 1 from public.projects p where p.id = project_id and (p.created_by = auth.uid() or p.lead_id = auth.uid()))
    or public.is_moderator_or_admin()
  );

-- PROJECT COMMENTS
drop policy if exists "project_comments_public_read" on public.project_comments;
create policy "project_comments_public_read" on public.project_comments
  for select using (
    is_hidden = false or author_id = auth.uid() or public.is_moderator_or_admin()
  );

drop policy if exists "project_comments_approved_insert" on public.project_comments;
create policy "project_comments_approved_insert" on public.project_comments
  for insert with check (
    author_id = auth.uid() and public.is_approved_member()
  );

drop policy if exists "project_comments_author_or_staff_delete" on public.project_comments;
create policy "project_comments_author_or_staff_delete" on public.project_comments
  for delete using (author_id = auth.uid() or public.is_moderator_or_admin());

-- COMMUNITY EVENTS
drop policy if exists "events_public_read" on public.community_events;
create policy "events_public_read" on public.community_events
  for select using (true);

drop policy if exists "events_approved_insert" on public.community_events;
create policy "events_approved_insert" on public.community_events
  for insert with check (
    host_id = auth.uid() and public.is_approved_member()
  );

drop policy if exists "events_host_or_staff_update" on public.community_events;
create policy "events_host_or_staff_update" on public.community_events
  for update using (host_id = auth.uid() or public.is_moderator_or_admin());

drop policy if exists "events_host_or_admin_delete" on public.community_events;
create policy "events_host_or_admin_delete" on public.community_events
  for delete using (host_id = auth.uid() or public.is_admin());

-- EVENT REGISTRATIONS
drop policy if exists "event_reg_public_read" on public.event_registrations;
create policy "event_reg_public_read" on public.event_registrations
  for select using (true);

drop policy if exists "event_reg_approved_insert" on public.event_registrations;
create policy "event_reg_approved_insert" on public.event_registrations
  for insert with check (
    user_id = auth.uid() and public.is_approved_member()
  );

drop policy if exists "event_reg_self_update" on public.event_registrations;
create policy "event_reg_self_update" on public.event_registrations
  for update using (user_id = auth.uid() or public.is_moderator_or_admin());

drop policy if exists "event_reg_self_delete" on public.event_registrations;
create policy "event_reg_self_delete" on public.event_registrations
  for delete using (user_id = auth.uid() or public.is_moderator_or_admin());

-- NOTIFICATIONS
drop policy if exists "notifications_own_read" on public.notifications;
create policy "notifications_own_read" on public.notifications
  for select using (user_id = auth.uid());

drop policy if exists "notifications_own_mark_read" on public.notifications;
create policy "notifications_own_mark_read" on public.notifications
  for update using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists "notifications_staff_announcement_insert" on public.notifications;
create policy "notifications_staff_announcement_insert" on public.notifications
  for insert with check (public.is_moderator_or_admin());

-- CONTENT REPORTS
drop policy if exists "reports_own_or_staff_read" on public.content_reports;
create policy "reports_own_or_staff_read" on public.content_reports
  for select using (reporter_id = auth.uid() or public.is_moderator_or_admin());

drop policy if exists "reports_approved_insert" on public.content_reports;
create policy "reports_approved_insert" on public.content_reports
  for insert with check (
    reporter_id = auth.uid()
    and public.is_approved_member()
    and status = 'open'
    and resolved_by is null
  );

drop policy if exists "reports_staff_update" on public.content_reports;
create policy "reports_staff_update" on public.content_reports
  for update using (public.is_moderator_or_admin());

-- USER BLOCKS
drop policy if exists "blocks_own_read" on public.user_blocks;
create policy "blocks_own_read" on public.user_blocks
  for select using (blocker_id = auth.uid());

drop policy if exists "blocks_own_insert" on public.user_blocks;
create policy "blocks_own_insert" on public.user_blocks
  for insert with check (blocker_id = auth.uid());

drop policy if exists "blocks_own_delete" on public.user_blocks;
create policy "blocks_own_delete" on public.user_blocks
  for delete using (blocker_id = auth.uid());

-- MODERATION AUDIT LOG (Append-only for staff, no update/delete)
drop policy if exists "audit_log_staff_read" on public.moderation_audit_log;
create policy "audit_log_staff_read" on public.moderation_audit_log
  for select using (public.is_moderator_or_admin());

drop policy if exists "audit_log_staff_insert" on public.moderation_audit_log;
create policy "audit_log_staff_insert" on public.moderation_audit_log
  for insert with check (
    actor_id = auth.uid() and public.is_moderator_or_admin()
  );

-- ----------------------------------------------------------------------------
-- 7. STORAGE BUCKET FOR MINECRAFT SCREENSHOTS & COLONY EMBLEMS
-- ----------------------------------------------------------------------------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'community-media',
  'community-media',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "community_media_public_read" on storage.objects;
create policy "community_media_public_read" on storage.objects
  for select using (bucket_id = 'community-media');

drop policy if exists "community_media_approved_upload" on storage.objects;
create policy "community_media_approved_upload" on storage.objects
  for insert with check (
    bucket_id = 'community-media'
    and public.is_approved_member()
    and (storage.foldername(name))[1] = auth.uid()::text
  );

drop policy if exists "community_media_owner_or_staff_delete" on storage.objects;
create policy "community_media_owner_or_staff_delete" on storage.objects
  for delete using (
    bucket_id = 'community-media'
    and (
      (storage.foldername(name))[1] = auth.uid()::text
      or public.is_moderator_or_admin()
    )
  );
