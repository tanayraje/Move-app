/** Excel export: one "Itinerary" sheet, a band per day, one row per Timeline card. Loaded only when used. */
import ExcelJS from "exceljs";
import type { EntryKind, TripExport } from "./model";
import { fmtMinutes } from "./model";

// Same type colours as the Timeline cards
const KIND_COLOR: Record<EntryKind, string> = {
  travel: "FF2563EB",
  arrival: "FF2563EB",
  stay: "FF7C3AED",
  "stay-night": "FF7C3AED",
  "stay-checkout": "FF7C3AED",
  meal: "FFD97706",
  activity: "FF0D9488",
};

const INK = "FF0F172A";
const MUTED = "FF64748B";
const LINE = "FFE2E8F0";
const BAND = "FFF1F5F9";
const RUPEES = '[>=10000000]"₹"##\\,##\\,##\\,##0;[>=100000]"₹"##\\,##\\,##0;"₹"##,##0';

const COLUMNS = [
  { header: "Day", key: "day", width: 9 },
  { header: "Date", key: "date", width: 13 },
  { header: "City", key: "city", width: 14 },
  { header: "Start", key: "start", width: 10 },
  { header: "End", key: "end", width: 15 },
  { header: "Duration", key: "duration", width: 10 },
  { header: "Type", key: "type", width: 13 },
  { header: "Title", key: "title", width: 30 },
  { header: "Route / Location", key: "where", width: 30 },
  { header: "Stay details", key: "stay", width: 34 },
  { header: "Cost (₹)", key: "cost", width: 12 },
  { header: "Cost (local)", key: "costLocal", width: 14 },
  { header: "For", key: "for", width: 16 },
  { header: "Notes", key: "notes", width: 40 },
  { header: "Checklist", key: "checklist", width: 32 },
  { header: "Documents", key: "docs", width: 26 },
];

export async function buildExcel(data: TripExport): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  wb.creator = "Move";
  wb.created = new Date();

  const ws = wb.addWorksheet("Itinerary", {
    views: [{ state: "frozen", ySplit: 5 }],
    pageSetup: { orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 },
  });
  ws.columns = COLUMNS.map(c => ({ key: c.key, width: c.width }));
  const last = COLUMNS.length;

  // Title block
  ws.mergeCells(1, 1, 1, last);
  const title = ws.getCell(1, 1);
  title.value = data.tripName;
  title.font = { name: "Calibri", size: 18, bold: true, color: { argb: INK } };
  ws.getRow(1).height = 28;

  ws.mergeCells(2, 1, 2, last);
  const meta = [data.destination, data.dates, `${data.dayCount} day${data.dayCount === 1 ? "" : "s"}`, `${data.itemCount} plan${data.itemCount === 1 ? "" : "s"}`];
  if (data.totalCost > 0) meta.push(`₹${Math.round(data.totalCost).toLocaleString("en-IN")} planned`);
  ws.getCell(2, 1).value = meta.filter(Boolean).join("  ·  ");
  ws.getCell(2, 1).font = { size: 11, color: { argb: MUTED } };

  ws.mergeCells(3, 1, 3, last);
  ws.getCell(3, 1).value = `Exported from Move on ${data.generatedAt}`;
  ws.getCell(3, 1).font = { size: 9, italic: true, color: { argb: MUTED } };

  // Header row
  const header = ws.getRow(5);
  header.values = COLUMNS.map(c => c.header);
  header.height = 22;
  header.eachCell(cell => {
    cell.font = { bold: true, size: 10, color: { argb: "FFFFFFFF" } };
    cell.fill = { type: "pattern", pattern: "solid", fgColor: { argb: INK } };
    cell.alignment = { vertical: "middle" };
  });
  ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5, column: last } };

  const border = { bottom: { style: "thin" as const, color: { argb: LINE } } };

  for (const day of data.days) {
    // Day band: city, weather and the day's summary
    const summary = [
      day.city,
      day.weather,
      day.plannedMinutes ? `Planned ${fmtMinutes(day.plannedMinutes)}` : "",
      day.travelMinutes ? `Travel ${fmtMinutes(day.travelMinutes)}` : "",
      day.cost ? `₹${Math.round(day.cost).toLocaleString("en-IN")}` : "",
    ].filter(Boolean).join("  ·  ");

    const band = ws.addRow([`${day.dayLabel}${day.dateLabel ? "  ·  " + day.dateLabel : ""}${summary ? "    " + summary : ""}`]);
    ws.mergeCells(band.number, 1, band.number, last);
    band.height = 20;
    const bc = band.getCell(1);
    bc.font = { bold: true, size: 11, color: { argb: INK } };
    bc.fill = { type: "pattern", pattern: "solid", fgColor: { argb: BAND } };
    bc.alignment = { vertical: "middle" };

    if (day.entries.length === 0) {
      const empty = ws.addRow({ day: day.dayLabel, date: day.dateLabel, city: day.city, title: "Nothing planned" });
      empty.getCell("title").font = { italic: true, color: { argb: MUTED } };
      empty.eachCell(c => (c.border = border));
      continue;
    }

    for (const e of day.entries) {
      const row = ws.addRow({
        day: day.dayLabel,
        date: day.dateLabel,
        city: day.city,
        start: e.start,
        end: e.end,
        duration: e.duration,
        type: e.typeLabel,
        title: e.title,
        where: [e.route, e.location].filter(Boolean).join("\n"),
        stay: e.stayInfo,
        cost: e.cost ?? null,
        costLocal: e.costLocal,
        for: e.forMembers,
        notes: e.notes,
        checklist: e.checklist.map(c => `${c.done ? "✓" : "○"} ${c.text}`).join("\n"),
        docs: e.documents.join("\n"),
      });
      row.eachCell({ includeEmpty: true }, cell => {
        cell.alignment = { vertical: "top", wrapText: true };
        cell.font = { size: 10, color: { argb: INK } };
        cell.border = border;
      });
      for (const k of ["day", "date", "city", "duration", "costLocal", "for"]) row.getCell(k).font = { size: 10, color: { argb: MUTED } };
      row.getCell("type").font = { size: 10, bold: true, color: { argb: KIND_COLOR[e.kind] } };
      row.getCell("title").font = { size: 10, bold: true, color: { argb: INK } };
      row.getCell("cost").numFmt = RUPEES;

      // Give wrapped cells room: Excel doesn't grow rows for merged / formula-free wraps on its own everywhere
      const lines = Math.max(
        1,
        ...[
          [row.getCell("notes").text, 40],
          [row.getCell("where").text, 30],
          [row.getCell("stay").text, 34],
          [row.getCell("checklist").text, 32],
          [row.getCell("docs").text, 26],
          [row.getCell("title").text, 30],
        ].map(([text, width]) =>
          String(text)
            .split("\n")
            .reduce((n, part) => n + Math.max(1, Math.ceil(part.length / ((width as number) * 1.1))), 0)
        )
      );
      row.height = Math.min(15 * lines + 4, 400);
    }
  }

  // Trip total at the bottom
  if (data.totalCost > 0) {
    ws.addRow([]);
    const total = ws.addRow({ title: "Total planned (card costs)", cost: data.totalCost });
    total.getCell("title").font = { bold: true, size: 10 };
    total.getCell("cost").font = { bold: true, size: 10 };
    total.getCell("cost").numFmt = RUPEES;
  }

  const buf = await wb.xlsx.writeBuffer();
  return new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
}
