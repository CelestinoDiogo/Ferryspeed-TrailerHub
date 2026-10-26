"use client";

import { useEffect, useState } from "react";
import { InsuranceSignaturePad } from "@/components/vessel/insurance-signature-pad";
import { supabase } from "@/lib/supabase";

type InsuranceEmailDeliveryState = "not_sent" | "in_progress" | "sent" | "failed" | "unconfirmed";

type InsuranceReportCompletionProps = {
  vesselOperationId: string;
  vesselTrailerId: string;
  trailerNumber: string;
  incidentNumber?: string;
  quayResponsible?: string;
  status: "pending_signature" | "signed";
  canSign: boolean;
  blockedReason?: string | null;
  onSigned: () => void;
};

const authorizedFetch = async (url: string, method: "GET" | "POST", body?: Record<string, unknown>) => {
  const { data } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token;
  if (!accessToken) {
    throw new Error("Sign in again before continuing this insurance report.");
  }

  const response = await fetch(url, {
    method,
    headers: {
      Authorization: `Bearer ${accessToken}`,
      ...(body ? { "Content-Type": "application/json" } : {}),
    },
    body: body ? JSON.stringify(body) : undefined,
  });
  const payload = (await response.json().catch(() => ({}))) as { error?: string; message?: string; reportReference?: string; deliveryState?: InsuranceEmailDeliveryState };
  if (!response.ok) {
    throw new Error(payload.error || "The insurance report request failed.");
  }
  return payload;
};

export function InsuranceReportCompletion({
  vesselOperationId,
  vesselTrailerId,
  trailerNumber,
  incidentNumber = "",
  quayResponsible = "",
  status,
  canSign,
  blockedReason = null,
  onSigned,
}: InsuranceReportCompletionProps) {
  const [signerName, setSignerName] = useState("");
  const [signaturePng, setSignaturePng] = useState<string | null>(null);
  const [confirmSign, setConfirmSign] = useState(false);
  const [confirmSend, setConfirmSend] = useState(false);
  const [resend, setResend] = useState(false);
  const [acknowledgeUncertain, setAcknowledgeUncertain] = useState(false);
  const [deliveryState, setDeliveryState] = useState<InsuranceEmailDeliveryState>("not_sent");
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const emailUrl = `/api/vessel-operations/${vesselOperationId}/insurance-damage/email?vesselTrailerId=${encodeURIComponent(vesselTrailerId)}`;

  useEffect(() => {
    if (status !== "signed") {
      return;
    }

    let cancelled = false;
    void authorizedFetch(emailUrl, "GET")
      .then((payload) => {
        if (!cancelled && payload.deliveryState) {
          setDeliveryState(payload.deliveryState);
        }
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [emailUrl, status]);

  const sign = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const payload = await authorizedFetch(`/api/vessel-operations/${vesselOperationId}/insurance-damage/sign`, "POST", {
        vesselTrailerId,
        signerName,
        incidentNumber,
        quayResponsible,
        confirm: true,
        signaturePng,
      });
      setMessage(payload.reportReference
        ? `Insurance report ${payload.reportReference} signed for ${trailerNumber}.`
        : "Insurance damage report signed.");
      onSigned();
    } catch (signError) {
      setError(signError instanceof Error ? signError.message : "The insurance report could not be signed.");
    } finally {
      setBusy(false);
    }
  };

  const send = async () => {
    setBusy(true);
    setError(null);
    setMessage(null);
    try {
      const payload = await authorizedFetch(`/api/vessel-operations/${vesselOperationId}/insurance-damage/email`, "POST", {
        vesselTrailerId,
        confirm: true,
        resend: deliveryState === "sent" && resend,
        acknowledgeUncertain: deliveryState === "unconfirmed" && acknowledgeUncertain,
      });
      setMessage(payload.message ?? "Insurance report email request finished.");
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "The insurance report email could not be sent.");
    } finally {
      try {
        const refreshed = await authorizedFetch(emailUrl, "GET");
        if (refreshed.deliveryState) {
          setDeliveryState(refreshed.deliveryState);
        }
      } catch {
        setError((current) => current ?? "The insurance email status could not be refreshed. Check the report before sending again.");
      }
      setBusy(false);
    }
  };

  const download = async () => {
    const { data } = await supabase.auth.getSession();
    const accessToken = data.session?.access_token;
    if (!accessToken) {
      setError("Sign in again before downloading this insurance report.");
      return;
    }

    const response = await fetch(`/api/vessel-operations/${vesselOperationId}/insurance-damage/pdf?vesselTrailerId=${encodeURIComponent(vesselTrailerId)}`, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    if (!response.ok) {
      setError("The insurance PDF could not be downloaded.");
      return;
    }

    const blob = await response.blob();
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `${trailerNumber}-insurance-damage-report.pdf`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <section className="mt-4 rounded-3xl border border-white/10 bg-white p-4 text-slate-900" aria-label="Sign and complete">
      {status === "pending_signature" ? (
        <>
          <p className="text-sm font-semibold uppercase tracking-[0.16em] text-cyan-800">Sign & Complete</p>
          <p className="mt-2 text-sm text-slate-600">Signing stores the report and PDF. It does not send an email and does not change the inspection.</p>
          <p className="mt-2 text-sm text-slate-600">The finished PDF must be 8 MB or smaller. A larger file stays pending so photographs can be removed before signing.</p>
          {blockedReason ? <p className="mt-2 text-sm text-amber-800">{blockedReason}</p> : null}
          <label className="mt-3 block text-sm font-semibold">
            Signer name
            <input
              value={signerName}
              onChange={(event) => setSignerName(event.target.value)}
              disabled={!canSign || busy}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-normal"
            />
          </label>
          <div className="mt-3">
            <InsuranceSignaturePad disabled={!canSign || busy} onChange={setSignaturePng} />
          </div>
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" checked={confirmSign} onChange={(event) => setConfirmSign(event.target.checked)} disabled={!canSign || busy} />
            I confirm this insurance damage report is complete and ready to sign.
          </label>
          <button
            type="button"
            disabled={!canSign || busy || !confirmSign || signerName.trim().length < 2 || !signaturePng}
            onClick={() => void sign()}
            className="mt-3 w-full rounded-2xl bg-slate-950 px-4 py-3 text-sm font-semibold text-white disabled:bg-slate-400"
          >
            Sign & Complete
          </button>
        </>
      ) : (
        <>
          <p className="text-sm font-semibold uppercase tracking-[0.16em] text-cyan-800">Signed insurance report</p>
          <p className="mt-2 text-sm text-slate-600">This report is complete. Pending Signature no longer includes it.</p>
          <button type="button" onClick={() => void download()} className="mt-3 rounded-2xl border border-slate-300 px-4 py-2 text-sm font-semibold">
            Download PDF
          </button>
          <label className="mt-3 flex items-start gap-2 text-sm">
            <input type="checkbox" checked={confirmSend} onChange={(event) => setConfirmSend(event.target.checked)} disabled={busy || deliveryState === "in_progress"} />
            I confirm this signed insurance report should be emailed.
          </label>
          {deliveryState === "sent" ? (
            <label className="mt-2 flex items-start gap-2 text-sm">
              <input type="checkbox" checked={resend} onChange={(event) => setResend(event.target.checked)} disabled={busy} />
              I confirm this insurance report should be sent again.
            </label>
          ) : null}
          {deliveryState === "unconfirmed" ? (
            <label className="mt-2 flex items-start gap-2 text-sm">
              <input type="checkbox" checked={acknowledgeUncertain} onChange={(event) => setAcknowledgeUncertain(event.target.checked)} disabled={busy} />
              I have investigated and still want to send this insurance report.
            </label>
          ) : null}
          <button
            type="button"
            disabled={busy || !confirmSend || deliveryState === "in_progress" || (deliveryState === "sent" && !resend) || (deliveryState === "unconfirmed" && !acknowledgeUncertain)}
            onClick={() => void send()}
            className="mt-3 w-full rounded-2xl bg-cyan-700 px-4 py-3 text-sm font-semibold text-white disabled:bg-slate-400"
          >
            {deliveryState === "sent" ? "Send insurance report again" : "Send insurance report"}
          </button>
        </>
      )}
      {message ? <p className="mt-3 text-sm text-emerald-700">{message}</p> : null}
      {error ? <p className="mt-3 text-sm text-rose-700">{error}</p> : null}
    </section>
  );
}
