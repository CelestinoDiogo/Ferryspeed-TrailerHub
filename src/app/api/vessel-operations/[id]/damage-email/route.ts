import { z } from "zod";
import { draftDamageEmailWording, OpenAiClientError } from "@/lib/ai/openai-client";
import { EmailProviderError, getDamageReportRecipient, isGmailConfigured, isUncertainEmailSubmission, sendEmail, toPublicEmailErrorCode } from "@/lib/email/gmail-provider";
import { bootstrapCurrentUserRole, RbacPermissionError, requireRbacPermission } from "@/lib/rbac/route";
import { claimDamageReportSend, completeOwnedDamageReportClaim, readScheduledDamageReportClaim } from "@/lib/reports/automatic-damage-report";
import { createDamageReportSendSignal, damageReportClaimDeadlineMs, damageReportGmailAllowed } from "@/lib/reports/damage-report-claim";
import { DAMAGE_REPORT_UNCERTAIN_WARNING, decideManualDamageSend, deriveDamageReportDelivery } from "@/lib/reports/damage-email-status";
import {
  assertPhotoStoragePathOwnership,
  buildDamageReportHtml,
  buildDamageReportSubject,
  buildDamageReportText,
  collectDamageReportAttachments,
  DamageAttachmentError,
  selectDamageReportPhotos,
  type DamageReportFacts,
} from "@/lib/reports/damage-report-email";
import {
  createAuthenticatedRouteSupabaseClient,
  getRouteBearerToken,
  requireAuthenticatedRouteUser,
  requireReadableVesselOperation,
  SupabaseRouteAuthError,
  SupabaseRouteNotFoundError,
} from "@/lib/supabase-route-client";
import { VESSEL_INSPECTION_PHOTO_BUCKET } from "@/lib/vessel-inspection-photos";
import { formatVesselDateTime } from "@/lib/vessel-operations";
import type { Json } from "@/lib/database.types";

const paramsSchema = z.object({
  id: z.string().uuid(),
});

const sendSchema = z.object({
  vesselTrailerId: z.string().uuid(),
  resend: z.boolean().optional(),
  acknowledgeUncertain: z.boolean().optional(),
  wording: z.string().trim().max(4000).optional(),
});

const draftSchema = z.object({
  vesselTrailerId: z.string().uuid(),
});

const loadDamageContext = async (
  supabase: ReturnType<typeof createAuthenticatedRouteSupabaseClient>,
  operationId: string,
  vesselTrailerId: string,
) => {
  const [operationResult, trailerResult, damageResult, photosResult] = await Promise.all([
    supabase
      .from("vessel_operations")
      .select("id, vessel_name, sailing_reference")
      .eq("id", operationId)
      .maybeSingle(),
    supabase
      .from("vessel_operation_trailers")
      .select("id, vessel_operation_id, trailer_number, customer, booking_reference, has_damage, inspection_completed_at, planning_notes")
      .eq("id", vesselTrailerId)
      .eq("vessel_operation_id", operationId)
      .maybeSingle(),
    supabase
      .from("vessel_inspection_damages")
      .select("damage_type, damage_location, severity, description, recorded_at, recorded_by")
      .eq("vessel_trailer_id", vesselTrailerId)
      .maybeSingle(),
    supabase
      .from("vessel_inspection_photos")
      .select("id, vessel_trailer_id, vessel_operation_id, category, storage_path, file_name")
      .eq("vessel_trailer_id", vesselTrailerId),
  ]);

  if (operationResult.error || trailerResult.error || damageResult.error || photosResult.error) {
    throw new Error("Unable to load damage report data.");
  }

  if (!operationResult.data || !trailerResult.data) {
    throw new SupabaseRouteNotFoundError("Trailer not found on this vessel operation.", 404);
  }

  const trailer = trailerResult.data;
  const damage = damageResult.data;
  if (!trailer.has_damage && !damage) {
    throw new EmailProviderError("This trailer has no recorded damage to send.", 409, "invalid_request", "no_damage");
  }

  const photos = selectDamageReportPhotos({
    photos: photosResult.data ?? [],
    vesselTrailerId,
    vesselOperationId: operationId,
  }).filter((photo) => photo.storage_path && assertPhotoStoragePathOwnership(photo.storage_path, operationId, vesselTrailerId));

  const facts: DamageReportFacts = {
    trailerNumber: trailer.trailer_number ?? "Unknown trailer",
    vesselName: operationResult.data.vessel_name,
    voyageReference: operationResult.data.sailing_reference,
    customer: trailer.customer,
    bookingReference: trailer.booking_reference,
    damageDateTime: formatVesselDateTime(damage?.recorded_at ?? trailer.inspection_completed_at),
    inspectionDateTime: formatVesselDateTime(trailer.inspection_completed_at),
    damageType: damage?.damage_type,
    damageLocation: damage?.damage_location,
    severity: damage?.severity,
    description: damage?.description,
    notes: trailer.planning_notes,
    recordedBy: damage?.recorded_by,
  };

  return { trailer, facts, photos };
};

const loadDamageDelivery = async (
  supabase: ReturnType<typeof createAuthenticatedRouteSupabaseClient>,
  operationId: string,
  vesselTrailerId: string,
) => {
  const [latestResult, sentResult, claim] = await Promise.all([
    supabase
      .from("operational_email_send_history")
      .select("id, delivery_status, sent_at, sent_by, subject, recipients, provider_message_id")
      .eq("email_kind", "damage_report")
      .eq("vessel_operation_id", operationId)
      .eq("vessel_trailer_id", vesselTrailerId)
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle(),
    supabase
      .from("operational_email_send_history")
      .select("id")
      .eq("email_kind", "damage_report")
      .eq("vessel_operation_id", operationId)
      .eq("vessel_trailer_id", vesselTrailerId)
      .eq("delivery_status", "sent")
      .limit(1)
      .maybeSingle(),
    readScheduledDamageReportClaim(vesselTrailerId),
  ]);

  const historyStatuses = [
    ...(sentResult.data ? ["sent"] : []),
    ...(latestResult.data?.delivery_status ? [latestResult.data.delivery_status] : []),
  ];
  const delivery = deriveDamageReportDelivery({
    historyStatuses,
    automaticStatus: claim?.status ?? null,
    automaticProviderMessageId: claim?.providerMessageId,
  });

  return {
    lastSend: latestResult.data ?? null,
    ...delivery,
  };
};

const recordHistory = async (
  supabase: ReturnType<typeof createAuthenticatedRouteSupabaseClient>,
  row: {
    email_kind: "damage_report";
    vessel_operation_id: string;
    vessel_trailer_id: string;
    trailer_number: string;
    subject: string;
    recipients: Json;
    cc: Json;
    photo_ids: Json;
    delivery_status: "sent" | "failed";
    provider_message_id: string | null;
    error_code: string | null;
    sent_at: string | null;
    sent_by: string | null;
  },
) => {
  await supabase.from("operational_email_send_history").insert(row);
};

export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const parsedParams = paramsSchema.parse(await context.params);
    const url = new URL(request.url);
    const vesselTrailerId = url.searchParams.get("vesselTrailerId");
    if (!vesselTrailerId || !z.string().uuid().safeParse(vesselTrailerId).success) {
      return Response.json({ error: "vesselTrailerId is required." }, { status: 400 });
    }

    const accessToken = getRouteBearerToken(request);
    const supabase = createAuthenticatedRouteSupabaseClient(request);
    const user = await requireAuthenticatedRouteUser(supabase, accessToken);
    await bootstrapCurrentUserRole(supabase, user);
    await requireReadableVesselOperation(supabase, parsedParams.id);

    const delivery = await loadDamageDelivery(supabase, parsedParams.id, vesselTrailerId);

    return Response.json({
      lastSend: delivery.lastSend,
      emailProviderConfigured: isGmailConfigured(),
      deliveryState: delivery.state,
      alreadySent: delivery.alreadySent,
      uncertain: delivery.uncertain,
    });
  } catch (error) {
    if (error instanceof SupabaseRouteAuthError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    if (error instanceof z.ZodError) {
      return Response.json({ error: "Invalid request." }, { status: 400 });
    }

    return Response.json({ error: "Unable to load damage email history." }, { status: 500 });
  }
}

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const parsedParams = paramsSchema.parse(await context.params);
    const payload = sendSchema.parse(await request.json().catch(() => ({})));
    const accessToken = getRouteBearerToken(request);
    const supabase = createAuthenticatedRouteSupabaseClient(request);
    const user = await requireAuthenticatedRouteUser(supabase, accessToken);
    await bootstrapCurrentUserRole(supabase, user);
    await requireRbacPermission(supabase, user.id, "vessel_operations", "edit");
    await requireReadableVesselOperation(supabase, parsedParams.id);

    if (!isGmailConfigured()) {
      return Response.json({ error: "Email delivery is not configured yet." }, { status: 412 });
    }

    let recipients: string[] = [];
    try {
      recipients = getDamageReportRecipient();
    } catch (error) {
      if (error instanceof EmailProviderError) {
        return Response.json({ error: error.message }, { status: error.status });
      }
      throw error;
    }

    if (recipients.length === 0) {
      return Response.json({ error: "No Damage Report recipient is configured." }, { status: 412 });
    }

    const { trailer, facts, photos } = await loadDamageContext(supabase, parsedParams.id, payload.vesselTrailerId);
    const delivery = await loadDamageDelivery(supabase, parsedParams.id, payload.vesselTrailerId);
    const decision = decideManualDamageSend({
      alreadySent: delivery.alreadySent,
      uncertain: delivery.uncertain,
      resend: payload.resend === true,
      acknowledgeUncertain: payload.acknowledgeUncertain === true,
    });

    if (decision === "require_resend") {
      return Response.json({ error: "A damage email was already sent for this trailer. Confirm resend to send again.", alreadySent: true }, { status: 409 });
    }

    if (decision === "require_acknowledgement") {
      return Response.json({ error: DAMAGE_REPORT_UNCERTAIN_WARNING, uncertain: true, alreadySent: false }, { status: 409 });
    }

    const claimResult = await claimDamageReportSend({
      vesselTrailerId: payload.vesselTrailerId,
      mode: "manual",
      resend: payload.resend === true,
      acknowledgeUncertain: payload.acknowledgeUncertain === true,
    });
    if (!claimResult.ok) {
      if (claimResult.reason === "unavailable") {
        return Response.json({ error: "Damage report sending is unavailable." }, { status: 503 });
      }

      return Response.json({ error: "A damage report send is already in progress for this trailer.", inProgress: true }, { status: 409 });
    }

    const claim = claimResult.claim;
    const sentBy = user.email ?? user.user_metadata?.full_name ?? user.id;
    const releaseClaim = async (errorCode: string) => {
      const released = await completeOwnedDamageReportClaim({
        claim,
        outcome: "failed",
        providerMessageId: null,
        errorCode,
      });
      return released === "updated";
    };

    let attachments;
    try {
      attachments = await collectDamageReportAttachments(photos, async (storagePath) => {
        const downloaded = await supabase.storage.from(VESSEL_INSPECTION_PHOTO_BUCKET).download(storagePath);
        if (downloaded.error || !downloaded.data) {
          return null;
        }

        return new Uint8Array(await downloaded.data.arrayBuffer());
      });
    } catch (attachmentError) {
      if (attachmentError instanceof DamageAttachmentError) {
        if (await releaseClaim("provider")) {
          await recordHistory(supabase, {
            email_kind: "damage_report",
            vessel_operation_id: parsedParams.id,
            vessel_trailer_id: payload.vesselTrailerId,
            trailer_number: trailer.trailer_number ?? "Unknown trailer",
            subject: buildDamageReportSubject(facts),
            recipients,
            cc: [],
            photo_ids: photos.map((photo) => photo.id),
            delivery_status: "failed",
            provider_message_id: null,
            error_code: "provider",
            sent_at: null,
            sent_by: sentBy,
          }).catch(() => undefined);
        }

        return Response.json({ error: attachmentError.message }, { status: 502 });
      }

      throw attachmentError;
    }

    const sendFacts = {
      ...facts,
      professionalWording: payload.wording?.trim() || null,
    };
    const subject = buildDamageReportSubject(sendFacts);
    if (!damageReportGmailAllowed(claim.claimedAt)) {
      throw new EmailProviderError(
        "The email outcome could not be confirmed. Please check before trying again.",
        502,
        "provider",
        "provider",
        "uncertain",
      );
    }

    const sendTimeout = createDamageReportSendSignal(undefined, damageReportClaimDeadlineMs(claim.claimedAt));

    try {
      const result = await sendEmail({
        to: recipients,
        subject,
        text: buildDamageReportText(sendFacts),
        html: buildDamageReportHtml(sendFacts),
        attachments,
        signal: sendTimeout.signal,
      });
      const recorded = await completeOwnedDamageReportClaim({
        claim,
        outcome: "sent",
        providerMessageId: result.providerMessageId,
        errorCode: null,
      });
      if (recorded !== "updated") {
        throw new EmailProviderError(
          "The email outcome could not be confirmed. Please check before trying again.",
          502,
          "provider",
          "provider",
          "uncertain",
        );
      }

      await recordHistory(supabase, {
        email_kind: "damage_report",
        vessel_operation_id: parsedParams.id,
        vessel_trailer_id: payload.vesselTrailerId,
        trailer_number: trailer.trailer_number ?? "Unknown trailer",
        subject: result.subject,
        recipients: result.recipients,
        cc: result.cc,
        photo_ids: photos.map((photo) => photo.id),
        delivery_status: "sent",
        provider_message_id: result.providerMessageId,
        error_code: null,
        sent_at: new Date().toISOString(),
        sent_by: sentBy,
      });

      return Response.json({
        message: "Damage report email sent.",
        photoCount: attachments.length,
        recipients: result.recipients,
        providerMessageId: result.providerMessageId,
      });
    } catch (sendError) {
      if (isUncertainEmailSubmission(sendError)) {
        throw sendError;
      }

      if (await releaseClaim(toPublicEmailErrorCode(sendError))) {
        await recordHistory(supabase, {
          email_kind: "damage_report",
          vessel_operation_id: parsedParams.id,
          vessel_trailer_id: payload.vesselTrailerId,
          trailer_number: trailer.trailer_number ?? "Unknown trailer",
          subject,
          recipients,
          cc: [],
          photo_ids: photos.map((photo) => photo.id),
          delivery_status: "failed",
          provider_message_id: null,
          error_code: toPublicEmailErrorCode(sendError),
          sent_at: null,
          sent_by: sentBy,
        }).catch(() => undefined);
      }

      throw sendError;
    } finally {
      sendTimeout.cancel();
    }
  } catch (error) {
    if (error instanceof z.ZodError) {
      return Response.json({ error: "Invalid request payload." }, { status: 400 });
    }

    if (error instanceof SupabaseRouteAuthError || error instanceof SupabaseRouteNotFoundError || error instanceof RbacPermissionError || error instanceof EmailProviderError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    return Response.json({ error: "The damage email could not be sent. Inspection data was not changed." }, { status: 500 });
  }
}

export async function PUT(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    const parsedParams = paramsSchema.parse(await context.params);
    const payload = draftSchema.parse(await request.json().catch(() => ({})));
    const accessToken = getRouteBearerToken(request);
    const supabase = createAuthenticatedRouteSupabaseClient(request);
    const user = await requireAuthenticatedRouteUser(supabase, accessToken);
    await bootstrapCurrentUserRole(supabase, user);
    await requireRbacPermission(supabase, user.id, "vessel_operations", "edit");
    await requireReadableVesselOperation(supabase, parsedParams.id);

    const { facts } = await loadDamageContext(supabase, parsedParams.id, payload.vesselTrailerId);
    const draft = await draftDamageEmailWording(facts);
    return Response.json({ wording: draft.wording, model: draft.model });
  } catch (error) {
    if (error instanceof OpenAiClientError) {
      return Response.json({ error: "AI wording is unavailable. Use the recorded damage notes." }, { status: error.status });
    }

    if (error instanceof SupabaseRouteAuthError || error instanceof RbacPermissionError || error instanceof EmailProviderError) {
      return Response.json({ error: error.message }, { status: error.status });
    }

    return Response.json({ error: "Unable to prepare damage email wording." }, { status: 500 });
  }
}
