import { describe, expect, it } from "vitest";
import { decideManualDamageSend, deriveDamageReportDelivery } from "@/lib/reports/damage-email-status";

describe("completed inspection damage report delivery", () => {
  it("shows not sent when neither history nor an automatic claim exists", () => {
    expect(deriveDamageReportDelivery({ historyStatuses: [], automaticStatus: null })).toEqual({
      state: "not_sent",
      alreadySent: false,
      uncertain: false,
    });
  });

  it("shows failed for a failed automatic report that has no successful history", () => {
    const delivery = deriveDamageReportDelivery({
      historyStatuses: ["failed"],
      automaticStatus: "failed",
      automaticProviderMessageId: null,
    });

    expect(delivery).toEqual({ state: "failed", alreadySent: false, uncertain: false });
    expect(decideManualDamageSend({ ...delivery, resend: false, acknowledgeUncertain: false })).toBe("send");
  });

  it("keeps an older successful send visible when the latest history row failed", () => {
    const delivery = deriveDamageReportDelivery({
      historyStatuses: ["sent", "failed"],
      automaticStatus: "failed",
    });

    expect(delivery.state).toBe("sent");
    expect(decideManualDamageSend({ ...delivery, resend: false, acknowledgeUncertain: true })).toBe("require_resend");
    expect(decideManualDamageSend({ ...delivery, resend: true, acknowledgeUncertain: false })).toBe("send");
  });

  it("treats a claimed automatic row as unknown until it is explicitly acknowledged", () => {
    const delivery = deriveDamageReportDelivery({
      historyStatuses: [],
      automaticStatus: "claimed",
      automaticProviderMessageId: "gmail-accepted",
    });

    expect(delivery).toEqual({ state: "unknown", alreadySent: false, uncertain: true });
    expect(decideManualDamageSend({ ...delivery, resend: false, acknowledgeUncertain: false })).toBe("require_acknowledgement");
    expect(decideManualDamageSend({ ...delivery, resend: true, acknowledgeUncertain: false })).toBe("require_acknowledgement");
    expect(decideManualDamageSend({ ...delivery, resend: false, acknowledgeUncertain: true })).toBe("send");
  });

  it("does not turn two simultaneous first-send decisions into one send", () => {
    const first = decideManualDamageSend({
      alreadySent: false,
      uncertain: false,
      resend: false,
      acknowledgeUncertain: false,
    });
    const second = decideManualDamageSend({
      alreadySent: false,
      uncertain: false,
      resend: false,
      acknowledgeUncertain: false,
    });

    expect([first, second]).toEqual(["send", "send"]);
  });
});
