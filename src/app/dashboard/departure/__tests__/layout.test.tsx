// @vitest-environment jsdom

import { readFileSync } from "node:fs";
import path from "node:path";
import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { OperationalActionBar } from "@/components/operations/operational-action-bar";

afterEach(cleanup);

const pageSource = readFileSync(path.resolve(process.cwd(), "src/app/dashboard/departure/page.tsx"), "utf8");

describe("departure responsive layout", () => {
  it("uses the full desktop width and stacks the detail panel until the page is wide", () => {
    expect(pageSource).toContain("max-w-[96rem]");
    expect(pageSource).not.toContain("max-w-6xl");
    expect(pageSource).toContain("xl:grid-cols-[minmax(0,1.45fr)_minmax(22rem,0.72fr)]");
    expect(pageSource).not.toContain("lg:grid-cols-[1.1fr_0.9fr]");
    expect(pageSource).toContain('filterLayout="wrap"');
    expect(pageSource).toContain("overflow-x-clip");
    expect(pageSource).toContain("Confirm departure");
    expect(pageSource).toContain("Import Excel");
    expect(pageSource).toContain("Import PDF");
  });

  it("gives prefix, status, and customer filters their own wrapping cells", () => {
    render(
      <OperationalActionBar
        moduleLabel="Departures"
        filterLayout="wrap"
        actionsLayout="stack"
        searchValue=""
        onSearchChange={() => undefined}
        prefixOptions={[{ value: "all", label: "All" }, { value: "DDF", label: "DDF" }]}
        prefixValue="all"
        onPrefixChange={() => undefined}
        statusOptions={[{ value: "all", label: "All" }]}
        statusValue="all"
        onStatusChange={() => undefined}
        customerOptions={[{ value: "all", label: "All" }, { value: "Ferryspeed", label: "Ferryspeed" }]}
        customerValue="all"
        onCustomerChange={() => undefined}
        sortOptions={[{ value: "trailer_asc", label: "Trailer A-Z" }]}
        sortValue="trailer_asc"
        onSortChange={() => undefined}
      />,
    );

    const prefix = screen.getByLabelText("Prefix");
    const status = screen.getByLabelText("Status");
    const customer = screen.getByLabelText("Customer");
    expect(prefix).toHaveClass("min-w-0", "w-full", "h-11");
    expect(status).toHaveClass("min-w-0", "w-full");
    expect(customer).toHaveClass("min-w-0", "w-full");
    expect(prefix.parentElement).toHaveClass("flex-col");
    expect(prefix.parentElement?.parentElement?.className).toContain("minmax(11.5rem,1fr)");
    expect(prefix.parentElement?.parentElement).toBe(customer.parentElement?.parentElement);
  });

  it("leaves the shared fixed filter row unchanged for other modules", () => {
    const { container } = render(
      <OperationalActionBar
        moduleLabel="Compound"
        searchValue=""
        onSearchChange={() => undefined}
        prefixOptions={[{ value: "all", label: "All" }]}
        prefixValue="all"
        onPrefixChange={() => undefined}
      />,
    );

    expect(container.innerHTML).toContain("lg:grid-cols-4");
    expect(container.innerHTML).not.toContain("minmax(11.5rem,1fr)");
  });
});
