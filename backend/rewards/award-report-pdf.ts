import { buffer } from "node:stream/consumers";
import PDFDocument from "pdfkit";
import { formatAmount, STATUS_LABEL, type AwardReport, type ReportAward } from "@/shared/rewards/award-report";

const navy = "#0D2038";
const gold = "#F1BF51";
const muted = "#506279";
const title = "Historical Bonus & Award Report";
const regular = "Helvetica";
const bold = "Helvetica-Bold";
const inset = 26;
const padding = 6;
const columns = [
  ["Agent / Code", 126], ["Bonus tier", 161], ["Period", 86], ["Credits", 52],
  ["Amount (PKR)", 101], ["Status", 102], ["Awarded", 81], ["Marked paid", 81],
] as const;
const statusInk: Partial<Record<ReportAward["displayStatus"], string>> = {
  paid: "#126447", earned: "#24578B", cancelled: "#923A34", reversed: "#923A34", superseded: muted,
};
const capitalize = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const money = (decimal: string) => "PKR " + formatAmount(decimal);

// PDF standard fonts use WinAnsi. Avoid interpreting unsupported code points as unrelated glyphs.
function printable(text: string) {
  return text.replace(/\s+/gu, " ").replace(/[^\x20-\x7e\xa0-\xff€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ]/gu,
    (c) => c.normalize("NFKD").replace(/\p{Mark}/gu, "").replace(/[^\x20-\x7e]/gu, "?"));
}

type Cell = { text: string; note?: string; strong?: boolean; ink?: string };

/** Render only the matched award snapshots and totals supplied by the authenticated report query. */
export async function renderAwardReport(report: AwardReport): Promise<Buffer> {
  const { filters, totals, timezone, awards } = report;
  const generated = new Date(report.generatedAt);
  const doc = new PDFDocument({
    size: "A4", layout: "landscape", margin: 0,
    info: { Title: title, Author: "FE Sales Arena", CreationDate: generated },
  });
  const { width, height } = doc.page;
  const inner = width - inset * 2;
  const bottom = height - 36;
  const dates = new Intl.DateTimeFormat("en-GB", { timeZone: timezone, day: "2-digit", month: "short", year: "numeric" });
  const time = generated.toLocaleTimeString("en-GB", { timeZone: timezone });
  const category = filters.kind === "all" ? "All bonus types" : capitalize(filters.kind) + " bonuses";
  const status = filters.status === "all" ? "All statuses" : STATUS_LABEL[filters.status];
  const audience = filters.audience === "all" ? "All audiences" : capitalize(filters.audience);
  const agent = report.agents.find((a) => a.userCode === filters.userCode);
  const selection = agent ? agent.agentName + " (" + agent.userCode + ")" : filters.userCode;
  const filterLine = printable([status, audience, selection || (!filters.search ? "All agents" : ""), filters.search && "Search “" + filters.search + "”"].filter(Boolean).join(" / "));

  function label(value: string, x: number, y: number, w: number, size: number, color: string, font = regular, align: "left" | "right" = "left") {
    doc.font(font).fontSize(size).fillColor(color).text(value, x, y, { width: w, align });
    return doc.y;
  }

  function summary(top: number) {
    const figures = [
      ["Records", totals.count.toLocaleString("en-US"), 73],
      ["Agents", totals.uniqueAgents.toLocaleString("en-US"), 69],
      ["Fulfilled / paid (" + totals.paidCount + ")", money(totals.paid), 162],
      ["Earned / pending", money(totals.outstanding), 162],
      ["Superseded", money(totals.superseded), 162],
      ["Cancelled", money(totals.cancelled), 162],
    ] as const;
    doc.roundedRect(inset, top, inner, 49, 4).fillAndStroke("#FFFFFF", "#DCE1E7");
    let x = inset;
    for (const [key, value, w] of figures) {
      if (x > inset) doc.rect(x, top + 9, 0.6, 31).fill("#DCE1E7");
      label(key.toUpperCase(), x + 10, top + 10, w - 18, 8, muted, bold);
      doc.font(bold).fontSize(14);
      const size = Math.min(14, 14 * (w - 20) / doc.widthOfString(value));
      label(value, x + 10, top + 24, w - 18, size, navy, bold);
      x += w;
    }
    const amounts = [
      "Effective entitlement " + money(totals.cash),
      "Payable portion of paid awards " + money(totals.paidPayable),
      "Reversed " + money(totals.reversed),
    ];
    const end = label(amounts.join("     /     "), inset, top + 59, inner, 9, navy, bold);
    return label("Paid reflects Admin status. Totals exclude superseded, cancelled and reversed tiers. Credits show the recorded qualifying milestone.", inset, end + 3, inner, 8.5, muted);
  }

  let page = 0;
  function startPage() {
    if (page > 0) doc.addPage();
    page++;
    const first = page === 1;
    const band = first ? 81 : 51;
    doc.rect(0, 0, width, height).fill("#FCFAF4");
    doc.rect(0, 0, width, band).fill(navy);
    doc.rect(0, band, width, 2.5).fill(gold);
    label("FE SALES ARENA", inset, first ? 13 : 10, inner, 10, gold, bold);
    label(title, inset, first ? 30 : 25, 420, first ? 22 : 15, "#FFFFFF", bold);
    if (first) label("Generated " + dates.format(generated) + " at " + time + "   /   " + timezone, inset, 60, inner, 9, "#CDD6E1");
    label(printable(report.periodLabel), width - inset - 330, first ? 21 : 10, 330, first ? 16 : 13, "#FFFFFF", bold, "right");
    label(category, width - inset - 330, first ? 44 : 28, 330, 10, gold, bold, "right");

    doc.rect(inset, bottom + 6, inner, 0.8).fill("#CAA45B");
    label("Generated from FE Sales Arena Admin Control Center.", inset, bottom + 14, 400, 8.5, muted);
    label(dates.format(generated) + "     /     Page " + page, width - inset - 240, bottom + 14, 240, 8.5, navy, bold, "right");

    let y = label(filterLine, inset, band + 13, inner, 9.5, navy, bold) + 9;
    if (first) y = summary(y) + 12;
    doc.rect(inset, y, inner, 24).fill(navy);
    let x = inset;
    for (const [key, w] of columns) {
      label(key.toUpperCase(), x + padding, y + 8, w - 2 * padding, 8, "#FFFFFF", bold, key === "Amount (PKR)" ? "right" : "left");
      x += w;
    }
    return y + 24;
  }

  function cells(a: ReportAward): Cell[] {
    const cash = a.rewardType === "cash";
    const source = a.source === "recovery" ? "Owner recovery" : a.recoveredBy ? "Owner catch-up" : "Automatic";
    return [
      { text: a.agentName, note: a.userCode, strong: true },
      { text: a.programName, note: capitalize(a.kind) + " / " + source },
      { text: a.periodLabel },
      { text: String(a.validatedAtAward), strong: true },
      { text: cash ? (a.currency === "PKR" ? "" : a.currency + " ") + formatAmount(a.amount) : a.prizeLabel || a.rewardType,
        note: cash && a.effective && a.amount !== a.payableAmount ? "Payable " + formatAmount(a.payableAmount) : undefined, strong: true },
      { text: STATUS_LABEL[a.displayStatus], ink: statusInk[a.displayStatus], strong: true,
        note: a.supersededByName ? "Replaced by " + a.supersededByName : a.supersedesId ? "Upgrade +" + formatAmount(a.incrementAmount) : undefined },
      { text: dates.format(new Date(a.createdAt)) },
      { text: a.paidAt ? dates.format(new Date(a.paidAt)) : "—" },
    ];
  }

  // Measure wrapped text in the exact font and width used for drawing. A row always moves as a unit.
  let y = startPage();
  if (!awards.length) label("No award records matched these filters.", inset, y + 18, inner, 11, muted);
  awards.forEach((award, index) => {
    const row = cells(award).map((cell, i) => {
      const w = columns[i][1] - 2 * padding;
      const font = cell.strong ? bold : regular;
      const text = printable(cell.text);
      const note = cell.note && printable(cell.note);
      const h = doc.font(font).fontSize(9).heightOfString(text, { width: w });
      const noteHeight = note ? doc.font(regular).fontSize(8).heightOfString(note, { width: w }) + 2 : 0;
      return { text, note, w, font, ink: cell.ink ?? navy, height: h + noteHeight };
    });
    const rowHeight = Math.ceil(Math.max(...row.map((cell) => cell.height))) + 12;
    if (y + rowHeight > bottom) y = startPage();
    doc.rect(inset, y, inner, rowHeight).fill(index % 2 ? "#F0F4F7" : "#FFFFFF");
    let x = inset + padding;
    row.forEach((cell, i) => {
      const align = columns[i][0] === "Amount (PKR)" ? "right" : "left";
      const top = y + (rowHeight - cell.height) / 2;
      const end = label(cell.text, x, top, cell.w, 9, cell.ink, cell.font, align);
      if (cell.note) label(cell.note, x, end + 2, cell.w, 8, muted, regular, align);
      x += columns[i][1];
    });
    y += rowHeight;
  });
  doc.end();
  return buffer(doc);
}
