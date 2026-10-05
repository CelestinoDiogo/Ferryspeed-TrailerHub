import { fetchRbacJson } from "@/lib/rbac/client-fetch";

/**
 * Desktop boat-check and vessel-list completion write inspection rows from the
 * browser. This calls the server after that write has succeeded. It is
 * best-effort: a closed tab or a failed request does not undo the inspection,
 * and it is not a guaranteed delivery path. Master Mobile completion dispatches
 * on the server in the same request, after the inspection is saved.
 */
export async function requestAutomaticDamageReport(input: { operationId: string; vesselTrailerId: string }) {
  try {
    await fetchRbacJson(`/api/vessel-operations/${input.operationId}/automatic-damage-report`, {
      method: "POST",
      body: JSON.stringify({ vesselTrailerId: input.vesselTrailerId }),
    });
  } catch (error) {
    console.error("Automatic damage report was not sent. The inspection remains saved.", error);
  }
}
