import React, { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Check, ChevronDown, Users } from "lucide-react";
import { supabase } from "@/lib/supabase";
import { useSupabaseAuth } from "@/contexts/AuthContext";
import { getAvatarUrl } from "@/lib/avatar";
import { cn } from "@/lib/utils";

/**
 * "Who's this for" on timeline items. An empty list means the item is for everyone,
 * so cards only show members when it's a subset of a trip with 2+ people.
 */

export interface ItemMember {
  id: string;
  name: string;
  avatar: string;
}

/** Active trip members, current user first. Shares the cache with the Expenses tab. */
export function useTripMembers(tripId: string): ItemMember[] {
  const { user } = useSupabaseAuth();
  const { data = [] } = useQuery({
    queryKey: ["trip-members", tripId],
    queryFn: async () => {
      const { data, error } = await supabase.rpc("get_trip_members_all", { p_trip_id: tripId });
      if (error) throw error;
      return data || [];
    },
    enabled: !!tripId,
  });

  return useMemo(
    () =>
      [...(data as any[])]
        .filter((m) => m.status !== "removed")
        .sort((a, b) => (a.user_id === user?.id ? -1 : b.user_id === user?.id ? 1 : 0))
        .map((m) => ({
          id: m.user_id,
          name: m.name?.trim() || m.username?.trim() || m.email?.split("@")[0] || "Unknown",
          avatar: m.avatar || "avatar-1",
        })),
    [data, user?.id]
  );
}

/** The members to show on a card, or null when the item is for everyone / the trip is solo. */
export function useItemMembers(tripId: string, ids?: string[]): ItemMember[] | null {
  const members = useTripMembers(tripId);
  if (members.length < 2 || !ids || ids.length === 0) return null;
  const picked = members.filter((m) => ids.includes(m.id));
  if (picked.length === 0 || picked.length === members.length) return null;
  return picked;
}

function firstName(name: string) {
  return name.split(" ")[0];
}

export function membersLabel(list: ItemMember[]) {
  if (list.length <= 2) return list.map((m) => firstName(m.name)).join(" & ");
  return `${firstName(list[0].name)} +${list.length - 1}`;
}

/** Overlapping avatars + names, tinted by the card that holds it. */
export function MemberTag({
  members,
  ringClass,
  className,
}: {
  members: ItemMember[];
  ringClass: string;
  className?: string;
}) {
  return (
    <div className={cn("flex min-w-0 items-center gap-1.5 text-[12px] font-semibold", className)}>
      <div className="flex shrink-0 items-center">
        {members.slice(0, 3).map((m, i) => (
          <img
            key={m.id}
            src={getAvatarUrl(m.avatar, 40)}
            alt=""
            className={cn("h-5 w-5 rounded-full bg-muted ring-2", ringClass, i > 0 && "-ml-1.5")}
          />
        ))}
      </div>
      <span className="truncate">{membersLabel(members)}</span>
    </div>
  );
}

/** Dropdown checklist for the add/edit sheet. Renders nothing on solo trips. */
export function MemberPicker({
  tripId,
  value,
  onChange,
}: {
  tripId: string;
  value: string[];
  onChange: (ids: string[]) => void;
}) {
  const members = useTripMembers(tripId);
  const [open, setOpen] = useState(false);
  if (members.length < 2) return null;

  const selected = value.filter((id) => members.some((m) => m.id === id));
  const isEveryone = selected.length === 0 || selected.length === members.length;
  const picked = members.filter((m) => selected.includes(m.id));

  const toggle = (id: string) => {
    let next = isEveryone ? [] : [...selected];
    next = next.includes(id) ? next.filter((x) => x !== id) : [...next, id];
    // Never leave an item with nobody: unticking the last person goes back to everyone.
    onChange(next.length === 0 || next.length === members.length ? [] : next);
  };

  return (
    <div className="overflow-hidden rounded-xl border border-border/50 bg-muted/30">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center gap-2 px-4 py-3"
      >
        <Users className="h-4 w-4 shrink-0 text-primary" />
        <span className="text-sm font-bold text-foreground">Who's this for</span>
        <span className="ml-auto truncate text-sm text-muted-foreground">
          {isEveryone ? "Everyone" : membersLabel(picked)}
        </span>
        <ChevronDown
          className={cn("h-4 w-4 shrink-0 text-muted-foreground transition-transform", open && "rotate-180")}
        />
      </button>

      {open && (
        <div className="space-y-1.5 border-t border-border/40 px-4 pb-4 pt-3">
          <button
            type="button"
            onClick={() => onChange([])}
            className={cn(
              "flex w-full items-center gap-3 rounded-xl border px-3 py-2 transition-all",
              isEveryone ? "border-primary bg-primary/5" : "border-border bg-card"
            )}
          >
            <Box checked={isEveryone} />
            <span className="text-sm font-semibold text-foreground">Everyone</span>
          </button>

          {members.map((m) => {
            const on = !isEveryone && selected.includes(m.id);
            return (
              <button
                key={m.id}
                type="button"
                onClick={() => toggle(m.id)}
                className={cn(
                  "flex w-full items-center gap-3 rounded-xl border px-3 py-2 transition-all",
                  on ? "border-primary bg-primary/5" : "border-border bg-card"
                )}
              >
                <Box checked={on} />
                <div className="h-6 w-6 shrink-0 overflow-hidden rounded-full bg-muted">
                  <img src={getAvatarUrl(m.avatar, 48)} alt="" className="h-full w-full" />
                </div>
                <span className="truncate text-sm font-medium text-foreground">{m.name}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

function Box({ checked }: { checked: boolean }) {
  return (
    <div
      className={cn(
        "flex h-5 w-5 shrink-0 items-center justify-center rounded border-2 transition-all",
        checked ? "border-primary bg-primary" : "border-border"
      )}
    >
      {checked && <Check className="h-3 w-3 text-white" />}
    </div>
  );
}
