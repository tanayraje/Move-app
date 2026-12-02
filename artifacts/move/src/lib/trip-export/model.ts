/**
 * Turns a trip's Timeline into a plain, day-by-day model that both the Excel and the PDF export read.
 * It carries everything the Timeline shows (stay check-in, nights and check-out, overnight legs again as an
 * arrival on the next day, each day's city and weather), with each day in time order.
 */
import { addDays, differenceInCalendarDays, format } from "date-fns";
import type { ItineraryItem, Trip, TripDocument } from "@/lib/types";
import type { DayWeather } from "@/hooks/use-weather";
import { formatTime12 } from "@/lib/time";
import { convertFromINR, formatCurrency } from "@/lib/countries";
import { getDayNumber, isDayLabel, safeParseDate } from "@/lib/utils";

export type EntryKind = "travel" | "arrival" | "stay" | "stay-night" | "stay-checkout" | "meal" | "activity";

export interface ExportEntry {
  kind: EntryKind;
  /** "Flight", "Train", "Breakfast", "Stay", "Activity"… */
  typeLabel: string;
  title: string;
  /** "2:05 PM" (or "" when no time is set) */
  start: string;
  /** "4:10 PM", "4:10 PM (+1 day)" or "" */
  end: string;
  /** "2h 05m" or "" */
  duration: string;
  /** "Bangalore → Mumbai" for travel */
  route: string;
  location: string;
  /** Stay check-in / check-out line */
  stayInfo: string;
  /** Card cost in INR. Only on the card itself, never repeated on night / check-out / arrival rows. */
  cost?: number;
  /** Same cost in the trip's currency, e.g. "₫4,20,000", when that currency isn't INR */
  costLocal: string;
  /** Who it's for, when it isn't everyone */
  forMembers: string;
  notes: string;
  checklist: { text: string; done: boolean }[];
  documents: string[];
}

export interface ExportDay {
  /** "Day 1" */
  dayLabel: string;
  /** "Thu, Dec 3" ("" for wishlist days) */
  dateLabel: string;
  city: string;
  /** "31° / 24° · Partly cloudy" (+ " · typical") */
  weather: string;
  plannedMinutes: number;
  travelMinutes: number;
  cost: number;
  entries: ExportEntry[];
}

export interface TripExport {
  tripName: string;
  destination: string;
  /** "Dec 3 – Dec 9, 2026", or "Wishlist" */
  dates: string;
  dayCount: number;
  itemCount: number;
  totalCost: number;
  currency: string;
  generatedAt: string;
  days: ExportDay[];
}

export interface ExportInput {
  trip: Trip;
  items: ItineraryItem[];
  documents: TripDocument[];
  members: { id: string; name: string }[];
  weatherByDate: Record<string, DayWeather>;
}

/* ------------------------------------------------------------------ */

const WEATHER_LABEL: Record<string, string> = {
  clear: "Clear",
  partly: "Partly cloudy",
  cloudy: "Cloudy",
  fog: "Fog",
  drizzle: "Drizzle",
  rain: "Rain",
  storm: "Thunderstorms",
  snow: "Snow",
};

const TRAVEL_LABEL: Record<string, string> = { flight: "Flight", train: "Train", bus: "Bus", car: "Car" };
const MEAL_LABEL: Record<string, string> = { breakfast: "Breakfast", lunch: "Lunch", dinner: "Dinner", drinks: "Drinks" };

function minutesOf(hhmm: string) {
  const m = (hhmm || "").match(/^(\d{1,2}):(\d{2})/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : NaN;
}

function isOvernight(i: ItineraryItem) {
  return i.elementType === "travel" && !!i.startTime && !!i.endTime && minutesOf(i.endTime) < minutesOf(i.startTime);
}

function spanMinutes(i: ItineraryItem) {
  const s = minutesOf(i.startTime);
  const e = minutesOf(i.endTime);
  if (isNaN(s) || isNaN(e)) return 0;
  return e >= s ? e - s : 24 * 60 - s + e;
}

export function fmtMinutes(total: number) {
  if (total <= 0) return "";
  const h = Math.floor(total / 60);
  const m = total % 60;
  if (h === 0) return `${m}m`;
  if (m === 0) return `${h}h`;
  return `${h}h ${String(m).padStart(2, "0")}m`;
}

function nextDayKey(key: string) {
  const n = getDayNumber(key);
  if (n != null) return `Day ${n + 1}`;
  const d = safeParseDate(key);
  return d ? format(addDays(d, 1), "yyyy-MM-dd") : "";
}

function ordinal(n: number) {
  const s = n % 100 >= 11 && n % 100 <= 13 ? "th" : ({ 1: "st", 2: "nd", 3: "rd" } as Record<number, string>)[n % 10] ?? "th";
  return `${n}${s}`;
}

function nightsBetween(from: string, to: string) {
  const a = safeParseDate(from);
  const b = safeParseDate(to);
  if (!a || !b) return 1;
  return Math.max(differenceInCalendarDays(b, a), 1);
}

function shortDate(key: string) {
  const d = safeParseDate(key);
  return d ? format(d, "MMM d") : key;
}

/** The ordered list of day keys the Timeline would show, plus any day that has items outside the trip dates. */
function dayKeys(trip: Trip, items: ItineraryItem[]): string[] {
  const keys: string[] = [];
  const isWishlist = (trip.status || (trip.archived ? "archived" : "active")) === "wishlist";

  if (isWishlist) {
    const fromItems = items.map(i => getDayNumber(i.date) ?? 0);
    const count = Math.max(trip.wishlistDayCount ?? 1, 1, ...fromItems);
    for (let n = 1; n <= count; n++) keys.push(`Day ${n}`);
    return keys;
  }

  const start = safeParseDate(trip.startDate);
  const end = safeParseDate(trip.endDate);
  if (start && end) {
    for (let d = start; differenceInCalendarDays(end, d) >= 0; d = addDays(d, 1)) keys.push(format(d, "yyyy-MM-dd"));
  }
  const extra = Array.from(new Set(items.map(i => i.date).filter(k => k && !isDayLabel(k) && !keys.includes(k))));
  return [...keys, ...extra].sort();
}

/* ------------------------------------------------------------------ */

export function buildTripExport({ trip, items, documents, members, weatherByDate }: ExportInput): TripExport {
  const currency = trip.destinationCurrency || "INR";
  const docName = new Map(documents.map(d => [d.id, d.name || d.fileName]));
  const keys = dayKeys(trip, items);

  const local = (inr?: number) => (inr && currency !== "INR" ? formatCurrency(convertFromINR(inr, currency), currency) : "");

  // Same rule as the Timeline: only name people when it's a subset of a group trip
  const forLabel = (ids?: string[]) => {
    if (members.length < 2 || !ids || ids.length === 0) return "";
    const picked = members.filter(m => ids.includes(m.id));
    if (picked.length === 0 || picked.length === members.length) return "";
    return picked.map(m => m.name).join(", ");
  };

  const common = (i: ItineraryItem) => ({
    location: i.location || "",
    forMembers: forLabel(i.memberIds),
    notes: (i.notes || "").trim(),
    checklist: (i.checklist || []).map(c => ({ text: c.text, done: !!c.done })),
    documents: (i.attachedDocIds || []).map(id => docName.get(id)).filter((n): n is string => !!n),
  });

  const routeOf = (i: ItineraryItem) => {
    const from = (i.fromLocation || "").trim();
    const to = (i.toLocation || "").trim();
    return from || to ? `${from || "?"} → ${to || "?"}` : "";
  };

  const sorted = [...items].sort((a, b) => (a.date || "").localeCompare(b.date || "") || (a.startTime || "").localeCompare(b.startTime || ""));

  const days: ExportDay[] = keys.map((key, idx) => {
    const isLabel = isDayLabel(key);
    const dateObj = isLabel ? null : safeParseDate(key);
    const w = weatherByDate[key];

    // Stays covering this day
    const stays = sorted.filter(i => i.elementType === "accommodation" && i.date <= key && (i.endDate ?? i.date) >= key);
    const stayEntries: { at: string; entry: ExportEntry }[] = stays.map(i => ({ at: i.date === key ? i.startTime || "" : i.endDate === key ? i.endTime || "" : "", entry: stayEntry(i) }));
    function stayEntry(i: ItineraryItem): ExportEntry {
      const out = i.endDate ?? i.date;
      const nights = nightsBetween(i.date, out);
      const stayInfo = `Check-in ${shortDate(i.date)}${i.startTime ? ", " + formatTime12(i.startTime) : ""} · Check-out ${i.endDate ? shortDate(i.endDate) : "not set"}${i.endTime ? ", " + formatTime12(i.endTime) : ""} · ${nights} night${nights === 1 ? "" : "s"}`;
      const base = { title: i.title, route: "", duration: "", stayInfo, costLocal: "", ...common(i) };

      if (i.date === key) {
        return { ...base, kind: "stay", typeLabel: "Stay", start: formatTime12(i.startTime), end: "", cost: i.cost || undefined, costLocal: local(i.cost) };
      }
      if (i.endDate === key) {
        return { ...base, kind: "stay-checkout", typeLabel: "Check-out", start: formatTime12(i.endTime), end: "", notes: "", checklist: [], documents: [] };
      }
      const night = Math.min(Math.max((dateObj && safeParseDate(i.date) ? differenceInCalendarDays(dateObj, safeParseDate(i.date)!) : 0) + 1, 1), nights);
      return { ...base, kind: "stay-night", typeLabel: `${ordinal(night)} night`, start: "", end: "", notes: "", checklist: [], documents: [] };
    }

    // Everything else, plus last night's overnight legs arriving today
    const own = sorted.filter(i => i.date === key && i.elementType !== "accommodation");
    const arrivals = sorted.filter(i => isOvernight(i) && nextDayKey(i.date) === key);

    // One list in time order (nights of a stay have no time, so they lead the day)
    const rows: { at: string; entry: ExportEntry }[] = [
      ...stayEntries,
      ...arrivals.map(i => ({
        at: i.endTime || "",
        entry: {
          kind: "arrival" as const,
          typeLabel: `Arriving · ${TRAVEL_LABEL[i.travelType ?? "flight"] ?? "Travel"}`,
          title: i.title,
          start: formatTime12(i.endTime),
          end: "",
          duration: "",
          route: routeOf(i),
          stayInfo: `Departed ${isDayLabel(i.date) ? i.date : shortDate(i.date)}, ${formatTime12(i.startTime)}`,
          costLocal: "",
          ...common(i),
          notes: "",
          checklist: [],
          documents: [],
        },
      })),
      ...own.map(i => {
        const kind: EntryKind = i.elementType === "travel" ? "travel" : i.elementType === "meal" ? "meal" : "activity";
        const typeLabel =
          i.elementType === "travel" ? TRAVEL_LABEL[i.travelType ?? "flight"] ?? "Travel"
          : i.elementType === "meal" ? MEAL_LABEL[i.mealSubType ?? ""] ?? "Meal"
          : "Activity";
        const end = i.endTime ? formatTime12(i.endTime) + (isOvernight(i) ? " (+1 day)" : "") : "";
        return {
          at: i.startTime || "",
          entry: {
            kind,
            typeLabel,
            title: i.title,
            start: formatTime12(i.startTime),
            end,
            duration: fmtMinutes(spanMinutes(i)),
            route: i.elementType === "travel" ? routeOf(i) : "",
            stayInfo: "",
            cost: i.cost || undefined,
            costLocal: local(i.cost),
            ...common(i),
          },
        };
      }),
    ];
    rows.sort((a, b) => a.at.localeCompare(b.at));

    const entries = rows.map(r => r.entry);

    return {
      dayLabel: isLabel ? key : `Day ${idx + 1}`,
      dateLabel: dateObj ? format(dateObj, "EEE, MMM d") : "",
      city: trip.dayCities?.[key] ?? "",
      weather: w ? `${w.high}° / ${w.low}° · ${WEATHER_LABEL[w.kind] ?? w.kind}${w.source === "typical" ? " · typical" : ""}` : "",
      plannedMinutes: own.reduce((s, i) => s + (isOvernight(i) ? 0 : spanMinutes(i)), 0),
      travelMinutes: own.filter(i => i.elementType === "travel").reduce((s, i) => s + spanMinutes(i), 0),
      cost: entries.reduce((s, e) => s + (e.cost ?? 0), 0),
      entries,
    };
  });

  const isWishlist = (trip.status || "active") === "wishlist";
  const start = safeParseDate(trip.startDate);
  const end = safeParseDate(trip.endDate);
  const dates = isWishlist
    ? "Wishlist"
    : start && end
      ? start.getFullYear() === end.getFullYear()
        ? `${format(start, "MMM d")} – ${format(end, "MMM d, yyyy")}`
        : `${format(start, "MMM d, yyyy")} – ${format(end, "MMM d, yyyy")}`
      : "";

  return {
    tripName: trip.name,
    destination: [trip.destination, trip.state].filter(Boolean).filter((v, i, a) => a.indexOf(v) === i).join(", "),
    dates,
    dayCount: days.length,
    itemCount: items.length,
    totalCost: items.reduce((s, i) => s + (i.cost ?? 0), 0),
    currency,
    generatedAt: format(new Date(), "MMM d, yyyy, h:mm a"),
    days,
  };
}

export function exportFileName(tripName: string, ext: string) {
  const slug = tripName.trim().toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "") || "trip";
  return `${slug}-itinerary.${ext}`;
}

/** Share sheet on phones (Save to Files, WhatsApp, Drive…), a normal download everywhere else. */
export async function deliverFile(blob: Blob, name: string) {
  const file = new File([blob], name, { type: blob.type });
  const touch = typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
  const nav: any = typeof navigator !== "undefined" ? navigator : null;

  if (touch && nav?.canShare?.({ files: [file] })) {
    try {
      await nav.share({ files: [file], title: name });
      return;
    } catch (err: any) {
      if (err?.name === "AbortError") return; // closed the share sheet
      // anything else: fall through to a download
    }
  }

  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 4000);
}
