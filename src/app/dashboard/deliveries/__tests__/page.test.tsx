// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, within } from "@testing-library/react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import DeliveriesPage from "@/app/dashboard/deliveries/page";

const searchParams = new URLSearchParams();

vi.mock("next/navigation", () => ({
  useSearchParams: () => searchParams,
}));

vi.mock("@/components/print/print-button", () => ({ PrintButton: () => <button type="button">Print</button> }));
vi.mock("@/components/print/print-filters", () => ({ PrintFilters: () => <div /> }));
vi.mock("@/components/print/print-header", () => ({ PrintHeader: ({ children }: { children?: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/print/print-report-layout", () => ({ PrintReportLayout: ({ children }: { children?: React.ReactNode }) => <div>{children}</div> }));
vi.mock("@/components/print/report-print-layout", () => ({ ReportPrintLayout: ({ screen }: { screen: React.ReactNode }) => <>{screen}</> }));
vi.mock("@/components/print/print-summary", () => ({ PrintSummary: () => <div /> }));
vi.mock("@/components/print/print-table", () => ({ PrintTable: () => <div /> }));

vi.mock("@/lib/operational-readiness", () => ({
  getDateKey: () => "2026-08-12",
  getLocalDateKey: () => "2026-08-13",
  calculateOperationalReadiness: () => ({ level: "ready", reason: "Ready", details: [] }),
  getReadinessColor: () => ({ border: "border-white/10", bg: "bg-slate-900/70", text: "text-slate-200" }),
  getReadinessEmoji: () => "✓",
  getReadinessLabel: () => "Ready",
}));

vi.mock("@/lib/collection-aging", () => ({
  calculateCollectionAging: () => ({ waitingDays: 0, agingLevel: "none", agingLabel: "None", isOverdue: false, overdueDays: null, waitingHours: 0 }),
  agingColours: () => ({ border: "border-white/10", bg: "bg-slate-900/70", text: "text-slate-200", dot: "bg-slate-200" }),
  compareCollections: () => 0,
  formatCollectionDuration: () => "0h",
}));

const rows = [
  {
    id: "booking-a",
    trailer_id: "trailer-a",
    driver_id: "driver-a",
    delivery_date: "2026-08-13",
    delivery_time: "09:00:00",
    customer: "Customer A",
    consignee: null,
    delivery_location: "Dock A",
    booking_reference: "REF-A",
    escort_required: false,
    delivered_with_escort: false,
    status: "scheduled",
    notes: null,
    created_at: "2026-08-12T08:00:00.000Z",
    delivered_at: null,
    waiting_collection_since: null,
    collection_due_date: null,
    collected_at: null,
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: { display_name: "Driver A" },
    trailers: { trailer_number: "FS1001", container_number: null, compound_position: null, departure_date: null },
  },
  {
    id: "booking-b",
    trailer_id: "trailer-b",
    driver_id: null,
    delivery_date: "2026-08-13",
    delivery_time: "10:00:00",
    customer: "Customer B",
    consignee: null,
    delivery_location: "Dock B",
    booking_reference: "REF-B",
    escort_required: true,
    delivered_with_escort: true,
    status: "on_delivery",
    notes: null,
    created_at: "2026-08-12T08:00:00.000Z",
    delivered_at: null,
    waiting_collection_since: null,
    collection_due_date: null,
    collected_at: null,
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: null,
    trailers: { trailer_number: "FS1002", container_number: null, compound_position: null, departure_date: null },
  },
  {
    id: "yesterday-scheduled",
    trailer_id: "trailer-y-sched",
    driver_id: null,
    delivery_date: "2026-08-12",
    delivery_time: "08:00:00",
    customer: "Yesterday Scheduled",
    consignee: null,
    delivery_location: "Dock Y",
    booking_reference: "REF-Y-SCHED",
    escort_required: false,
    delivered_with_escort: false,
    status: "scheduled",
    notes: null,
    created_at: "2026-08-11T08:00:00.000Z",
    delivered_at: null,
    waiting_collection_since: null,
    collection_due_date: null,
    collected_at: null,
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: null,
    trailers: { trailer_number: "FS-Y-SCHED", container_number: null, compound_position: null, departure_date: null },
  },
  {
    id: "yesterday-delivered",
    trailer_id: "trailer-y-deliv",
    driver_id: null,
    delivery_date: "2026-08-12",
    delivery_time: "11:00:00",
    customer: "Yesterday Delivered",
    consignee: null,
    delivery_location: "Dock YD",
    booking_reference: "REF-Y-DELIV",
    escort_required: false,
    delivered_with_escort: false,
    status: "delivered",
    notes: null,
    created_at: "2026-08-11T08:00:00.000Z",
    delivered_at: "2026-08-12T12:00:00.000Z",
    waiting_collection_since: null,
    collection_due_date: null,
    collected_at: null,
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: null,
    trailers: { trailer_number: "FS-Y-DELIV", container_number: null, compound_position: null, departure_date: null },
  },
  {
    id: "yesterday-waiting",
    trailer_id: "trailer-y-wait",
    driver_id: null,
    delivery_date: "2026-08-12",
    delivery_time: "12:00:00",
    customer: "Yesterday Waiting",
    consignee: null,
    delivery_location: "Dock YW",
    booking_reference: "REF-Y-WAIT",
    escort_required: false,
    delivered_with_escort: false,
    status: "waiting_collection",
    notes: null,
    created_at: "2026-08-11T08:00:00.000Z",
    delivered_at: "2026-08-12T13:00:00.000Z",
    waiting_collection_since: "2026-08-12T13:05:00.000Z",
    collection_due_date: null,
    collected_at: null,
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: null,
    trailers: { trailer_number: "FS-Y-WAIT", container_number: null, compound_position: null, departure_date: null },
  },
  {
    id: "yesterday-ready",
    trailer_id: "trailer-y-ready",
    driver_id: null,
    delivery_date: "2026-08-11",
    delivery_time: "07:00:00",
    customer: "Yesterday Ready",
    consignee: null,
    delivery_location: "Dock YR",
    booking_reference: "REF-Y-READY",
    escort_required: false,
    delivered_with_escort: false,
    status: "ready",
    notes: null,
    created_at: "2026-08-10T08:00:00.000Z",
    delivered_at: null,
    waiting_collection_since: null,
    collection_due_date: null,
    collected_at: null,
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: null,
    trailers: { trailer_number: "FS-Y-READY", container_number: null, compound_position: null, departure_date: null },
  },
  {
    id: "yesterday-on-delivery",
    trailer_id: "trailer-y-ondel",
    driver_id: null,
    delivery_date: "2026-08-12",
    delivery_time: "09:30:00",
    customer: "Yesterday On Delivery",
    consignee: null,
    delivery_location: "Dock YO",
    booking_reference: "REF-Y-ONDEL",
    escort_required: false,
    delivered_with_escort: false,
    status: "on_delivery",
    notes: null,
    created_at: "2026-08-11T08:00:00.000Z",
    delivered_at: null,
    waiting_collection_since: null,
    collection_due_date: null,
    collected_at: null,
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: null,
    trailers: { trailer_number: "FS-Y-ONDEL", container_number: null, compound_position: null, departure_date: null },
  },
  {
    id: "yesterday-collected",
    trailer_id: "trailer-y-coll",
    driver_id: null,
    delivery_date: "2026-08-12",
    delivery_time: "13:00:00",
    customer: "Yesterday Collected",
    consignee: null,
    delivery_location: "Dock YC",
    booking_reference: "REF-Y-COLL",
    escort_required: false,
    delivered_with_escort: false,
    status: "collected",
    notes: null,
    created_at: "2026-08-11T08:00:00.000Z",
    delivered_at: "2026-08-12T12:00:00.000Z",
    waiting_collection_since: null,
    collection_due_date: null,
    collected_at: "2026-08-12T16:00:00.000Z",
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: null,
    trailers: { trailer_number: "FS-Y-COLL", container_number: null, compound_position: null, departure_date: null },
  },
  {
    id: "yesterday-cancelled",
    trailer_id: "trailer-y-canc",
    driver_id: null,
    delivery_date: "2026-08-12",
    delivery_time: "14:00:00",
    customer: "Yesterday Cancelled",
    consignee: null,
    delivery_location: "Dock YX",
    booking_reference: "REF-Y-CANC",
    escort_required: false,
    delivered_with_escort: false,
    status: "cancelled",
    notes: null,
    created_at: "2026-08-11T08:00:00.000Z",
    delivered_at: null,
    waiting_collection_since: null,
    collection_due_date: null,
    collected_at: null,
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: null,
    trailers: { trailer_number: "FS-Y-CANC", container_number: null, compound_position: null, departure_date: null },
  },
  {
    id: "today-ready",
    trailer_id: "trailer-t-ready",
    driver_id: null,
    delivery_date: "2026-08-13",
    delivery_time: "09:30:00",
    customer: "Today Ready",
    consignee: null,
    delivery_location: "Dock TR",
    booking_reference: "REF-T-READY",
    escort_required: false,
    delivered_with_escort: false,
    status: "ready",
    notes: null,
    created_at: "2026-08-12T08:00:00.000Z",
    delivered_at: null,
    waiting_collection_since: null,
    collection_due_date: null,
    collected_at: null,
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: null,
    trailers: { trailer_number: "FS-T-READY", container_number: null, compound_position: null, departure_date: null },
  },
  {
    id: "today-delivered",
    trailer_id: "trailer-t-deliv",
    driver_id: null,
    delivery_date: "2026-08-13",
    delivery_time: "11:00:00",
    customer: "Today Delivered",
    consignee: null,
    delivery_location: "Dock TD",
    booking_reference: "REF-T-DELIV",
    escort_required: false,
    delivered_with_escort: false,
    status: "delivered",
    notes: null,
    created_at: "2026-08-12T08:00:00.000Z",
    delivered_at: "2026-08-13T11:15:00.000Z",
    waiting_collection_since: null,
    collection_due_date: null,
    collected_at: null,
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: null,
    trailers: { trailer_number: "FS-T-DELIV", container_number: null, compound_position: null, departure_date: null },
  },
  {
    id: "today-waiting",
    trailer_id: "trailer-t-wait",
    driver_id: null,
    delivery_date: "2026-08-13",
    delivery_time: "12:00:00",
    customer: "Today Waiting",
    consignee: null,
    delivery_location: "Dock TW",
    booking_reference: "REF-T-WAIT",
    escort_required: false,
    delivered_with_escort: false,
    status: "waiting_collection",
    notes: null,
    created_at: "2026-08-12T08:00:00.000Z",
    delivered_at: "2026-08-13T12:10:00.000Z",
    waiting_collection_since: "2026-08-13T12:15:00.000Z",
    collection_due_date: null,
    collected_at: null,
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: null,
    trailers: { trailer_number: "FS-T-WAIT", container_number: null, compound_position: null, departure_date: null },
  },
  {
    id: "today-collected",
    trailer_id: "trailer-t-coll",
    driver_id: null,
    delivery_date: "2026-08-13",
    delivery_time: "13:00:00",
    customer: "Today Collected",
    consignee: null,
    delivery_location: "Dock TC",
    booking_reference: "REF-T-COLL",
    escort_required: false,
    delivered_with_escort: false,
    status: "collected",
    notes: null,
    created_at: "2026-08-12T08:00:00.000Z",
    delivered_at: "2026-08-13T11:00:00.000Z",
    waiting_collection_since: null,
    collection_due_date: null,
    collected_at: "2026-08-13T13:20:00.000Z",
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: null,
    trailers: { trailer_number: "FS-T-COLL", container_number: null, compound_position: null, departure_date: null },
  },
  {
    id: "today-cancelled",
    trailer_id: "trailer-t-canc",
    driver_id: null,
    delivery_date: "2026-08-13",
    delivery_time: "14:00:00",
    customer: "Today Cancelled",
    consignee: null,
    delivery_location: "Dock TX",
    booking_reference: "REF-T-CANC",
    escort_required: false,
    delivered_with_escort: false,
    status: "cancelled",
    notes: null,
    created_at: "2026-08-12T08:00:00.000Z",
    delivered_at: null,
    waiting_collection_since: null,
    collection_due_date: null,
    collected_at: null,
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: null,
    trailers: { trailer_number: "FS-T-CANC", container_number: null, compound_position: null, departure_date: null },
  },
  {
    id: "tomorrow-scheduled",
    trailer_id: "trailer-tom",
    driver_id: null,
    delivery_date: "2026-08-14",
    delivery_time: "09:00:00",
    customer: "Tomorrow Customer",
    consignee: null,
    delivery_location: "Dock T",
    booking_reference: "REF-TOM",
    escort_required: false,
    delivered_with_escort: false,
    status: "scheduled",
    notes: null,
    created_at: "2026-08-12T08:00:00.000Z",
    delivered_at: null,
    waiting_collection_since: null,
    collection_due_date: null,
    collected_at: null,
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: null,
    trailers: { trailer_number: "FS-TOM", container_number: null, compound_position: null, departure_date: null },
  },
  {
    id: "future-scheduled",
    trailer_id: "trailer-fut",
    driver_id: null,
    delivery_date: "2026-08-15",
    delivery_time: "09:00:00",
    customer: "Future Customer",
    consignee: null,
    delivery_location: "Dock F",
    booking_reference: "REF-FUT",
    escort_required: false,
    delivered_with_escort: false,
    status: "scheduled",
    notes: null,
    created_at: "2026-08-12T08:00:00.000Z",
    delivered_at: null,
    waiting_collection_since: null,
    collection_due_date: null,
    collected_at: null,
    demurrage_free_days: null,
    demurrage_daily_rate: null,
    demurrage_currency: null,
    demurrage_notes: null,
    driver: null,
    trailers: { trailer_number: "FS-FUT", container_number: null, compound_position: null, departure_date: null },
  },
];

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: () => {
      const chain = {
        select: vi.fn(() => chain),
        order: vi.fn(() => chain),
        then: (resolve: (value: { data: typeof rows; error: null }) => void) => {
          resolve({ data: rows, error: null });
        },
      };

      return chain;
    },
  },
}));

describe("DeliveriesPage", () => {
  beforeEach(() => {
    cleanup();
    vi.clearAllMocks();
    searchParams.delete("filter");
  });

  it("shows assigned driver names and unassigned state in the deliveries list", async () => {
    render(<DeliveriesPage />);

    expect(await screen.findByText("Driver A")).toBeInTheDocument();
    expect(screen.getAllByText("Unassigned").length).toBeGreaterThan(0);

    const messageLinks = await screen.findAllByRole("link", { name: "Message Driver" });
    expect(messageLinks.length).toBeGreaterThan(0);
    expect(messageLinks[0]).toHaveAttribute("href", expect.stringContaining("/dashboard/driver-communications?driverId=driver-a"));
  });

  it("includes yesterday open Deliveries on Today and keeps the original date with an overdue badge", async () => {
    render(<DeliveriesPage />);

    expect(await screen.findByText("FS-Y-SCHED")).toBeInTheDocument();
    expect(screen.getByText("FS-Y-READY")).toBeInTheDocument();
    expect(screen.getByText("FS-Y-ONDEL")).toBeInTheDocument();
    expect(screen.getByText("FS1001")).toBeInTheDocument();
    expect(screen.getByText("FS-T-READY")).toBeInTheDocument();
    expect(screen.getByText("FS1002")).toBeInTheDocument();
    expect(screen.getByText("Overdue 2d")).toBeInTheDocument();
    expect(screen.getAllByText("Overdue 1d").length).toBe(2);
    expect(screen.getAllByText("Carried forward").length).toBe(3);
    expect(screen.getByText("11 Aug 2026")).toBeInTheDocument();
    expect(screen.getAllByText("12 Aug 2026").length).toBeGreaterThan(0);
    expect(screen.queryByText("FS-Y-DELIV")).not.toBeInTheDocument();
    expect(screen.queryByText("FS-Y-WAIT")).not.toBeInTheDocument();
    expect(screen.queryByText("FS-Y-COLL")).not.toBeInTheDocument();
    expect(screen.queryByText("FS-Y-CANC")).not.toBeInTheDocument();
    expect(screen.queryByText("FS-TOM")).not.toBeInTheDocument();
    expect(screen.queryByText("FS-FUT")).not.toBeInTheDocument();
  });

  it("keeps today's delivered, waiting_collection, collected, and cancelled visible without overdue badges", async () => {
    render(<DeliveriesPage />);

    expect(await screen.findByText("FS-T-DELIV")).toBeInTheDocument();
    expect(screen.getByText("FS-T-WAIT")).toBeInTheDocument();
    expect(screen.getByText("FS-T-COLL")).toBeInTheDocument();
    expect(screen.getByText("FS-T-CANC")).toBeInTheDocument();

    const deliveredCard = screen.getByText("FS-T-DELIV").closest("article");
    expect(deliveredCard).not.toBeNull();
    expect(within(deliveredCard as HTMLElement).queryByText(/Overdue/)).not.toBeInTheDocument();
    expect(within(deliveredCard as HTMLElement).queryByText("Carried forward")).not.toBeInTheDocument();
  });

  it("sorts carried-forward overdue jobs before today's jobs, oldest original date first", async () => {
    render(<DeliveriesPage />);

    expect(await screen.findByText("FS-Y-READY")).toBeInTheDocument();
    const trailers = screen.getAllByRole("article").map((article) =>
      within(article).getByText(/^FS/).textContent,
    );
    expect(trailers.slice(0, 3)).toEqual(["FS-Y-READY", "FS-Y-SCHED", "FS-Y-ONDEL"]);
    expect(trailers.indexOf("FS-Y-READY")).toBeLessThan(trailers.indexOf("FS1001"));
    expect(trailers.indexOf("FS1001")).toBeLessThan(trailers.indexOf("FS-T-READY"));
    expect(trailers.indexOf("FS-T-READY")).toBeLessThan(trailers.indexOf("FS1002"));
  });

  it("keeps Tomorrow, Upcoming, and Waiting Collection on their existing predicates", async () => {
    render(<DeliveriesPage />);
    expect(await screen.findByText("FS1001")).toBeInTheDocument();
    const user = (await import("@testing-library/user-event")).default.setup();

    await user.click(screen.getByRole("button", { name: "Tomorrow" }));
    expect(screen.getByText("FS-TOM")).toBeInTheDocument();
    expect(screen.queryByText("FS1001")).not.toBeInTheDocument();
    expect(screen.queryByText("FS-Y-SCHED")).not.toBeInTheDocument();
    expect(screen.queryByText("FS-FUT")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "All Upcoming" }));
    expect(screen.getByText("FS-TOM")).toBeInTheDocument();
    expect(screen.getByText("FS-FUT")).toBeInTheDocument();
    expect(screen.queryByText("FS1001")).not.toBeInTheDocument();
    expect(screen.queryByText("FS-Y-SCHED")).not.toBeInTheDocument();

    await user.click(screen.getByRole("button", { name: "Waiting Collection" }));
    expect(screen.getAllByText("FS-Y-WAIT").length).toBeGreaterThan(0);
    expect(screen.getAllByText("FS-T-WAIT").length).toBeGreaterThan(0);
    expect(screen.queryByText("FS-Y-SCHED")).not.toBeInTheDocument();
    expect(screen.queryByText("FS1001")).not.toBeInTheDocument();
  });

  it("filters deliveries that need escort", async () => {
    render(<DeliveriesPage />);

    expect(await screen.findByText("Driver A")).toBeInTheDocument();
    const user = (await import("@testing-library/user-event")).default.setup();
    await user.click(within(screen.getByLabelText("Escort filters")).getByRole("button", { name: "Escort Needed" }));

    expect(screen.getByText("FS1002")).toBeInTheDocument();
    expect(screen.queryByText("FS1001")).not.toBeInTheDocument();
    expect(screen.queryByText("FS-Y-SCHED")).not.toBeInTheDocument();
  });

  it("filters deliveries completed with escort", async () => {
    render(<DeliveriesPage />);

    expect(await screen.findByText("Driver A")).toBeInTheDocument();
    const user = (await import("@testing-library/user-event")).default.setup();
    await user.click(within(screen.getByLabelText("Escort filters")).getByRole("button", { name: "Delivered with Escort" }));

    expect(screen.getByText("FS1002")).toBeInTheDocument();
    expect(screen.queryByText("FS1001")).not.toBeInTheDocument();
  });

  it("keeps the no escort filter showing bookings without escort flags", async () => {
    render(<DeliveriesPage />);

    expect(await screen.findByText("Driver A")).toBeInTheDocument();
    const user = (await import("@testing-library/user-event")).default.setup();
    await user.click(within(screen.getByLabelText("Escort filters")).getByRole("button", { name: "No Escort" }));

    expect(screen.getByText("FS1001")).toBeInTheDocument();
    expect(screen.getByText("FS-Y-SCHED")).toBeInTheDocument();
    expect(screen.queryByText("FS1002")).not.toBeInTheDocument();
  });

  it("uses the local Today key for operational filtering instead of UTC ISO conversion", () => {
    const source = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/deliveries/page.tsx"), "utf8");
    expect(source).toContain("getLocalDateKey()");
    expect(source).toContain("selectOperationalDeliveriesForDay");
    expect(source).not.toContain("getDateKey(new Date().toISOString())");
    expect(source).toContain('waitingCollection: filteredBookings.filter((booking) => booking.status === "waiting_collection").length');
    expect(source).toContain('delivered: filteredBookings.filter((booking) => booking.status === "delivered").length');
    expect(source).toContain('collected: filteredBookings.filter((booking) => booking.status === "collected").length');
  });
});
