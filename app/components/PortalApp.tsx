"use client";

/* eslint-disable @next/next/no-img-element */

import {
  BriefcaseBusiness,
  Camera,
  Eye,
  EyeOff,
  ImagePlus,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  MessageCircle,
  PlaySquare,
  Plus,
  Reply,
  Save,
  Send,
  Shield,
  UserRound,
  Users,
} from "lucide-react";
import type { Session, SupabaseClient } from "@supabase/supabase-js";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  createSupabaseBrowserClient,
  hasSupabaseConfig,
  usernameToAuthEmail,
} from "@/app/lib/supabase";

type Role = "admin" | "member";
type MediaType = "image" | "video" | "external_video";

type Profile = {
  id: string;
  username: string;
  auth_email: string;
  full_name: string;
  headline: string;
  avatar_url: string | null;
  role: Role;
  is_active: boolean;
  created_at: string;
};

type Post = {
  id: string;
  author_id: string;
  body: string;
  created_at: string;
  author?: Profile;
  media: Media[];
  comments: CommentRow[];
};

type Media = {
  id: string;
  post_id: string;
  media_type: MediaType;
  url: string;
  storage_path: string | null;
  alt_text: string | null;
  sort_order: number;
};

type CommentRow = {
  id: string;
  post_id: string;
  author_id: string;
  parent_id: string | null;
  body: string;
  created_at: string;
  author?: Profile;
};

function initials(profile?: Profile) {
  const name = profile?.full_name || profile?.username || "U";
  return name
    .split(" ")
    .map((part) => part[0])
    .join("")
    .slice(0, 2)
    .toUpperCase();
}

function formatDate(value: string) {
  return new Intl.DateTimeFormat("en", {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(value));
}

async function uploadPublicFile(
  supabase: SupabaseClient,
  bucket: string,
  path: string,
  file: File,
) {
  const { error } = await supabase.storage.from(bucket).upload(path, file, {
    cacheControl: "3600",
    upsert: false,
  });

  if (error) {
    throw error;
  }

  return supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl;
}

export default function PortalApp() {
  const configured = hasSupabaseConfig();
  const supabase = useMemo(() => createSupabaseBrowserClient(), []);
  const [session, setSession] = useState<Session | null>(null);
  const [profile, setProfile] = useState<Profile | null>(null);
  const [profiles, setProfiles] = useState<Profile[]>([]);
  const [posts, setPosts] = useState<Post[]>([]);
  const [loading, setLoading] = useState(configured);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [activeTab, setActiveTab] = useState<"feed" | "profile" | "admin">("feed");
  const liveRefreshTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const loadPortal = useCallback(async (
    client = supabase,
    userId = session?.user.id,
    options: { showLoading?: boolean } = {},
  ) => {
    if (!client || !userId) return;

    if (options.showLoading !== false) {
      setLoading(true);
    }
    setNotice("");

    const [profileResult, profilesResult, postsResult, mediaResult, commentsResult] =
      await Promise.all([
        client.from("profiles").select("*").eq("id", userId).single(),
        client.from("profiles").select("*").order("created_at", { ascending: true }),
        client.from("posts").select("*").order("created_at", { ascending: false }),
        client.from("post_media").select("*").order("sort_order", { ascending: true }),
        client.from("comments").select("*").order("created_at", { ascending: true }),
      ]);

    if (profileResult.error) {
      setNotice(profileResult.error.message);
      setLoading(false);
      return;
    }

    const nextProfiles = (profilesResult.data ?? []) as Profile[];
    const profileMap = new Map(nextProfiles.map((item) => [item.id, item]));
    const mediaByPost = new Map<string, Media[]>();
    const commentsByPost = new Map<string, CommentRow[]>();

    ((mediaResult.data ?? []) as Media[]).forEach((item) => {
      mediaByPost.set(item.post_id, [...(mediaByPost.get(item.post_id) ?? []), item]);
    });

    ((commentsResult.data ?? []) as CommentRow[]).forEach((item) => {
      commentsByPost.set(item.post_id, [
        ...(commentsByPost.get(item.post_id) ?? []),
        { ...item, author: profileMap.get(item.author_id) },
      ]);
    });

    const nextPosts = ((postsResult.data ?? []) as Post[]).map((post) => ({
      ...post,
      author: profileMap.get(post.author_id),
      media: mediaByPost.get(post.id) ?? [],
      comments: commentsByPost.get(post.id) ?? [],
    }));

    setProfile(profileResult.data as Profile);
    setProfiles(nextProfiles);
    setPosts(nextPosts);
    setLoading(false);
  }, [session?.user.id, supabase]);

  useEffect(() => {
    if (!supabase) {
      return;
    }

    supabase.auth.getSession().then(({ data }) => {
      setSession(data.session);
      if (data.session) {
        void loadPortal(supabase, data.session.user.id);
      } else {
        setLoading(false);
      }
    });

    const { data: listener } = supabase.auth.onAuthStateChange((_event, nextSession) => {
      setSession(nextSession);
      if (nextSession) {
        void loadPortal(supabase, nextSession.user.id);
      } else {
        setProfile(null);
        setProfiles([]);
        setPosts([]);
        setLoading(false);
      }
    });

    return () => listener.subscription.unsubscribe();
  }, [loadPortal, supabase]);

  useEffect(() => {
    if (!supabase || !session) {
      return;
    }

    const refreshPortal = () => {
      if (liveRefreshTimer.current) {
        clearTimeout(liveRefreshTimer.current);
      }

      liveRefreshTimer.current = setTimeout(() => {
        void loadPortal(supabase, session.user.id, { showLoading: false });
      }, 250);
    };

    const channel = supabase
      .channel(`portal-live-${session.user.id}`)
      .on("postgres_changes", { event: "*", schema: "public", table: "profiles" }, refreshPortal)
      .on("postgres_changes", { event: "*", schema: "public", table: "posts" }, refreshPortal)
      .on("postgres_changes", { event: "*", schema: "public", table: "post_media" }, refreshPortal)
      .on("postgres_changes", { event: "*", schema: "public", table: "comments" }, refreshPortal)
      .subscribe();

    return () => {
      if (liveRefreshTimer.current) {
        clearTimeout(liveRefreshTimer.current);
        liveRefreshTimer.current = null;
      }

      void supabase.removeChannel(channel);
    };
  }, [loadPortal, session, supabase]);

  if (!configured) {
    return <SetupScreen />;
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-slate-50 text-slate-700">
        <div className="flex items-center gap-3 rounded-lg border border-slate-200 bg-white px-5 py-4 shadow-sm">
          <Loader2 className="h-5 w-5 animate-spin text-blue-700" />
          Loading your private portal
        </div>
      </main>
    );
  }

  if (!session || !profile) {
    return <LoginScreen supabase={supabase} notice={notice} setNotice={setNotice} />;
  }

  return (
    <main className="min-h-screen bg-slate-50 text-slate-950">
      <header className="sticky top-0 z-20 border-b border-blue-100 bg-white/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-between px-4 py-3">
          <div className="flex items-center gap-3">
            <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-blue-700 text-white">
              <BriefcaseBusiness className="h-5 w-5" />
            </div>
            <div>
              <p className="text-sm font-semibold uppercase tracking-[0.18em] text-blue-700">
                Postinger
              </p>
              <h1 className="text-lg font-semibold">Career Development Portal</h1>
            </div>
          </div>
          <button
            className="inline-flex h-10 items-center gap-2 rounded-md border border-slate-200 px-3 text-sm font-medium text-slate-700 transition hover:border-blue-200 hover:text-blue-700"
            onClick={() => supabase?.auth.signOut()}
            title="Sign out"
            type="button"
          >
            <LogOut className="h-4 w-4" />
            Sign out
          </button>
        </div>
      </header>

      <div className="mx-auto grid max-w-6xl gap-5 px-4 py-6 lg:grid-cols-[240px_1fr]">
        <aside className="h-fit rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
          <div className="flex items-center gap-3 border-b border-slate-100 pb-4">
            <Avatar profile={profile} size="lg" />
            <div className="min-w-0">
              <p className="truncate font-semibold">{profile.full_name}</p>
              <p className="truncate text-sm text-slate-500">@{profile.username}</p>
            </div>
          </div>
          <nav className="mt-4 grid gap-1">
            <TabButton
              active={activeTab === "feed"}
              icon={<MessageCircle />}
              label="Feed"
              onClick={() => setActiveTab("feed")}
            />
            <TabButton
              active={activeTab === "profile"}
              icon={<UserRound />}
              label="Profile"
              onClick={() => setActiveTab("profile")}
            />
            {profile.role === "admin" ? (
              <TabButton
                active={activeTab === "admin"}
                icon={<Shield />}
                label="Admin"
                onClick={() => setActiveTab("admin")}
              />
            ) : null}
          </nav>
        </aside>

        <section className="min-w-0">
          {notice ? (
            <div className="mb-4 rounded-lg border border-blue-200 bg-blue-50 px-4 py-3 text-sm text-blue-800">
              {notice}
            </div>
          ) : null}
          {activeTab === "feed" ? (
            <Feed
              busy={busy}
              posts={posts}
              profile={profile}
              setBusy={setBusy}
              setNotice={setNotice}
              supabase={supabase}
              reload={() => loadPortal()}
            />
          ) : null}
          {activeTab === "profile" ? (
            <ProfilePanel
              busy={busy}
              profile={profile}
              setBusy={setBusy}
              setNotice={setNotice}
              supabase={supabase}
              reload={() => loadPortal()}
            />
          ) : null}
          {activeTab === "admin" && profile.role === "admin" ? (
            <AdminPanel
              session={session}
              profiles={profiles}
              reload={() => loadPortal()}
              setNotice={setNotice}
            />
          ) : null}
        </section>
      </div>
    </main>
  );
}

function SetupScreen() {
  return (
    <main className="flex min-h-screen items-center justify-center bg-slate-50 px-4 text-slate-950">
      <section className="w-full max-w-2xl rounded-lg border border-slate-200 bg-white p-6 shadow-sm">
        <div className="mb-4 flex items-center gap-3 text-blue-700">
          <Lock className="h-6 w-6" />
          <h1 className="text-2xl font-semibold text-slate-950">Supabase setup needed</h1>
        </div>
        <p className="text-slate-600">
          Add your Supabase values to <span className="font-mono">.env.local</span>, then run the SQL in{" "}
          <span className="font-mono">supabase/schema.sql</span>.
        </p>
        <pre className="mt-4 overflow-x-auto rounded-md bg-slate-950 p-4 text-sm text-slate-100">
{`NEXT_PUBLIC_SUPABASE_URL=...
NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY=...
SUPABASE_SERVICE_ROLE_KEY=...`}
        </pre>
      </section>
    </main>
  );
}

function LoginScreen({
  supabase,
  notice,
  setNotice,
}: {
  supabase: SupabaseClient | null;
  notice: string;
  setNotice: (value: string) => void;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setNotice("");

    const { error } = await supabase.auth.signInWithPassword({
      email: usernameToAuthEmail(username),
      password,
    });

    if (error) {
      setNotice("Username or password is incorrect.");
    }

    setBusy(false);
  }

  return (
    <main className="flex min-h-screen bg-slate-50 text-slate-950">
      <section className="hidden flex-1 items-center justify-center bg-blue-800 px-10 text-white lg:flex">
        <div className="max-w-lg">
          <p className="mb-3 text-sm font-semibold uppercase tracking-[0.22em] text-blue-100">
            Private network
          </p>
          <h1 className="text-5xl font-semibold leading-tight">A focused career space for two people.</h1>
          <p className="mt-5 text-lg leading-8 text-blue-100">
            Share milestones, photos, plans, encouragement, and thoughtful replies in a clean professional feed.
          </p>
        </div>
      </section>
      <section className="flex flex-1 items-center justify-center px-4 py-10">
        <form
          className="w-full max-w-md rounded-lg border border-slate-200 bg-white p-6 shadow-sm"
          onSubmit={submit}
        >
          <div className="mb-6 flex items-center gap-3">
            <div className="flex h-11 w-11 items-center justify-center rounded-lg bg-blue-700 text-white">
              <BriefcaseBusiness className="h-5 w-5" />
            </div>
            <div>
              <h2 className="text-2xl font-semibold">Welcome back</h2>
              <p className="text-sm text-slate-500">Sign in with your email or username and password.</p>
            </div>
          </div>
          {notice ? (
            <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">
              {notice}
            </div>
          ) : null}
          <label className="text-sm font-medium text-slate-700" htmlFor="username">
            Email or username
          </label>
          <input
            className="mt-2 h-11 w-full rounded-md border border-slate-200 px-3 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
            id="username"
            autoComplete="username"
            value={username}
            onChange={(event) => setUsername(event.target.value)}
            required
          />
          <PasswordField
            label="Password"
            value={password}
            onChange={setPassword}
            wrapperClassName="mt-4 block text-sm font-medium text-slate-700"
          />
          <button
            className="mt-6 inline-flex h-11 w-full items-center justify-center gap-2 rounded-md bg-blue-700 px-4 font-semibold text-white transition hover:bg-blue-800 disabled:cursor-not-allowed disabled:opacity-70"
            disabled={busy}
            type="submit"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Lock className="h-4 w-4" />}
            Sign in
          </button>
        </form>
      </section>
    </main>
  );
}

function Feed({
  busy,
  posts,
  profile,
  setBusy,
  setNotice,
  supabase,
  reload,
}: {
  busy: boolean;
  posts: Post[];
  profile: Profile;
  setBusy: (value: boolean) => void;
  setNotice: (value: string) => void;
  supabase: SupabaseClient | null;
  reload: () => void;
}) {
  const [body, setBody] = useState("");
  const [videoUrl, setVideoUrl] = useState("");
  const [files, setFiles] = useState<FileList | null>(null);

  async function createPost(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;

    if (!body.trim() && !files?.length && !videoUrl.trim()) {
      setNotice("Write a message, add photos, or add a video link.");
      return;
    }

    setBusy(true);
    setNotice("");

    try {
      const postId = crypto.randomUUID();
      const mediaRows = [];
      const selectedFiles = Array.from(files ?? []);

      for (const [index, file] of selectedFiles.entries()) {
        const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, "-");
        const path = `${profile.id}/${postId}/${Date.now()}-${index}-${cleanName}`;
        const url = await uploadPublicFile(supabase, "post-media", path, file);
        mediaRows.push({
          post_id: postId,
          media_type: "image",
          url,
          storage_path: path,
          alt_text: cleanName,
          sort_order: index,
        });
      }

      if (videoUrl.trim()) {
        mediaRows.push({
          post_id: postId,
          media_type: "external_video",
          url: videoUrl.trim(),
          storage_path: null,
          alt_text: "Video link",
          sort_order: mediaRows.length,
        });
      }

      const { error: postError } = await supabase
        .from("posts")
        .insert({ id: postId, author_id: profile.id, body: body.trim() });

      if (postError) {
        throw postError;
      }

      if (mediaRows.length) {
        const { error: mediaError } = await supabase.from("post_media").insert(mediaRows);
        if (mediaError) throw mediaError;
      }

      setBody("");
      setVideoUrl("");
      setFiles(null);
      reload();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not upload media.");
    }

    setBusy(false);
  }

  return (
    <div className="grid gap-4">
      <form className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm" onSubmit={createPost}>
        <div className="flex gap-3">
          <Avatar profile={profile} />
          <textarea
            className="min-h-28 flex-1 resize-y rounded-md border border-slate-200 p-3 outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
            placeholder="Share a career update, milestone, plan, or thought..."
            value={body}
            onChange={(event) => setBody(event.target.value)}
          />
        </div>
        <div className="mt-3 grid gap-3 md:grid-cols-[1fr_1fr_auto]">
          <label className="flex h-11 cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-3 text-sm font-medium text-slate-600 transition hover:border-blue-200 hover:text-blue-700">
            <ImagePlus className="h-4 w-4" />
            {files?.length ? `${files.length} photo(s) selected` : "Add photos"}
            <input
              className="sr-only"
              type="file"
              accept="image/*"
              multiple
              onChange={(event) => setFiles(event.target.files)}
            />
          </label>
          <div className="relative">
            <PlaySquare className="pointer-events-none absolute left-3 top-3.5 h-4 w-4 text-slate-400" />
            <input
              className="h-11 w-full rounded-md border border-slate-200 pl-9 pr-3 text-sm outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
              placeholder="Future video link"
              value={videoUrl}
              onChange={(event) => setVideoUrl(event.target.value)}
            />
          </div>
          <button
            className="inline-flex h-11 items-center justify-center gap-2 rounded-md bg-blue-700 px-5 font-semibold text-white transition hover:bg-blue-800 disabled:opacity-70"
            disabled={busy}
            type="submit"
          >
            {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
            Post
          </button>
        </div>
      </form>
      {posts.map((post) => (
        <PostCard key={post.id} post={post} profile={profile} supabase={supabase} reload={reload} />
      ))}
      {!posts.length ? (
        <div className="rounded-lg border border-dashed border-slate-300 bg-white p-8 text-center text-slate-500">
          No posts yet.
        </div>
      ) : null}
    </div>
  );
}

function PostCard({
  post,
  profile,
  supabase,
  reload,
}: {
  post: Post;
  profile: Profile;
  supabase: SupabaseClient | null;
  reload: () => void;
}) {
  const [comment, setComment] = useState("");
  const [replyTo, setReplyTo] = useState<string | null>(null);
  const [reply, setReply] = useState("");
  const topComments = post.comments.filter((item) => !item.parent_id);

  async function addComment(body: string, parentId: string | null) {
    if (!supabase || !body.trim()) return;

    const { error } = await supabase.from("comments").insert({
      post_id: post.id,
      author_id: profile.id,
      parent_id: parentId,
      body: body.trim(),
    });

    if (!error) {
      setComment("");
      setReply("");
      setReplyTo(null);
      reload();
    }
  }

  return (
    <article className="rounded-lg border border-slate-200 bg-white p-4 shadow-sm">
      <div className="flex items-start gap-3">
        <Avatar profile={post.author} />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-semibold">{post.author?.full_name ?? "Unknown member"}</p>
            <span className="text-sm text-slate-400">@{post.author?.username}</span>
            <span className="text-sm text-slate-400">{formatDate(post.created_at)}</span>
          </div>
          {post.author?.headline ? <p className="text-sm text-slate-500">{post.author.headline}</p> : null}
        </div>
      </div>
      {post.body ? <p className="mt-4 whitespace-pre-line leading-7 text-slate-800">{post.body}</p> : null}
      {post.media.length ? <MediaGrid media={post.media} /> : null}
      <div className="mt-4 border-t border-slate-100 pt-4">
        <form
          className="flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            void addComment(comment, null);
          }}
        >
          <input
            className="h-10 flex-1 rounded-md border border-slate-200 px-3 text-sm outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
            placeholder="Write a comment..."
            value={comment}
            onChange={(event) => setComment(event.target.value)}
          />
          <button
            className="inline-flex h-10 w-10 items-center justify-center rounded-md bg-blue-700 text-white transition hover:bg-blue-800"
            title="Send comment"
            type="submit"
          >
            <Send className="h-4 w-4" />
          </button>
        </form>
        <div className="mt-4 grid gap-3">
          {topComments.map((item) => (
            <div key={item.id} className="rounded-md bg-slate-50 p-3">
              <CommentView comment={item} />
              <button
                className="mt-2 inline-flex items-center gap-1 text-sm font-medium text-blue-700"
                onClick={() => setReplyTo(replyTo === item.id ? null : item.id)}
                type="button"
              >
                <Reply className="h-3.5 w-3.5" />
                Reply
              </button>
              {replyTo === item.id ? (
                <form
                  className="mt-2 flex gap-2"
                  onSubmit={(event) => {
                    event.preventDefault();
                    void addComment(reply, item.id);
                  }}
                >
                  <input
                    className="h-9 flex-1 rounded-md border border-slate-200 px-3 text-sm outline-none focus:border-blue-500"
                    placeholder="Write a reply..."
                    value={reply}
                    onChange={(event) => setReply(event.target.value)}
                  />
                  <button
                    className="inline-flex h-9 w-9 items-center justify-center rounded-md bg-blue-700 text-white"
                    title="Send reply"
                    type="submit"
                  >
                    <Send className="h-4 w-4" />
                  </button>
                </form>
              ) : null}
              {post.comments
                .filter((replyItem) => replyItem.parent_id === item.id)
                .map((replyItem) => (
                  <div key={replyItem.id} className="ml-5 mt-3 border-l-2 border-blue-100 pl-3">
                    <CommentView comment={replyItem} />
                  </div>
                ))}
            </div>
          ))}
        </div>
      </div>
    </article>
  );
}

function MediaGrid({ media }: { media: Media[] }) {
  return (
    <div className="mt-4 grid gap-2 md:grid-cols-2">
      {media.map((item) =>
        item.media_type === "image" ? (
          <img
            key={item.id}
            alt={item.alt_text ?? "Post image"}
            className="max-h-[420px] w-full rounded-md border border-slate-100 object-cover"
            src={item.url}
          />
        ) : (
          <a
            key={item.id}
            className="flex min-h-24 items-center gap-3 rounded-md border border-blue-100 bg-blue-50 p-4 font-medium text-blue-800"
            href={item.url}
            rel="noreferrer"
            target="_blank"
          >
            <PlaySquare className="h-6 w-6" />
            Open video link
          </a>
        ),
      )}
    </div>
  );
}

function CommentView({ comment }: { comment: CommentRow }) {
  return (
    <div className="flex gap-2">
      <Avatar profile={comment.author} size="sm" />
      <div>
        <p className="text-sm">
          <span className="font-semibold">{comment.author?.full_name ?? "Member"}</span>{" "}
          <span className="text-slate-400">{formatDate(comment.created_at)}</span>
        </p>
        <p className="text-sm leading-6 text-slate-700">{comment.body}</p>
      </div>
    </div>
  );
}

function ProfilePanel({
  busy,
  profile,
  setBusy,
  setNotice,
  supabase,
  reload,
}: {
  busy: boolean;
  profile: Profile;
  setBusy: (value: boolean) => void;
  setNotice: (value: string) => void;
  supabase: SupabaseClient | null;
  reload: () => void;
}) {
  const [fullName, setFullName] = useState(profile.full_name);
  const [headline, setHeadline] = useState(profile.headline);
  const [oldPassword, setOldPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");

  async function saveProfile(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;

    setBusy(true);
    setNotice("");

    const form = event.currentTarget as HTMLFormElement;
    const file = (form.elements.namedItem("avatar") as HTMLInputElement).files?.[0];
    let avatarUrl = profile.avatar_url;

    try {
      if (file) {
        const cleanName = file.name.replace(/[^a-zA-Z0-9._-]/g, "-");
        avatarUrl = await uploadPublicFile(
          supabase,
          "profile-media",
          `${profile.id}/${Date.now()}-${cleanName}`,
          file,
        );
      }

      const { error } = await supabase
        .from("profiles")
        .update({
          full_name: fullName.trim(),
          headline: headline.trim(),
          avatar_url: avatarUrl,
          updated_at: new Date().toISOString(),
        })
        .eq("id", profile.id);

      if (error) throw error;

      setNotice("Profile updated.");
      reload();
    } catch (error) {
      setNotice(error instanceof Error ? error.message : "Could not update profile.");
    }

    setBusy(false);
  }

  async function changePassword(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;

    setBusy(true);
    setNotice("");

    const verify = await supabase.auth.signInWithPassword({
      email: usernameToAuthEmail(profile.auth_email ?? profile.username),
      password: oldPassword,
    });

    if (verify.error) {
      setNotice("Old password is incorrect.");
      setBusy(false);
      return;
    }

    const { error } = await supabase.auth.updateUser({ password: newPassword });

    if (error) {
      setNotice(error.message);
    } else {
      setOldPassword("");
      setNewPassword("");
      setNotice("Password changed.");
    }

    setBusy(false);
  }

  return (
    <div className="grid gap-4">
      <form className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm" onSubmit={saveProfile}>
        <h2 className="mb-4 text-xl font-semibold">Profile</h2>
        <div className="grid gap-4 md:grid-cols-[auto_1fr]">
          <div className="flex flex-col items-center gap-3">
            <Avatar profile={profile} size="xl" />
            <label className="inline-flex h-10 cursor-pointer items-center gap-2 rounded-md border border-slate-200 px-3 text-sm font-medium text-slate-600 hover:text-blue-700">
              <Camera className="h-4 w-4" />
              Photo
              <input className="sr-only" name="avatar" type="file" accept="image/*" />
            </label>
          </div>
          <div className="grid gap-3">
            <TextField label="Full name" value={fullName} onChange={setFullName} />
            <TextField label="Headline" value={headline} onChange={setHeadline} />
            <button
              className="inline-flex h-11 w-fit items-center gap-2 rounded-md bg-blue-700 px-5 font-semibold text-white hover:bg-blue-800 disabled:opacity-70"
              disabled={busy}
              type="submit"
            >
              {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
              Save profile
            </button>
          </div>
        </div>
      </form>
      <form className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm" onSubmit={changePassword}>
        <h2 className="mb-4 text-xl font-semibold">Change password</h2>
        <div className="grid gap-3 md:grid-cols-2">
          <PasswordField label="Old password" value={oldPassword} onChange={setOldPassword} />
          <PasswordField label="New password" value={newPassword} onChange={setNewPassword} />
        </div>
        <button
          className="mt-4 inline-flex h-11 items-center gap-2 rounded-md bg-blue-700 px-5 font-semibold text-white hover:bg-blue-800 disabled:opacity-70"
          disabled={busy}
          type="submit"
        >
          <KeyRound className="h-4 w-4" />
          Change password
        </button>
      </form>
    </div>
  );
}

function AdminPanel({
  session,
  profiles,
  reload,
  setNotice,
}: {
  session: Session;
  profiles: Profile[];
  reload: () => void;
  setNotice: (value: string) => void;
}) {
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [fullName, setFullName] = useState("");
  const [headline, setHeadline] = useState("Career development member");
  const [saving, setSaving] = useState(false);

  async function createUser(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setNotice("");

    const response = await fetch("/api/admin/users", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({ username, password, fullName, headline, role: "member" }),
    });
    const result = await response.json();

    if (!response.ok) {
      setNotice(result.error ?? "Could not create user.");
    } else {
      setUsername("");
      setPassword("");
      setFullName("");
      setHeadline("Career development member");
      setNotice("User created.");
      reload();
    }

    setSaving(false);
  }

  return (
    <div className="grid gap-4">
      <form className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm" onSubmit={createUser}>
        <div className="mb-4 flex items-center gap-2">
          <Users className="h-5 w-5 text-blue-700" />
          <h2 className="text-xl font-semibold">Admin user setup</h2>
        </div>
        <div className="grid gap-3 md:grid-cols-2">
          <TextField label="Username" value={username} onChange={setUsername} />
          <PasswordField label="Temporary password" value={password} onChange={setPassword} />
          <TextField label="Full name" value={fullName} onChange={setFullName} />
          <TextField label="Headline" value={headline} onChange={setHeadline} />
        </div>
        <button
          className="mt-4 inline-flex h-11 items-center gap-2 rounded-md bg-blue-700 px-5 font-semibold text-white hover:bg-blue-800 disabled:opacity-70"
          disabled={saving}
          type="submit"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Plus className="h-4 w-4" />}
          Add user
        </button>
      </form>
      <div className="rounded-lg border border-slate-200 bg-white p-5 shadow-sm">
        <h2 className="mb-4 text-xl font-semibold">Users</h2>
        <div className="grid gap-3">
          {profiles.map((item) => (
            <AdminUserCard
              key={item.id}
              profile={item}
              reload={reload}
              session={session}
              setNotice={setNotice}
            />
          ))}
        </div>
      </div>
    </div>
  );
}

function AdminUserCard({
  profile,
  session,
  reload,
  setNotice,
}: {
  profile: Profile;
  session: Session;
  reload: () => void;
  setNotice: (value: string) => void;
}) {
  const [fullName, setFullName] = useState(profile.full_name);
  const [headline, setHeadline] = useState(profile.headline);
  const [role, setRole] = useState<Role>(profile.role);
  const [isActive, setIsActive] = useState(profile.is_active);
  const [password, setPassword] = useState("");
  const [saving, setSaving] = useState(false);

  async function saveUser(event: FormEvent) {
    event.preventDefault();
    setSaving(true);
    setNotice("");

    const response = await fetch("/api/admin/users", {
      method: "PATCH",
      headers: {
        "Content-Type": "application/json",
        Authorization: `Bearer ${session.access_token}`,
      },
      body: JSON.stringify({
        id: profile.id,
        fullName,
        headline,
        role,
        isActive,
        password,
      }),
    });
    const result = await response.json();

    if (!response.ok) {
      setNotice(result.error ?? "Could not update user.");
    } else {
      setPassword("");
      setNotice("User updated.");
      reload();
    }

    setSaving(false);
  }

  return (
    <form className="rounded-md border border-slate-100 p-3" onSubmit={saveUser}>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Avatar profile={profile} />
          <div>
            <p className="font-semibold">{profile.full_name}</p>
            <p className="text-sm text-slate-500">@{profile.username}</p>
          </div>
        </div>
        <span className="rounded-md bg-blue-50 px-2.5 py-1 text-xs font-semibold uppercase tracking-wide text-blue-700">
          {profile.role}
        </span>
      </div>
      <div className="grid gap-3 md:grid-cols-2">
        <TextField label="Full name" value={fullName} onChange={setFullName} />
        <TextField label="Headline" value={headline} onChange={setHeadline} />
        <label className="block text-sm font-medium text-slate-700">
          Role
          <select
            className="mt-2 h-11 w-full rounded-md border border-slate-200 px-3 font-normal outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
            value={role}
            onChange={(event) => setRole(event.target.value as Role)}
          >
            <option value="member">Member</option>
            <option value="admin">Admin</option>
          </select>
        </label>
        <PasswordField
          label="New password"
          value={password}
          onChange={setPassword}
          placeholder="Leave blank to keep current"
          required={false}
        />
      </div>
      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <label className="inline-flex items-center gap-2 text-sm font-medium text-slate-700">
          <input
            className="h-4 w-4 rounded border-slate-300 text-blue-700"
            type="checkbox"
            checked={isActive}
            onChange={(event) => setIsActive(event.target.checked)}
          />
          Active account
        </label>
        <button
          className="inline-flex h-10 items-center gap-2 rounded-md bg-blue-700 px-4 text-sm font-semibold text-white hover:bg-blue-800 disabled:opacity-70"
          disabled={saving}
          type="submit"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          Save user
        </button>
      </div>
    </form>
  );
}

function Avatar({ profile, size = "md" }: { profile?: Profile; size?: "sm" | "md" | "lg" | "xl" }) {
  const sizes = {
    sm: "h-8 w-8 text-xs",
    md: "h-11 w-11 text-sm",
    lg: "h-14 w-14 text-base",
    xl: "h-24 w-24 text-2xl",
  };

  if (profile?.avatar_url) {
    return (
      <img
        alt={profile.full_name}
        className={`${sizes[size]} shrink-0 rounded-lg border border-blue-100 object-cover`}
        src={profile.avatar_url}
      />
    );
  }

  return (
    <div
      className={`${sizes[size]} flex shrink-0 items-center justify-center rounded-lg bg-blue-100 font-semibold text-blue-800`}
    >
      {initials(profile)}
    </div>
  );
}

function TabButton({
  active,
  icon,
  label,
  onClick,
}: {
  active: boolean;
  icon: React.ReactElement<{ className?: string }>;
  label: string;
  onClick: () => void;
}) {
  return (
    <button
      className={`inline-flex h-10 items-center gap-2 rounded-md px-3 text-sm font-medium transition ${
        active ? "bg-blue-700 text-white" : "text-slate-600 hover:bg-blue-50 hover:text-blue-700"
      }`}
      onClick={onClick}
      type="button"
    >
      {icon}
      {label}
    </button>
  );
}

function TextField({
  label,
  value,
  onChange,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
}) {
  return (
    <label className="block text-sm font-medium text-slate-700">
      {label}
      <input
        className="mt-2 h-11 w-full rounded-md border border-slate-200 px-3 font-normal outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        required
      />
    </label>
  );
}

function PasswordField({
  label,
  value,
  onChange,
  placeholder,
  required = true,
  wrapperClassName = "block text-sm font-medium text-slate-700",
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  required?: boolean;
  wrapperClassName?: string;
}) {
  const [visible, setVisible] = useState(false);

  return (
    <label className={wrapperClassName}>
      {label}
      <span className="relative mt-2 block">
        <input
          className="h-11 w-full rounded-md border border-slate-200 px-3 pr-11 font-normal outline-none transition focus:border-blue-500 focus:ring-4 focus:ring-blue-100"
          type={visible ? "text" : "password"}
          autoComplete="off"
          data-lpignore="true"
          data-1p-ignore="true"
          data-form-type="other"
          placeholder={placeholder}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          required={required}
        />
        <button
          className="absolute right-2 top-1/2 inline-flex h-8 w-8 -translate-y-1/2 items-center justify-center rounded-md text-slate-500 transition hover:bg-slate-100 hover:text-blue-700"
          onClick={() => setVisible((current) => !current)}
          title={visible ? "Hide password" : "Show password"}
          type="button"
        >
          {visible ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
        </button>
      </span>
    </label>
  );
}
