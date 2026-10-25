import { beforeEach, describe, expect, it, vi } from "vitest";
import { executeMobileAction } from "@/lib/mobile/mobile-actions-service";

const {
  moveCompoundTrailerMock,
  createTrailerActivityMock,
  getTemperatureToleranceSettingsFromStorageMock,
  isTemperatureOutOfRangeMock,
  confirmTrailerDepartureMock,
  markVesselTrailerDischargedMock,
} = vi.hoisted(() => ({
  moveCompoundTrailerMock: vi.fn(),
  createTrailerActivityMock: vi.fn(),
  getTemperatureToleranceSettingsFromStorageMock: vi.fn(),
  isTemperatureOutOfRangeMock: vi.fn(),
  confirmTrailerDepartureMock: vi.fn(),
  markVesselTrailerDischargedMock: vi.fn(),
}));

vi.mock("@/lib/compound-yard", () => ({
  moveCompoundTrailer: moveCompoundTrailerMock,
}));

vi.mock("@/lib/trailer-activity", () => ({
  createTrailerActivity: createTrailerActivityMock,
}));

vi.mock("@/lib/temperature-tolerance", () => ({
  getTemperatureToleranceSettingsFromStorage: getTemperatureToleranceSettingsFromStorageMock,
  isTemperatureOutOfRange: isTemperatureOutOfRangeMock,
}));

vi.mock("@/lib/operations/confirm-departure", () => ({
  confirmTrailerDeparture: confirmTrailerDepartureMock,
}));

vi.mock("@/lib/operations/mark-vessel-trailer-discharged", () => ({
  markVesselTrailerDischarged: markVesselTrailerDischargedMock,
}));

type QueryRow = Record<string, unknown>;

class SelectQueryMock {
  private eqFilters = new Map<string, unknown>();

  constructor(
    private readonly table: string,
    private readonly tables: Record<string, QueryRow[]>,
  ) {}

  select() {
    return this;
  }

  eq(column: string, value: unknown) {
    this.eqFilters.set(column, value);
    return this;
  }

  maybeSingle() {
    const rows = (this.tables[this.table] ?? []).filter((row) => {
      return Array.from(this.eqFilters.entries()).every(([column, value]) => row[column] === value);
    });

    return Promise.resolve({ data: (rows[0] ?? null) as QueryRow | null, error: null });
  }
}

const createSupabaseMock = (tables: Record<string, QueryRow[]>, rpcResult?: { data?: unknown; error?: { message?: string } | null }) => {
  return {
    from(table: string) {
      return new SelectQueryMock(table, tables);
    },
    rpc: vi.fn().mockResolvedValue({ data: rpcResult?.data ?? null, error: rpcResult?.error ?? null }),
  } as never;
};

const user = {
  id: "11111111-1111-4111-8111-111111111111",
  email: "supervisor@example.com",
  user_metadata: { full_name: "Supervisor One" },
} as never;

const confirmedVesselOperation = {
  id: "op-1",
  vessel_name: "MV Caledonia",
  status: "confirmed",
  list_status: "confirmed",
  final_locked_at: null,
};

const pendingArrivalTrailer = {
  id: "vt-1",
  vessel_operation_id: "op-1",
  trailer_id: "trailer-1",
  trailer_number: "FS1001",
  arrival_status: "expected",
  arrival_record_id: null,
  discharged_at: null,
  arrived_at: null,
  arrival_confirmed_at: null,
  status: "expected",
  inspection_started_at: null,
  inspection_completed_at: null,
  expected_front_temperature: null,
  expected_rear_temperature: null,
  expected_temperature_unit: "C",
  temperature_required: null,
  has_damage: false,
  has_temperature_alert: false,
};

describe("executeMobileAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    createTrailerActivityMock.mockResolvedValue(undefined);
    moveCompoundTrailerMock.mockResolvedValue(undefined);
    getTemperatureToleranceSettingsFromStorageMock.mockReturnValue({});
    isTemperatureOutOfRangeMock.mockReturnValue(false);
    markVesselTrailerDischargedMock.mockResolvedValue({
      vesselTrailerId: "vt-1",
      dischargedAt: "2026-08-21T10:00:00.000Z",
      alreadyDischarged: false,
      trailer: {
        id: "vt-1",
        vessel_operation_id: "op-1",
        trailer_number: "FS1001",
        arrival_status: "arrived",
        discharged_at: "2026-08-21T10:00:00.000Z",
      },
    });
  });

  it("corrects load status through the shared RPC without mutating customer fields", async () => {
    const supabase = createSupabaseMock(
      {
        trailers: [
          {
            id: "trailer-1",
            trailer_number: "FS1001",
            load_status: "Empty",
            compound_position: "P10",
            operational_status: "In Compound",
            departure_date: null,
            is_local: false,
          },
        ],
      },
      {
        data: [{
          trailer_id: "trailer-1",
          trailer_number: "FS1001",
          previous_load_status: "Empty",
          new_load_status: "Loaded",
          already_applied: false,
          occurred_at: "2026-08-29T08:00:00.000Z",
        }],
      },
    );

    const result = await executeMobileAction(supabase, user, {
      actionType: "CHANGE_LOAD_STATUS",
      payload: {
        trailerId: "trailer-1",
        trailerNumber: "FS1001",
        nextLoadStatus: "Loaded",
        expectedCurrentLoadStatus: "Empty",
        customer: "Should Not Write",
      },
    });

    expect(result.status).toBe("success");
    expect(result.message).toContain("Loaded");
    expect((supabase as { rpc: ReturnType<typeof vi.fn> }).rpc).toHaveBeenCalledWith(
      "correct_trailer_load_status",
      expect.objectContaining({
        p_trailer_id: "trailer-1",
        p_new_load_status: "Loaded",
        p_expected_current: "Empty",
      }),
    );
    expect(createTrailerActivityMock).not.toHaveBeenCalled();
  });

  it("returns conflict for stale load status", async () => {
    const supabase = createSupabaseMock({
      trailers: [
        {
          id: "trailer-1",
          trailer_number: "FS1001",
          load_status: "Loaded",
          compound_position: "P10",
          operational_status: "Ready",
          departure_date: null,
          is_local: false,
        },
      ],
    });

    const result = await executeMobileAction(supabase, user, {
      actionType: "CHANGE_LOAD_STATUS",
      payload: {
        trailerId: "trailer-1",
        trailerNumber: "FS1001",
        nextLoadStatus: "Empty",
        expectedCurrentLoadStatus: "Empty",
      },
    });

    expect(result.status).toBe("conflict");
    expect(result.conflict?.code).toBe("stale_load_status");
  });

  it("returns conflict for stale compound position", async () => {
    const supabase = createSupabaseMock({
      trailers: [
        {
          id: "trailer-1",
          trailer_number: "FS1001",
          load_status: "Empty",
          compound_position: "P08",
          operational_status: "Ready",
          departure_date: null,
          is_local: false,
        },
      ],
    });

    const result = await executeMobileAction(supabase, user, {
      actionType: "MOVE_COMPOUND_POSITION",
      payload: {
        trailerId: "trailer-1",
        trailerNumber: "FS1001",
        targetPosition: "P12",
        expectedCurrentPosition: "P10",
      },
    });

    expect(result.status).toBe("conflict");
    expect(result.conflict?.code).toBe("stale_position");
  });

  it("returns conflict when trailer departed before queued sync", async () => {
    const supabase = createSupabaseMock({
      trailers: [
        {
          id: "trailer-1",
          trailer_number: "FS1001",
          load_status: "Empty",
          compound_position: "P10",
          operational_status: "Ready",
          departure_date: "2026-07-26T10:00:00.000Z",
          is_local: false,
        },
      ],
    });

    const result = await executeMobileAction(supabase, user, {
      actionType: "MOVE_COMPOUND_POSITION",
      payload: {
        trailerId: "trailer-1",
        trailerNumber: "FS1001",
        targetPosition: "P12",
      },
    });

    expect(result.status).toBe("conflict");
    expect(result.conflict?.code).toBe("trailer_departed");
  });

  it("returns success for idempotent repeated arrival", async () => {
    const supabase = createSupabaseMock({
      vessel_operation_trailers: [
        {
          id: "vt-1",
          vessel_operation_id: "op-1",
          trailer_id: "trailer-1",
          trailer_number: "FS1001",
          arrival_status: "arrived",
          arrival_record_id: "trailer-1",
          status: "arrived",
          inspection_started_at: null,
          inspection_completed_at: null,
          expected_front_temperature: null,
          expected_rear_temperature: null,
          expected_temperature_unit: "C",
          temperature_required: null,
          has_damage: false,
          has_temperature_alert: false,
        },
      ],
    });

    const result = await executeMobileAction(supabase, user, {
      actionType: "MARK_ARRIVED",
      payload: {
        vesselTrailerId: "vt-1",
        trailerNumber: "FS1001",
      },
    });

    expect(result.status).toBe("success");
    expect(result.message).toContain("already received");
    expect(markVesselTrailerDischargedMock).not.toHaveBeenCalled();
  });

  it("returns failed when trailer is no longer visible in vessel operations", async () => {
    const supabase = createSupabaseMock({
      vessel_operation_trailers: [],
    });

    const result = await executeMobileAction(supabase, user, {
      actionType: "MARK_ARRIVED",
      payload: {
        vesselTrailerId: "vt-missing",
        trailerNumber: "FS1001",
      },
    });

    expect(result.status).toBe("failed");
    expect(result.retryable).toBe(false);
  });

  it("returns conflict when inspection already completed elsewhere", async () => {
    const supabase = createSupabaseMock({
      vessel_operation_trailers: [
        {
          id: "vt-1",
          vessel_operation_id: "op-1",
          trailer_id: "trailer-1",
          trailer_number: "FS1001",
          arrival_status: "arrived",
          arrival_record_id: "trailer-1",
          status: "inspected",
          inspection_started_at: "2026-07-26T10:00:00.000Z",
          inspection_completed_at: "2026-07-26T10:30:00.000Z",
          expected_front_temperature: 2,
          expected_rear_temperature: 3,
          expected_temperature_unit: "C",
          temperature_required: null,
          has_damage: false,
          has_temperature_alert: false,
        },
      ],
    });

    const result = await executeMobileAction(supabase, user, {
      actionType: "SAVE_INSPECTION_PROGRESS",
      payload: {
        vesselTrailerId: "vt-1",
        trailerNumber: "FS1001",
        frontTemperature: 2,
        rearTemperature: 3,
        unit: "C",
        notes: "ok",
        damage: { hasDamage: false },
      },
    });

    expect(result.status).toBe("conflict");
    expect(result.conflict?.code).toBe("inspection_completed");
  });

  it("returns success when inspection already started elsewhere", async () => {
    const supabase = createSupabaseMock({
      vessel_operation_trailers: [
        {
          id: "vt-1",
          vessel_operation_id: "op-1",
          trailer_id: "trailer-1",
          trailer_number: "FS1001",
          arrival_status: "arrived",
          arrival_record_id: "trailer-1",
          status: "arrived",
          inspection_started_at: "2026-07-26T10:00:00.000Z",
          inspection_completed_at: null,
          expected_front_temperature: 2,
          expected_rear_temperature: 3,
          expected_temperature_unit: "C",
          temperature_required: null,
          has_damage: false,
          has_temperature_alert: false,
        },
      ],
    });

    const result = await executeMobileAction(supabase, user, {
      actionType: "START_INSPECTION",
      payload: {
        vesselTrailerId: "vt-1",
        trailerNumber: "FS1001",
      },
    });

    expect(result.status).toBe("success");
    expect(result.message).toContain("inspection already started");
  });

  it("returns failed for permanent inspection validation errors", async () => {
    const supabase = createSupabaseMock({
      vessel_operation_trailers: [
        {
          id: "vt-1",
          vessel_operation_id: "op-1",
          trailer_id: "trailer-1",
          trailer_number: "FS1001",
          arrival_status: "arrived",
          arrival_record_id: "trailer-1",
          status: "arrived",
          inspection_started_at: null,
          inspection_completed_at: null,
          expected_front_temperature: 2,
          expected_rear_temperature: 3,
          expected_temperature_unit: "C",
          temperature_required: null,
          has_damage: false,
          has_temperature_alert: false,
        },
      ],
    });

    const result = await executeMobileAction(supabase, user, {
      actionType: "COMPLETE_INSPECTION",
      payload: {
        vesselTrailerId: "vt-1",
        trailerNumber: "FS1001",
        frontTemperature: null,
        rearTemperature: 3,
        unit: "C",
        notes: "",
        damage: { hasDamage: false },
      },
    });

    expect(result.status).toBe("failed");
    expect(result.retryable).toBe(false);
    expect(result.message).toContain("Front temperature is required");
  });

  it("returns retryable failed result when discharge recording errors", async () => {
    markVesselTrailerDischargedMock.mockRejectedValueOnce(new Error("Temporary network error"));
    const supabase = createSupabaseMock({
      vessel_operations: [confirmedVesselOperation],
      vessel_operation_trailers: [pendingArrivalTrailer],
    });

    const result = await executeMobileAction(supabase, user, {
      actionType: "MARK_ARRIVED",
      payload: {
        vesselTrailerId: "vt-1",
        trailerNumber: "FS1001",
      },
    });

    expect(result.status).toBe("failed");
    expect(result.retryable).toBe(true);
  });

  it("rejects CONFIRM_DEPARTURE when the trailer is reserved", async () => {
    const { TrailerJobConflictError, TRAILER_NOT_AVAILABLE_FOR_DEPARTURE_CODE } = await import("@/lib/trailer-job-eligibility");
    confirmTrailerDepartureMock.mockRejectedValue(
      new TrailerJobConflictError(TRAILER_NOT_AVAILABLE_FOR_DEPARTURE_CODE, "Trailer FS1001 is reserved or is no longer available for departure."),
    );

    const result = await executeMobileAction(createSupabaseMock({}), user, {
      actionType: "CONFIRM_DEPARTURE",
      payload: {
        trailerId: "11111111-1111-4111-8111-111111111111",
        trailerNumber: "FS1001",
      },
    });

    expect(result.status).toBe("conflict");
    expect(result.conflict?.code).toBe(TRAILER_NOT_AVAILABLE_FOR_DEPARTURE_CODE);
    expect(result.ok).toBe(false);
  });

  it("treats repeated CONFIRM_DEPARTURE on an already departed trailer as success", async () => {
    confirmTrailerDepartureMock.mockResolvedValue({
      alreadyDeparted: true,
      trailerId: "11111111-1111-4111-8111-111111111111",
      trailerNumber: "FS1001",
      snapshot: {
        trailerId: "11111111-1111-4111-8111-111111111111",
        trailerNumber: "FS1001",
        expectedDepartureAt: "2026-08-20T10:00:00.000Z",
        previousDepartureDate: "2026-08-20T10:00:00.000Z",
        previousDepartureTime: "11:00:00",
        previousCompoundPosition: null,
        previousOperationalStatus: "Departed",
      },
      updated: null,
    });

    const result = await executeMobileAction(createSupabaseMock({}), user, {
      actionType: "CONFIRM_DEPARTURE",
      payload: {
        trailerId: "11111111-1111-4111-8111-111111111111",
        trailerNumber: "FS1001",
      },
    });

    expect(result.status).toBe("success");
    expect(result.message).toContain("already departed");
  });

  it("confirms an eligible departure through the shared helper", async () => {
    confirmTrailerDepartureMock.mockResolvedValue({
      alreadyDeparted: false,
      trailerId: "11111111-1111-4111-8111-111111111111",
      trailerNumber: "FS1001",
      snapshot: {
        trailerId: "11111111-1111-4111-8111-111111111111",
        trailerNumber: "FS1001",
        expectedDepartureAt: "2026-08-20T12:00:00.000Z",
        previousDepartureDate: null,
        previousDepartureTime: null,
        previousCompoundPosition: "P10",
        previousOperationalStatus: "Ready",
      },
      updated: {
        departure_date: "2026-08-20T12:00:00.000Z",
        departure_time: "13:00:00",
        operational_status: "Departed",
        compound_position: null,
      },
    });

    const result = await executeMobileAction(createSupabaseMock({}), user, {
      actionType: "CONFIRM_DEPARTURE",
      payload: {
        trailerId: "11111111-1111-4111-8111-111111111111",
        trailerNumber: "FS1001",
      },
    });

    expect(result.status).toBe("success");
    expect(result.message).toContain("departed");
    expect(confirmTrailerDepartureMock).toHaveBeenCalledWith(
      expect.anything(),
      expect.objectContaining({
        trailerId: "11111111-1111-4111-8111-111111111111",
        operatorName: "Supervisor One",
      }),
    );
  });

  it("does not rewrite discharge time for an already arrived trailer", async () => {
    const supabase = createSupabaseMock({
      vessel_operation_trailers: [
        {
          id: "vt-1",
          vessel_operation_id: "op-1",
          trailer_id: "trailer-1",
          trailer_number: "FS1001",
          arrival_status: "arrived",
          arrival_record_id: "trailer-1",
          discharged_at: "2026-08-21T10:00:00.000Z",
          arrived_at: "2026-08-21T10:15:00.000Z",
          arrival_confirmed_at: "2026-08-21T10:15:00.000Z",
          status: "arrived",
          inspection_started_at: null,
          inspection_completed_at: null,
        },
      ],
    });

    const result = await executeMobileAction(supabase, user, {
      actionType: "MARK_ARRIVED",
      payload: {
        vesselTrailerId: "vt-1",
        trailerNumber: "FS1001",
      },
    });

    expect(result.status).toBe("success");
    expect(markVesselTrailerDischargedMock).not.toHaveBeenCalled();
    expect((supabase as { rpc: { mock: { calls: unknown[] } } }).rpc).not.toHaveBeenCalled();
  });

  it("records discharge before reception and does not let reception replace discharge time", async () => {
    const supabase = createSupabaseMock({
      vessel_operations: [confirmedVesselOperation],
      vessel_operation_trailers: [
        {
          ...pendingArrivalTrailer,
          trailer_id: null,
          arrival_status: "available_for_arrival",
        },
      ],
      trailers: [],
    }, { data: "trailer-1" });

    const result = await executeMobileAction(supabase, user, {
      actionType: "MARK_ARRIVED",
      payload: {
        vesselTrailerId: "vt-1",
        trailerNumber: "FS1001",
        receivedAt: "2026-08-21T10:00:00.000Z",
      },
    });

    const rpc = (supabase as { rpc: { mock: { calls: Array<[string, Record<string, unknown>]> } } & ((...args: unknown[]) => unknown) }).rpc;
    expect(result.status).toBe("success");
    expect(markVesselTrailerDischargedMock).toHaveBeenCalledWith(
      expect.objectContaining({
        vesselTrailerId: "vt-1",
        dischargedAt: "2026-08-21T10:00:00.000Z",
      }),
    );
    expect(rpc).not.toHaveBeenCalled();
    expect(createTrailerActivityMock).not.toHaveBeenCalled();
    expect(result.message).toMatch(/discharged/i);
    expect(result.message).toMatch(/reception/i);
  });

  it("allows MARK_ARRIVED on a confirmed vessel list", async () => {
    const supabase = createSupabaseMock({
      vessel_operations: [confirmedVesselOperation],
      vessel_operation_trailers: [pendingArrivalTrailer],
    });

    const result = await executeMobileAction(supabase, user, {
      actionType: "MARK_ARRIVED",
      payload: {
        vesselTrailerId: "vt-1",
        trailerNumber: "FS1001",
      },
    });

    expect(result.status).toBe("success");
    expect(markVesselTrailerDischargedMock).toHaveBeenCalledTimes(1);
  });

  it("rejects MARK_ARRIVED when the vessel list is expected/unconfirmed", async () => {
    const supabase = createSupabaseMock({
      vessel_operations: [{ ...confirmedVesselOperation, status: "draft", list_status: "draft" }],
      vessel_operation_trailers: [pendingArrivalTrailer],
    });

    const result = await executeMobileAction(supabase, user, {
      actionType: "MARK_ARRIVED",
      payload: {
        vesselTrailerId: "vt-1",
        trailerNumber: "FS1001",
      },
    });

    expect(result.status).toBe("conflict");
    expect(result.ok).toBe(false);
    expect(result.retryable).toBe(false);
    expect(result.conflict?.code).toBe("list_not_confirmed");
    expect(result.message).toBe("List must be confirmed before arrivals.");
    expect(markVesselTrailerDischargedMock).not.toHaveBeenCalled();
  });

  it("keeps discharged_at semantics when MARK_ARRIVED is already recorded", async () => {
    const supabase = createSupabaseMock({
      vessel_operations: [{ ...confirmedVesselOperation, list_status: "draft" }],
      vessel_operation_trailers: [
        {
          ...pendingArrivalTrailer,
          arrival_status: "arrived",
          arrival_record_id: "trailer-1",
          discharged_at: "2026-08-21T10:00:00.000Z",
          arrived_at: "2026-08-21T10:15:00.000Z",
          arrival_confirmed_at: "2026-08-21T10:15:00.000Z",
        },
      ],
    });

    const result = await executeMobileAction(supabase, user, {
      actionType: "MARK_ARRIVED",
      payload: {
        vesselTrailerId: "vt-1",
        trailerNumber: "FS1001",
      },
    });

    expect(result.status).toBe("success");
    expect(markVesselTrailerDischargedMock).not.toHaveBeenCalled();
    expect(result.updatedVesselTrailer?.dischargedAt).toBe("2026-08-21T10:00:00.000Z");
  });

  it("keeps CHANGE_LOAD_STATUS backend rejection for reserved/controlled trailers", async () => {
    const supabase = createSupabaseMock(
      {
        trailers: [
          {
            id: "trailer-1",
            trailer_number: "FS1001",
            load_status: "Empty",
            compound_position: "P10",
            operational_status: "In Compound",
            departure_date: null,
            is_local: false,
          },
        ],
      },
      {
        error: { message: "Load status is currently controlled by Delivery." },
      },
    );

    const result = await executeMobileAction(supabase, user, {
      actionType: "CHANGE_LOAD_STATUS",
      payload: {
        trailerId: "trailer-1",
        trailerNumber: "FS1001",
        nextLoadStatus: "Loaded",
        expectedCurrentLoadStatus: "Empty",
      },
    });

    expect(result.status).toBe("conflict");
    expect(result.conflict?.code).toBe("load_status_blocked");
    expect(result.message).toContain("controlled by Delivery");
  });

  it("does not complete a damaged inspection before the insurance form is saved", async () => {
    const supabase = createSupabaseMock({
      vessel_operation_trailers: [
        {
          id: "vt-1",
          vessel_operation_id: "op-1",
          trailer_id: "trailer-1",
          trailer_number: "FS1001",
          arrival_status: "arrived",
          arrival_record_id: "trailer-1",
          status: "arrived",
          inspection_started_at: "2026-07-26T10:00:00.000Z",
          inspection_completed_at: null,
          expected_front_temperature: 2,
          expected_rear_temperature: 3,
          expected_temperature_unit: "C",
          temperature_required: null,
          has_damage: false,
          has_temperature_alert: false,
        },
      ],
    });

    const result = await executeMobileAction(supabase, user, {
      actionType: "COMPLETE_INSPECTION",
      payload: {
        vesselTrailerId: "vt-1",
        trailerNumber: "FS1001",
        frontTemperature: 2,
        rearTemperature: 3,
        unit: "C",
        notes: "",
        damage: { hasDamage: true, damageDescription: "Curtain tear" },
      },
    });

    expect(result.status).toBe("failed");
    expect(result.retryable).toBe(false);
    expect(result.message).toContain("insurance damage form");
  });

  it("does not clear inspection damage while an insurance report is pending or signed", async () => {
    const supabase = createSupabaseMock({
      vessel_operation_trailers: [
        {
          id: "vt-1",
          vessel_operation_id: "op-1",
          trailer_id: "trailer-1",
          trailer_number: "FS1001",
          arrival_status: "arrived",
          arrival_record_id: "trailer-1",
          status: "arrived",
          inspection_started_at: "2026-07-26T10:00:00.000Z",
          inspection_completed_at: null,
          expected_front_temperature: 2,
          expected_rear_temperature: 3,
          expected_temperature_unit: "C",
          temperature_required: null,
          has_damage: true,
          has_temperature_alert: false,
        },
      ],
      insurance_damage_reports: [
        {
          id: "report-1",
          vessel_trailer_id: "vt-1",
          status: "signed",
        },
      ],
    });

    const result = await executeMobileAction(supabase, user, {
      actionType: "SAVE_INSPECTION_PROGRESS",
      payload: {
        vesselTrailerId: "vt-1",
        trailerNumber: "FS1001",
        frontTemperature: 2,
        rearTemperature: 3,
        unit: "C",
        notes: "",
        damage: { hasDamage: false },
      },
    });

    expect(result.status).toBe("failed");
    expect(result.message).toContain("cannot be cleared");
  });
});
