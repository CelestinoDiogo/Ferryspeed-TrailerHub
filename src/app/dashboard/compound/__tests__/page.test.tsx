// @vitest-environment jsdom

import "@testing-library/jest-dom/vitest";
import React from "react";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockLoadCompoundReportData = vi.fn();
const mockUseOperationalRealtime = vi.fn();

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard/compound",
  useRouter: () => ({
    replace: vi.fn(),
  }),
}));

vi.mock("@/lib/realtime/operational-realtime", () => ({
  useOperationalRealtime: (...args: unknown[]) => mockUseOperationalRealtime(...args),
}));

vi.mock("@/lib/reports/report-data", () => ({
  loadCompoundReportData: (...args: unknown[]) => mockLoadCompoundReportData(...args),
}));

vi.mock("@/lib/auth/use-current-user", () => ({
  useCurrentUser: () => ({
    userId: "user-1",
    email: "supervisor@example.com",
    fullName: "Supervisor",
    roleKey: "supervisor",
    isActive: true,
    loadError: null,
    isLoading: false,
  }),
}));

const mockFrom = vi.fn((table: string) => {
  const rowsByTable: Record<string, Array<Record<string, unknown>>> = {
    vessel_operation_trailers: [],
    vessel_operations: [],
    trailer_activity_log: [],
  };

  const rows = rowsByTable[table] ?? [];
  const chain = {
    select: () => chain,
    order: () => chain,
    limit: () => chain,
    in: () => chain,
    then: (resolve: (value: { data: Array<Record<string, unknown>>; error: null }) => unknown) =>
      Promise.resolve(resolve({ data: rows, error: null })),
  };

  return chain;
});

vi.mock("@/lib/supabase", () => ({
  supabase: {
    from: (table: string) => mockFrom(table),
  },
}));

import CompoundPage from "@/app/dashboard/compound/page";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

beforeEach(() => {
  Object.defineProperty(window, "matchMedia", {
    writable: true,
    value: vi.fn().mockImplementation((query: string) => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });

  mockLoadCompoundReportData.mockResolvedValue({
    trailersData: [
      {
        id: "t-company",
        trailer_number: "PRO100",
        load_status: "Loaded",
        customer: "Customer A",
        consignee: null,
        container_number: null,
        compound_position: "P01",
        departure_date: null,
        is_local: false,
        trailer_source: "company",
        external_company: null,
      },
      {
        id: "t-outsourcing",
        trailer_number: "PFC200",
        load_status: "Loaded",
        customer: "Customer B",
        consignee: null,
        container_number: null,
        compound_position: "P02",
        departure_date: null,
        is_local: false,
        trailer_source: "outsourced",
        external_company: "Carrier Z",
      },
    ],
    bookingsData: [],
    offCompoundDeliveriesData: [],
    exportAllocationsData: [],
  });
});

describe("Compound Loaded visual treatment", () => {
  beforeEach(() => {
    mockLoadCompoundReportData.mockResolvedValue({
      trailersData: [
        {
          id: "t-loaded",
          trailer_number: "PFC123",
          load_status: "Loaded",
          operational_status: "In Compound",
          customer: "STATES",
          consignee: null,
          container_number: null,
          compound_position: "P12",
          departure_date: null,
          is_local: false,
          trailer_source: "company",
          external_company: null,
        },
        {
          id: "t-empty",
          trailer_number: "PRO100",
          load_status: "Empty",
          operational_status: "In Compound",
          customer: null,
          consignee: null,
          container_number: null,
          compound_position: "P01",
          departure_date: null,
          is_local: false,
          trailer_source: "company",
          external_company: null,
        },
        {
          id: "t-loaded-maintenance",
          trailer_number: "FS9001",
          load_status: "Loaded",
          operational_status: "Maintenance",
          customer: "Customer C",
          consignee: null,
          container_number: null,
          compound_position: "P20",
          departure_date: null,
          is_local: false,
          trailer_source: "company",
          external_company: null,
        },
        {
          id: "t-off-compound",
          trailer_number: "PTT108",
          load_status: "Empty",
          operational_status: "Delivered Empty",
          customer: null,
          consignee: null,
          container_number: null,
          compound_position: "P50",
          departure_date: null,
          is_local: false,
          trailer_source: "company",
          external_company: null,
        },
      ],
      bookingsData: [],
      offCompoundDeliveriesData: [],
      exportAllocationsData: [
        {
          trailer_id: "t-off-compound",
          status: "delivered_empty",
          updated_at: "2026-08-28T10:00:00.000Z",
        },
      ],
    });
  });

  const getBayCard = async (trailerNumber: string) => {
    await screen.findAllByText(trailerNumber);
    const card = screen
      .getAllByText(trailerNumber)
      .map((node) => node.closest("article"))
      .find((article): article is HTMLElement => article instanceof HTMLElement && article.hasAttribute("data-compound-loaded"));
    expect(card).toBeDefined();
    return card as HTMLElement;
  };

  it("gives a Loaded Compound trailer the Loaded highlight and LOADED badge", async () => {
    render(<CompoundPage />);

    const loadedCard = await getBayCard("PFC123");
    expect(loadedCard).toHaveAttribute("data-compound-loaded", "true");
    expect(loadedCard.className).toContain("bg-blue-600/25");
    expect(loadedCard.className).toContain("border-blue-400/80");
    expect(within(loadedCard).getByText("LOADED")).toBeInTheDocument();
    expect(within(loadedCard).getByText("STATES")).toBeInTheDocument();
    expect(within(loadedCard).getByText("P12")).toBeInTheDocument();
  });

  it("does not give Empty trailers Loaded styling or a LOADED badge", async () => {
    render(<CompoundPage />);

    const emptyCard = await getBayCard("PRO100");
    expect(emptyCard).toHaveAttribute("data-compound-loaded", "false");
    expect(emptyCard.className).not.toContain("bg-blue-600/25");
    expect(within(emptyCard).queryByText("LOADED")).not.toBeInTheDocument();
    expect(within(emptyCard).getByText("Empty")).toBeInTheDocument();
  });

  it("keeps Maintenance/problem indication visible on a Loaded trailer", async () => {
    render(<CompoundPage />);

    const maintenanceCard = await getBayCard("FS9001");
    expect(maintenanceCard).toHaveAttribute("data-compound-loaded", "false");
    expect(maintenanceCard.className).toContain("bg-rose-500/10");
    expect(maintenanceCard.className).not.toContain("bg-blue-600/25");
    expect(within(maintenanceCard).getByText("LOADED")).toBeInTheDocument();
    expect(within(maintenanceCard).getByText("Maintenance")).toBeInTheDocument();
  });

  it("keeps canonical Compound filtering unchanged", async () => {
    render(<CompoundPage />);

    expect((await screen.findAllByText("PFC123")).length).toBeGreaterThan(0);
    expect(screen.getAllByText("PRO100").length).toBeGreaterThan(0);
    expect(screen.queryByText("PTT108")).not.toBeInTheDocument();
  });

  it("shows Change Load Status and Change to Local on the selected Compound trailer", async () => {
    render(<CompoundPage />);

    const loadedCard = await getBayCard("PFC123");
    fireEvent.click(loadedCard);

    expect(await screen.findByRole("button", { name: "Mark Empty" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Change to Local" })).toBeInTheDocument();
  });
});

describe("Compound ownership filter", () => {
  it("filters shown trailers by ownership", async () => {
    render(<CompoundPage />);

    expect(await screen.findByText("2 trailers shown")).toBeInTheDocument();

    const select = screen.getAllByRole("combobox").find((element) =>
      Array.from((element as HTMLSelectElement).options).some((option) => option.value === "outsourcing"),
    ) as HTMLSelectElement | undefined;

    expect(select).toBeDefined();

    fireEvent.change(select as HTMLSelectElement, { target: { value: "outsourcing" } });

    await waitFor(() => {
      expect(screen.getByText("1 trailers shown")).toBeInTheDocument();
    });
  });
});
