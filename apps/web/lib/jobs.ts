import type { User } from "@supabase/supabase-js";
import { getSupabase } from "@/lib/supabase";
import { createClient as createServerSupabase } from "@/lib/supabase/server";
import { isAdmin } from "@/lib/admin";
import { isValidUuid } from "@/lib/upload-security";
import type { JobStatus } from "@/components/StatusPill";

export interface Job {
  id: string;
  shop_id: string;
  shop_name: string;
  user_id: string;
  status: JobStatus;
  price_paise: number;
  pages: number;
  copies: number;
  color: boolean;
  paper: string;
  duplex: boolean;
  orientation: "portrait" | "landscape";
  file_name: string;
  created_at: string;
  updated_at: string;
}

export interface AuthorizedJob {
  id: string;
  shop_id: string;
  user_id: string | null;
  status: string;
  price_paise: number;
  pages: number;
  copies: number;
  color: boolean;
  paper: string;
  duplex: boolean;
  orientation: string;
  razorpay_order_id: string | null;
  payment_method: string | null;
  created_at: string;
  updated_at: string;
  shop_owner_id: string | null;
  shop_virtual_mode: boolean;
  shop_status: string | null;
  shop_online_payments_enabled: boolean;
}

export async function authorizeJobAccess(
  jobId: string,
  options?: { shopOwnerOrAdminOnly?: boolean }
): Promise<
  | {
      ok: true;
      user: User;
      job: AuthorizedJob;
      isAdmin: boolean;
      isOwner: boolean;
      isShopOwner: boolean;
    }
  | { ok: false; status: 400 | 401 | 403 | 404; error: string }
> {
  const authed = await createServerSupabase();
  const {
    data: { user },
  } = await authed.auth.getUser();

  if (!user) {
    return { ok: false, status: 401, error: "Unauthorized" };
  }

  if (!isValidUuid(jobId)) {
    return { ok: false, status: 400, error: "Invalid job ID" };
  }

  const supabase = getSupabase();
  const { data: job, error: jobErr } = await supabase
    .from("print_jobs")
    .select(
      "id, shop_id, user_id, status, price_paise, pages, copies, color, paper, duplex, orientation, razorpay_order_id, payment_method, created_at, updated_at"
    )
    .eq("id", jobId)
    .maybeSingle();

  if (jobErr || !job) {
    return { ok: false, status: 404, error: "Job not found" };
  }

  const { data: shop } = await supabase
    .from("shops")
    .select("owner_id, virtual_mode, status, online_payments_enabled")
    .eq("id", job.shop_id)
    .maybeSingle();

  const admin = isAdmin(user);
  const isOwner = !!job.user_id && job.user_id === user.id;
  const isShopOwner = !!shop?.owner_id && shop.owner_id === user.id;

  const allowed = options?.shopOwnerOrAdminOnly
    ? isShopOwner || admin
    : isOwner || isShopOwner || admin;

  if (!allowed) {
    return { ok: false, status: 403, error: "Forbidden" };
  }

  return {
    ok: true,
    user,
    isAdmin: admin,
    isOwner,
    isShopOwner,
    job: {
      ...job,
      shop_owner_id: shop?.owner_id ?? null,
      shop_virtual_mode: !!shop?.virtual_mode,
      shop_status: shop?.status ?? null,
      shop_online_payments_enabled: shop?.online_payments_enabled ?? true,
    },
  };
}

interface JobRow extends Omit<Job, "shop_name" | "file_name"> {
  file_path: string | null;
  shops: { name: string } | null;
}

export async function fetchUserJobsSafe(
  userId: string,
  limit?: number
): Promise<{ jobs: Job[]; error: string | null }> {
  // print_jobs has RLS with no SELECT policy for authenticated users, so the
  // anon client returns [] even for the owner. Service-role bypasses RLS; the
  // user_id filter keeps the scope correct.
  let query = getSupabase()
    .from("print_jobs")
    .select(`
      id,
      shop_id,
      user_id,
      status,
      price_paise,
      pages,
      copies,
      color,
      paper,
      duplex,
      orientation,
      file_path,
      created_at,
      updated_at,
      shops (
        name
      )
    `)
    .eq("user_id", userId)
    .order("created_at", { ascending: false });

  if (limit) query = query.limit(limit);

  const { data, error } = await query;
  if (error) {
    console.error("[jobs] fetchUserJobs failed:", error);
    return { jobs: [], error: "Could not load your print history right now." };
  }
  if (!data) return { jobs: [], error: null };

  const jobs = (data as unknown as JobRow[]).map(({ file_path, shops, ...item }) => {
    const parts = file_path ? file_path.split("/") : [];
    const rawName = parts[parts.length - 1] || "document.pdf";
    return {
      ...item,
      shop_name: shops?.name || "HIMMER Shop",
      orientation: item.orientation || "portrait",
      file_name: rawName.replace(/^[0-9]+_/, ""),
    };
  });
  return { jobs, error: null };
}

export async function fetchUserJobs(userId: string, limit?: number): Promise<Job[]> {
  const { jobs } = await fetchUserJobsSafe(userId, limit);
  return jobs;
}
