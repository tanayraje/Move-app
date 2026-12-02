import { useState } from "react";
import { FileSpreadsheet, FileText, Loader2 } from "lucide-react";
import { BottomSheet } from "@/components/ui";
import { useTripMembers } from "@/components/ItemMembers";
import { useDocuments, useItinerary } from "@/hooks/use-store";
import { useTripWeather } from "@/hooks/use-weather";
import { notify } from "@/lib/dialogs";
import { buildTripExport, deliverFile, exportFileName } from "@/lib/trip-export/model";
import type { Trip } from "@/lib/types";

type Format = "xlsx" | "pdf";

/** "Export trip" sheet, opened from the trip's ⋮ menu on Home. */
export function ExportTripSheet({ trip, isOpen, onClose }: { trip: Trip; isOpen: boolean; onClose: () => void }) {
  return (
    <BottomSheet isOpen={isOpen} onClose={onClose} title="Export trip">
      {/* Mounted only while the sheet is open, so Home doesn't load every trip's timeline */}
      <ExportBody trip={trip} onDone={onClose} />
    </BottomSheet>
  );
}

function ExportBody({ trip, onDone }: { trip: Trip; onDone: () => void }) {
  const { data: items, isLoading: itemsLoading } = useItinerary(trip.id);
  const { data: documents = [], isLoading: docsLoading } = useDocuments(trip.id);
  const members = useTripMembers(trip.id);
  const { byDate } = useTripWeather(trip);
  const [busy, setBusy] = useState<Format | null>(null);

  const loading = itemsLoading || docsLoading;
  const count = items?.length ?? 0;

  const run = async (fmt: Format) => {
    if (busy || loading) return;
    setBusy(fmt);
    try {
      const data = buildTripExport({ trip, items: items ?? [], documents, members, weatherByDate: byDate });
      const blob =
        fmt === "xlsx"
          ? await (await import("@/lib/trip-export/excel")).buildExcel(data)
          : await (await import("@/lib/trip-export/pdf")).buildPdf(data);
      await deliverFile(blob, exportFileName(trip.name, fmt));
      onDone();
    } catch (err) {
      console.error("Export failed", err);
      notify("Couldn't create the file. Try again.", "error");
    } finally {
      setBusy(null);
    }
  };

  const options: { fmt: Format; icon: any; tint: string; title: string; sub: string }[] = [
    { fmt: "pdf", icon: FileText, tint: "bg-blue-500/15 text-blue-600", title: "PDF", sub: "Day by day, ready to print or share" },
    { fmt: "xlsx", icon: FileSpreadsheet, tint: "bg-emerald-500/15 text-emerald-600", title: "Excel sheet", sub: "One row per plan, easy to sort and edit" },
  ];

  return (
    <div className="flex flex-col gap-3">
      <p className="-mt-2 mb-1 text-sm text-muted-foreground">
        Everything on the Timeline: times, places, stays, notes, checklists, documents and card costs.
        {!loading && count === 0 && " Nothing is planned yet, so the file will only list the days."}
      </p>

      {options.map(({ fmt, icon: Icon, tint, title, sub }) => (
        <button
          key={fmt}
          type="button"
          onClick={() => run(fmt)}
          disabled={!!busy || loading}
          className="flex w-full items-center gap-3.5 rounded-[20px] border border-border bg-card px-4 py-3.5 text-left transition-transform active:scale-[0.98] disabled:opacity-60"
        >
          <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl ${tint}`}>
            {busy === fmt ? <Loader2 className="h-5 w-5 animate-spin" /> : <Icon className="h-5 w-5" />}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-[15px] font-semibold text-foreground">{title}</span>
            <span className="block text-xs text-muted-foreground">{busy === fmt ? "Preparing…" : sub}</span>
          </span>
        </button>
      ))}
    </div>
  );
}
