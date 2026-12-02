/** PDF export: A4, day by day, each Timeline card as a row with a type-coloured edge. Loaded only when used. */
import { jsPDF } from "jspdf";
import interRegular from "@/assets/fonts/Inter-Regular.ttf?url";
import interSemi from "@/assets/fonts/Inter-SemiBold.ttf?url";
import interBold from "@/assets/fonts/Inter-Bold.ttf?url";
import type { EntryKind, ExportEntry, TripExport } from "./model";
import { fmtMinutes } from "./model";

type RGB = [number, number, number];

const INK: RGB = [15, 23, 42];
const BODY: RGB = [51, 65, 85];
const MUTED: RGB = [100, 116, 139];
const LINE: RGB = [226, 232, 240];
const BAND: RGB = [241, 245, 249];

const KIND_COLOR: Record<EntryKind, RGB> = {
  travel: [37, 99, 235],
  arrival: [37, 99, 235],
  stay: [124, 58, 237],
  "stay-night": [124, 58, 237],
  "stay-checkout": [124, 58, 237],
  meal: [217, 119, 6],
  activity: [13, 148, 136],
};

// Layout (pt)
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 40; // side margin
const TOP = 48;
const BOTTOM = 52;
const TIME_X = M + 12;
const TIME_W = 74;
const BODY_X = TIME_X + TIME_W + 10;
const COST_W = 78;
const BODY_W = PAGE_W - M - COST_W - BODY_X - 8;

async function fontBase64(url: string) {
  const buf = await (await fetch(url)).arrayBuffer();
  let bin = "";
  const bytes = new Uint8Array(buf);
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

async function loadFonts(doc: jsPDF) {
  const [r, s, b] = await Promise.all([fontBase64(interRegular), fontBase64(interSemi), fontBase64(interBold)]);
  doc.addFileToVFS("Inter-Regular.ttf", r);
  doc.addFont("Inter-Regular.ttf", "Inter", "normal");
  doc.addFileToVFS("Inter-SemiBold.ttf", s);
  doc.addFont("Inter-SemiBold.ttf", "Inter", "semibold");
  doc.addFileToVFS("Inter-Bold.ttf", b);
  doc.addFont("Inter-Bold.ttf", "Inter", "bold");
}

const rupees = (n: number) => `₹${Math.round(n).toLocaleString("en-IN")}`;

// Anything outside the embedded font (emoji, Devanagari…) would print as boxes; keep it readable instead.
function clean(text: string) {
  return text.replace(/[\u{1F000}-\u{1FFFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, "").replace(/[^\x09\x0A\x20-ſ -⁯₹€←-→✓○●°]/g, "?");
}

type Line = { text: string; font: string; size: number; color: RGB; gapBefore?: number; indent?: number; check?: boolean };

export async function buildPdf(data: TripExport): Promise<Blob> {
  const doc = new jsPDF({ unit: "pt", format: "a4", compress: true });
  await loadFonts(doc);
  doc.setProperties({ title: `${data.tripName} itinerary`, creator: "Move" });

  let y = TOP;

  const set = (font: string, size: number, color: RGB) => {
    doc.setFont("Inter", font);
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  const wrap = (text: string, font: string, size: number, width: number): string[] => {
    doc.setFont("Inter", font);
    doc.setFontSize(size);
    return doc.splitTextToSize(clean(text), width) as string[];
  };
  const lh = (size: number) => size * 1.38;

  let currentDayHeading: (() => void) | null = null;
  const newPage = () => {
    doc.addPage();
    y = TOP;
    currentDayHeading?.();
  };
  const ensure = (h: number) => {
    if (y + h > PAGE_H - BOTTOM) newPage();
  };

  /* ---------- Title block ---------- */
  set("bold", 24, INK);
  for (const t of wrap(data.tripName, "bold", 24, PAGE_W - 2 * M)) {
    doc.text(t, M, y + 18);
    y += 30;
  }
  set("normal", 10.5, MUTED);
  const sub = [data.destination, data.dates].filter(Boolean).join("  ·  ");
  if (sub) {
    doc.text(clean(sub), M, y + 6);
    y += 18;
  }

  // Stats strip
  y += 8;
  const stats: [string, string][] = [
    [String(data.dayCount), data.dayCount === 1 ? "Day" : "Days"],
    [String(data.itemCount), data.itemCount === 1 ? "Plan" : "Plans"],
  ];
  if (data.totalCost > 0) stats.push([rupees(data.totalCost), "Planned spend"]);
  const statW = (PAGE_W - 2 * M - 8 * (stats.length - 1)) / stats.length;
  stats.forEach(([value, label], i) => {
    const x = M + i * (statW + 8);
    doc.setFillColor(...BAND);
    doc.roundedRect(x, y, statW, 46, 8, 8, "F");
    set("bold", 15, INK);
    doc.text(value, x + 12, y + 21);
    set("normal", 8.5, MUTED);
    doc.text(label, x + 12, y + 36);
  });
  y += 46 + 22;

  /* ---------- Days ---------- */
  for (const day of data.days) {
    const summary = [
      day.plannedMinutes ? `Planned ${fmtMinutes(day.plannedMinutes)}` : "",
      day.travelMinutes ? `Travel ${fmtMinutes(day.travelMinutes)}` : "",
      day.cost ? rupees(day.cost) : "",
    ].filter(Boolean).join("  ·  ");
    const place = [day.city, day.weather].filter(Boolean).join("  ·  ");

    const drawHeading = (cont: boolean) => {
      doc.setFillColor(...BAND);
      doc.roundedRect(M, y, PAGE_W - 2 * M, place || summary ? 42 : 28, 8, 8, "F");
      set("bold", 12, INK);
      const head = `${day.dayLabel}${day.dateLabel ? "  ·  " + day.dateLabel : ""}${cont ? "  (continued)" : ""}`;
      doc.text(head, M + 12, y + 18);
      if (summary) {
        set("semibold", 9, BODY);
        doc.text(summary, PAGE_W - M - 12, y + 18, { align: "right" });
      }
      if (place) {
        set("normal", 9, MUTED);
        doc.text(clean(place), M + 12, y + 33);
      }
      y += (place || summary ? 42 : 28) + 6;
    };

    // Keep the heading with at least the start of the first card
    ensure(42 + 60);
    currentDayHeading = null;
    drawHeading(false);
    currentDayHeading = () => drawHeading(true);

    if (day.entries.length === 0) {
      set("normal", 10, MUTED);
      doc.text("Nothing planned", BODY_X, y + 14);
      y += 28;
    }

    day.entries.forEach((e, i) => {
      drawEntry(e, i === day.entries.length - 1);
    });

    currentDayHeading = null;
    y += 16;
  }

  function entryLines(e: ExportEntry): Line[] {
    const lines: Line[] = [];
    const push = (text: string, font: string, size: number, color: RGB, extra: Partial<Line> = {}) => {
      wrap(text, font, size, BODY_W - (extra.indent ?? 0)).forEach((t, k) => lines.push({ text: t, font, size, color, ...extra, gapBefore: k === 0 ? extra.gapBefore : 0 }));
    };
    push(e.typeLabel.toUpperCase(), "semibold", 7.5, KIND_COLOR[e.kind]);
    push(e.title || "Untitled", "semibold", 11.5, INK, { gapBefore: 1 });
    if (e.route) push(e.route, "normal", 9.5, BODY, { gapBefore: 2 });
    if (e.location) push(e.location, "normal", 9.5, BODY, { gapBefore: e.route ? 0 : 2 });
    if (e.stayInfo) push(e.stayInfo, "normal", 9, MUTED, { gapBefore: 2 });
    if (e.forMembers) push(`For ${e.forMembers}`, "normal", 9, MUTED, { gapBefore: 2 });
    if (e.notes) e.notes.split(/\n+/).forEach((p, k) => push(p, "normal", 9.5, BODY, { gapBefore: k === 0 ? 5 : 2 }));
    if (e.checklist.length) {
      const done = e.checklist.filter(c => c.done).length;
      push(`Checklist  ${done}/${e.checklist.length}`, "semibold", 8.5, MUTED, { gapBefore: 6 });
      // Box drawn by hand; only the first line of a wrapped item gets one
      e.checklist.forEach(c => {
        const start = lines.length;
        push(c.text, "normal", 9.5, c.done ? MUTED : BODY, { gapBefore: 2, indent: 15 });
        lines[start].check = c.done;
      });
    }
    if (e.documents.length) {
      push("Documents", "semibold", 8.5, MUTED, { gapBefore: 6 });
      e.documents.forEach(d => push(`•  ${d}`, "normal", 9.5, BODY, { gapBefore: 2 }));
    }
    return lines;
  }

  function drawEntry(e: ExportEntry, isLast: boolean) {
    const lines = entryLines(e);
    const pad = 9;
    const height = lines.reduce((h, l) => h + lh(l.size) + (l.gapBefore ?? 0), 0) + pad * 2;
    // Short cards move whole to the next page; long ones (big notes / checklists) flow across.
    if (height <= PAGE_H - TOP - BOTTOM - 60) ensure(height);
    else ensure(80);

    const color = KIND_COLOR[e.kind];
    let segTop = y;
    const closeSegment = () => {
      doc.setFillColor(...color);
      doc.roundedRect(M, segTop + 4, 3, Math.max(y - segTop - 8, 6), 1.5, 1.5, "F");
    };

    // Time column
    set("semibold", 10, INK);
    if (e.start) doc.text(e.start, TIME_X, y + pad + 14);
    set("normal", 8.5, MUTED);
    let ty = y + pad + 27;
    if (e.end) {
      const nextDay = e.end.endsWith(" (+1 day)");
      doc.text(`to ${e.end.replace(" (+1 day)", "")}`, TIME_X, ty);
      ty += 11;
      if (nextDay) {
        doc.text("next day", TIME_X, ty);
        ty += 11;
      }
    }
    if (e.duration) doc.text(e.duration, TIME_X, ty);

    // Cost column
    if (e.cost) {
      set("semibold", 10.5, INK);
      doc.text(rupees(e.cost), PAGE_W - M, y + pad + 14, { align: "right" });
      if (e.costLocal) {
        set("normal", 8.5, MUTED);
        doc.text(clean(e.costLocal), PAGE_W - M, y + pad + 27, { align: "right" });
      }
    }

    // Body
    y += pad;
    for (const l of lines) {
      const step = lh(l.size) + (l.gapBefore ?? 0);
      if (y + step > PAGE_H - BOTTOM) {
        closeSegment();
        newPage();
        segTop = y;
      }
      y += step;
      set(l.font, l.size, l.color);
      doc.text(l.text, BODY_X + (l.indent ?? 0), y - l.size * 0.38);
      if (l.check !== undefined) {
        const bx = BODY_X + 1;
        const by = y - l.size * 0.38 - 7.6;
        doc.setLineWidth(0.8);
        if (l.check) {
          doc.setFillColor(...MUTED);
          doc.roundedRect(bx, by, 8.5, 8.5, 2, 2, "F");
          doc.setDrawColor(255, 255, 255);
          doc.setLineWidth(1.1);
          doc.lines([[2, 2], [3.6, -4.2]], bx + 1.9, by + 4.4);
        } else {
          doc.setDrawColor(...MUTED);
          doc.roundedRect(bx, by, 8.5, 8.5, 2, 2, "S");
        }
      }
    }
    y += pad;
    closeSegment();

    if (!isLast) {
      doc.setDrawColor(...LINE);
      doc.setLineWidth(0.6);
      doc.line(BODY_X, y, PAGE_W - M, y);
    }
  }

  /* ---------- Footer on every page ---------- */
  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    set("normal", 8, MUTED);
    doc.text(clean(`${data.tripName}  ·  Exported from Move on ${data.generatedAt}`), M, PAGE_H - 26);
    doc.text(`${p} / ${pages}`, PAGE_W - M, PAGE_H - 26, { align: "right" });
  }

  return doc.output("blob");
}
