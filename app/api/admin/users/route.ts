import { createClient } from "@supabase/supabase-js";
import type { NextRequest } from "next/server";

const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

function json(body: unknown, status = 200) {
  return Response.json(body, { status });
}

function getServiceClient() {
  if (!supabaseUrl || !serviceRoleKey) {
    return null;
  }

  return createClient(supabaseUrl, serviceRoleKey, {
    auth: {
      autoRefreshToken: false,
      persistSession: false,
    },
  });
}

function cleanUsername(username: unknown) {
  return String(username ?? "")
    .trim()
    .toLowerCase();
}

function authEmailFor(username: string) {
  return `${username}@postinger.local`;
}

async function requireAdmin(request: NextRequest) {
  const admin = getServiceClient();

  if (!admin) {
    return {
      error: json(
        { error: "Missing NEXT_PUBLIC_SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY." },
        500,
      ),
      admin: null,
      userId: null,
    };
  }

  const token = request.headers.get("authorization")?.replace("Bearer ", "");

  if (!token) {
    return { error: json({ error: "Missing authorization token." }, 401), admin, userId: null };
  }

  const {
    data: { user },
    error: userError,
  } = await admin.auth.getUser(token);

  if (userError || !user) {
    return { error: json({ error: "Invalid session." }, 401), admin, userId: null };
  }

  const { data: profile, error: profileError } = await admin
    .from("profiles")
    .select("role,is_active")
    .eq("id", user.id)
    .single();

  if (profileError || profile?.role !== "admin" || !profile?.is_active) {
    return { error: json({ error: "Admin access required." }, 403), admin, userId: user.id };
  }

  return { error: null, admin, userId: user.id };
}

export async function POST(request: NextRequest) {
  const { error, admin } = await requireAdmin(request);

  if (error || !admin) {
    return error;
  }

  const body = await request.json().catch(() => ({}));
  const username = cleanUsername(body.username);
  const password = String(body.password ?? "");
  const fullName = String(body.fullName ?? username).trim();
  const headline = String(body.headline ?? "Career development member").trim();
  const role = body.role === "admin" ? "admin" : "member";

  if (!/^[a-z0-9_]{3,24}$/.test(username)) {
    return json({ error: "Username must be 3-24 lowercase letters, numbers, or underscores." }, 400);
  }

  if (password.length < 8) {
    return json({ error: "Password must be at least 8 characters." }, 400);
  }

  const authEmail = authEmailFor(username);
  const { data: authData, error: createError } = await admin.auth.admin.createUser({
    email: authEmail,
    password,
    email_confirm: true,
    user_metadata: {
      username,
      full_name: fullName,
    },
  });

  if (createError || !authData.user) {
    return json({ error: createError?.message ?? "Could not create user." }, 400);
  }

  const { error: profileError } = await admin.from("profiles").insert({
    id: authData.user.id,
    username,
    auth_email: authEmail,
    full_name: fullName,
    headline,
    role,
    is_active: true,
  });

  if (profileError) {
    await admin.auth.admin.deleteUser(authData.user.id);
    return json({ error: profileError.message }, 400);
  }

  return json({ id: authData.user.id, username, role }, 201);
}

export async function PATCH(request: NextRequest) {
  const { error, admin } = await requireAdmin(request);

  if (error || !admin) {
    return error;
  }

  const body = await request.json().catch(() => ({}));
  const id = String(body.id ?? "");
  const nextPassword = String(body.password ?? "");
  const updates = {
    full_name: String(body.fullName ?? "").trim(),
    headline: String(body.headline ?? "").trim(),
    role: body.role === "admin" ? "admin" : "member",
    is_active: Boolean(body.isActive),
    updated_at: new Date().toISOString(),
  };

  if (!id) {
    return json({ error: "User id is required." }, 400);
  }

  if (nextPassword) {
    if (nextPassword.length < 8) {
      return json({ error: "Password must be at least 8 characters." }, 400);
    }

    const { error: passwordError } = await admin.auth.admin.updateUserById(id, {
      password: nextPassword,
    });

    if (passwordError) {
      return json({ error: passwordError.message }, 400);
    }
  }

  const { error: profileError } = await admin.from("profiles").update(updates).eq("id", id);

  if (profileError) {
    return json({ error: profileError.message }, 400);
  }

  return json({ ok: true });
}
