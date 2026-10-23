import { fetchRbacJson } from "@/lib/rbac/client-fetch";
import {
  automaticEmailStatusFromOutcome,
  type AutomaticDamageEmailStatus,
} from "@/lib/reports/damage-email-status";

/**
 * Desktop boat-check and vessel-list completion write inspection rows from the
 * browser. This calls the server after that write has succeeded. It is
 * best-effort: a closed tab or a failed request does not undo the inspection,
 * and it is not a guaranteed delivery path. Master Mobile completion dispatches
 * on the server in the same request, after the inspection is saved.
 */
export async function requestAutomaticDamageReport(input: {
  operationId: string;
  vesselTrailerId: string;
}): Promise<AutomaticDamageEmailStatus> {
  try {
    const payload = await fetchRbacJson<{ outcome?: string }>(`/api/vessel-operations/${input.operationId}/automatic-damage-report`, {
      method: "POST",
      body: JSON.stringify({ vesselTrailerId: input.vesselTrailerId }),
    });
    return automaticEmailStatusFromOutcome(payload.outcome);
  } catch {
    console.error("Automatic damage report outcome could not be confirmed. The inspection remains saved.", { outcome: "unavailable" });
    return "unconfirmed";
  }
}
