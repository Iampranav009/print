"use client";

import { useState, useEffect, useCallback } from "react";
import { Plus, Copy, Check, Loader2, Mail, ChevronRight } from "lucide-react";
import { Modal } from "@/components/vendor/Modal";
import { ShopDetailsModal, type EnrichedShop } from "./ShopDetailsModal";

/* ─── Types ─── */
type ShopStatus = "active" | "paused" | "pending";

type Shop = EnrichedShop;

/* ─── Helpers ─── */
function StatusDot({ status }: { status: ShopStatus }) {
  const colors: Record<string, string> = {
    active: "bg-emerald-500",
    paused: "bg-amber-400",
    pending: "bg-zinc-400",
    unclaimed: "bg-amber-400",
    claimed: "bg-emerald-500",
    expired: "bg-zinc-300",
  };
  return (
    <span
      className={`inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full text-xs font-semibold text-zinc-700 bg-zinc-100`}
    >
      <span className={`w-1.5 h-1.5 rounded-full ${colors[status] ?? "bg-zinc-400"}`} aria-hidden="true" />
      {status}
    </span>
  );
}

function CopyButton({ text, label }: { text: string; label: string }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    await navigator.clipboard.writeText(text).catch(() => {});
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };
  return (
    <button
      onClick={copy}
      className="inline-flex items-center gap-1 text-xs font-medium text-indigo-600 hover:text-indigo-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 rounded"
      aria-label={label}
    >
      {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
      {copied ? "Copied" : "Copy"}
    </button>
  );
}

/* ─── Shops Section ─── */
function ShopsSection() {
  const [shops, setShops] = useState<Shop[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);
  const [selectedShop, setSelectedShop] = useState<Shop | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  // New shop form
  const [newName, setNewName] = useState("");
  const [newLocation, setNewLocation] = useState("");
  const [newVirtual, setNewVirtual] = useState(true);

  const fetchShops = useCallback(async () => {
    try {
      const res = await fetch("/api/admin/shops");
      if (res.ok) {
        const data = await res.json();
        setShops(data.shops ?? []);
      }
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    fetchShops();
  }, [fetchShops]);

  const handleCreate = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setCreateError(null);
    try {
      const res = await fetch("/api/admin/shops", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name: newName.trim(),
          location: newLocation.trim() || null,
          virtual_mode: newVirtual,
        }),
      });
      if (!res.ok) {
        const err = await res.json().catch(() => ({}));
        throw new Error(err.error ?? "Failed to create shop");
      }
      await fetchShops();
      setModalOpen(false);
      setNewName("");
      setNewLocation("");
      setNewVirtual(true);
    } catch (err: unknown) {
      setCreateError(err instanceof Error ? err.message : "Failed to create");
    } finally {
      setCreating(false);
    }
  };

  return (
    <>
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title="New shop">
        <form onSubmit={handleCreate} className="space-y-4">
          <div>
            <label htmlFor="new-shop-name" className="block text-sm font-medium text-zinc-700 mb-1">
              Shop name <span className="text-red-500" aria-hidden="true">*</span>
            </label>
            <input
              id="new-shop-name"
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Ravi Print Works"
              className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
              aria-required="true"
            />
          </div>
          <div>
            <label htmlFor="new-shop-location" className="block text-sm font-medium text-zinc-700 mb-1">
              Location <span className="text-xs font-normal text-zinc-400">(optional)</span>
            </label>
            <input
              id="new-shop-location"
              type="text"
              value={newLocation}
              onChange={(e) => setNewLocation(e.target.value)}
              placeholder="Hiranandani Estate, Thane"
              className="w-full px-3 py-2 rounded-xl border border-zinc-200 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
            />
          </div>
          <label className="flex items-center gap-2 cursor-pointer">
            <input
              type="checkbox"
              checked={newVirtual}
              onChange={(e) => setNewVirtual(e.target.checked)}
              className="w-4 h-4 rounded accent-indigo-600"
            />
            <span className="text-sm text-zinc-700">Virtual mode (no physical printer required)</span>
          </label>

          {createError && (
            <p className="text-sm text-red-600 bg-red-50 rounded-xl px-3 py-2" role="alert">{createError}</p>
          )}

          <div className="flex gap-3 pt-1">
            <button
              type="submit"
              disabled={creating || !newName.trim()}
              className="flex-1 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 disabled:opacity-50 text-white text-sm font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
            >
              {creating ? "Creating…" : "Create shop"}
            </button>
            <button
              type="button"
              onClick={() => setModalOpen(false)}
              className="px-4 py-2.5 rounded-xl border border-zinc-200 text-sm font-medium text-zinc-700 hover:bg-zinc-50 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
            >
              Cancel
            </button>
          </div>
        </form>
      </Modal>

      <section className="space-y-3">
        <div className="flex items-center justify-between gap-4">
          <h2 className="text-lg font-semibold text-zinc-900">Shops</h2>
          <button
            onClick={() => setModalOpen(true)}
            className="flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600"
            aria-label="Create new shop"
          >
            <Plus className="w-4 h-4" />
            New shop
          </button>
        </div>

        <div className="bg-white rounded-2xl shadow-sm border border-zinc-100 overflow-hidden">
          {loading ? (
            <div className="p-6 flex justify-center">
              <Loader2 className="w-5 h-5 text-zinc-400 animate-spin" />
            </div>
          ) : shops.length === 0 ? (
            <p className="px-6 py-8 text-sm text-zinc-400 text-center">No shops yet. Create one to get started.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left border-b border-zinc-100">
                    <th className="px-6 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Name</th>
                    <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Location</th>
                    <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Status</th>
                    <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Virtual</th>
                    <th className="px-4 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Owner</th>
                    <th className="px-6 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide">Created</th>
                    <th className="px-6 py-3 text-xs font-medium text-zinc-500 uppercase tracking-wide text-right">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {shops.map((shop) => (
                    <tr key={shop.id} className="border-b border-zinc-100 hover:bg-zinc-50/80 transition-colors">
                      <td className="px-6 py-3 font-medium text-zinc-900">
                        <button
                          type="button"
                          onClick={() => setSelectedShop(shop)}
                          className="font-medium text-zinc-900 hover:text-indigo-600 transition-colors text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 rounded cursor-pointer"
                          title="Click to view full shop details"
                        >
                          {shop.name}
                        </button>
                      </td>
                      <td className="px-4 py-3 text-zinc-500">{shop.location ?? <span className="text-zinc-300">—</span>}</td>
                      <td className="px-4 py-3"><StatusDot status={shop.status} /></td>
                      <td className="px-4 py-3">
                        {shop.virtual_mode && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-indigo-100 text-indigo-700">
                            Virtual
                          </span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        {shop.owner_email ? (
                          <div className="flex flex-col gap-0.5 max-w-[240px]">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              {!shop.is_claimed && (
                                <span className="inline-flex items-center px-1.5 py-0.2 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-700">
                                  Unclaimed
                                </span>
                              )}
                              {shop.owner_name && (
                                <span className="text-xs font-medium text-zinc-800 truncate">
                                  {shop.owner_name}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-1.5">
                              <a
                                href={`mailto:${shop.owner_email}`}
                                onClick={(e) => e.stopPropagation()}
                                className="text-xs text-indigo-600 hover:text-indigo-800 hover:underline truncate inline-flex items-center gap-1 font-medium"
                                title="Compose email"
                              >
                                <Mail className="w-3 h-3 shrink-0 text-indigo-500" />
                                <span className="truncate">{shop.owner_email}</span>
                              </a>
                              <CopyButton text={shop.owner_email} label="Copy email address" />
                            </div>
                          </div>
                        ) : (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full text-xs font-semibold bg-amber-100 text-amber-700">
                            Unclaimed
                          </span>
                        )}
                      </td>
                      <td className="px-6 py-3 text-zinc-400 text-xs">
                        {new Date(shop.created_at).toLocaleDateString("en-IN")}
                      </td>
                      <td className="px-6 py-3 text-right">
                        <button
                          type="button"
                          onClick={() => setSelectedShop(shop)}
                          className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl border border-zinc-200 hover:border-indigo-300 hover:bg-indigo-50/50 text-xs font-medium text-zinc-700 hover:text-indigo-700 transition-colors shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-600 cursor-pointer"
                          aria-label={`View more details for ${shop.name}`}
                          title="View full shop details"
                        >
                          <span>More</span>
                          <ChevronRight className="w-3.5 h-3.5 text-zinc-400" />
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      <ShopDetailsModal
        open={!!selectedShop}
        onClose={() => setSelectedShop(null)}
        shop={selectedShop}
      />
    </>
  );
}

/* ─── Exports ─── */
export function AdminSections() {
  return <ShopsSection />;
}
