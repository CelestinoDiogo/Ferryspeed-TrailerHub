"use client";

import { useRef, useState } from "react";
import { beginSend, endSend } from "@/lib/email/send-lock";
import {
  DAMAGE_REPORT_DELIVERY_LABEL,
  DAMAGE_REPORT_UNCERTAIN_WARNING,
  type DamageReportDeliveryState,
} from "@/lib/reports/damage-email-status";

type DamageEmailStatusKind = "success" | "error" | "info";

type DamageEmailSendControlsProps = {
  wording: string;
  onWordingChange: (value: string) => void;
  status: string | null;
  statusKind: DamageEmailStatusKind;
  isSending: boolean;
  isDrafting: boolean;
  alreadySent: boolean;
  deliveryState?: DamageReportDeliveryState;
  disabled?: boolean;
  onDraft: () => void;
  onSend: () => Promise<void> | void;
};

const statusClassName: Record<DamageEmailStatusKind, string> = {
  success: "mt-2 text-sm text-emerald-100",
  error: "mt-2 text-sm text-rose-100",
  info: "mt-2 text-sm text-amber-100",
};

export function DamageEmailSendControls({
  wording,
  onWordingChange,
  status,
  statusKind,
  isSending,
  isDrafting,
  alreadySent,
  deliveryState,
  disabled = false,
  onDraft,
  onSend,
}: DamageEmailSendControlsProps) {
  const sendLock = useRef(false);
  const [resendConfirmed, setResendConfirmed] = useState(false);
  const [uncertainAcknowledged, setUncertainAcknowledged] = useState(false);
  const state: DamageReportDeliveryState = deliveryState ?? (alreadySent ? "sent" : "not_sent");
  const requiresResendConfirmation = state === "sent";
  const requiresUncertainAcknowledgement = state === "unknown";
  const sendBlocked =
    disabled ||
    isSending ||
    (requiresResendConfirmation && !resendConfirmed) ||
    (requiresUncertainAcknowledgement && !uncertainAcknowledged);

  const handleSend = () => {
    if (sendBlocked || !beginSend(sendLock)) {
      return;
    }

    void Promise.resolve(onSend()).finally(() => {
      endSend(sendLock);
    });
  };

  return (
    <>
      <textarea
        rows={4}
        value={wording}
        onChange={(event) => onWordingChange(event.target.value)}
        className="mt-3 w-full rounded-2xl border border-white/10 bg-slate-950/80 px-4 py-3 text-sm outline-none"
        placeholder="Optional reviewed wording. Leave blank to send the recorded damage description."
      />
      <p className="mt-3 text-sm font-semibold text-white">Delivery: {DAMAGE_REPORT_DELIVERY_LABEL[state]}</p>
      {requiresUncertainAcknowledgement ? (
        <div className="mt-3 rounded-2xl border border-amber-300/40 bg-amber-500/10 px-3 py-3 text-sm text-amber-50">
          <p>{DAMAGE_REPORT_UNCERTAIN_WARNING}</p>
          <label className="mt-3 flex items-start gap-2">
            <input
              type="checkbox"
              className="mt-1"
              checked={uncertainAcknowledged}
              onChange={(event) => setUncertainAcknowledged(event.target.checked)}
            />
            <span>I have investigated and still want to send this report.</span>
          </label>
        </div>
      ) : null}
      {requiresResendConfirmation ? (
        <label className="mt-3 flex items-start gap-2 text-sm text-amber-50">
          <input
            type="checkbox"
            className="mt-1"
            checked={resendConfirmed}
            onChange={(event) => setResendConfirmed(event.target.checked)}
          />
          <span>I confirm this damage report should be sent again.</span>
        </label>
      ) : null}
      {status ? (
        <p className={statusClassName[statusKind]} role="status">
          {status}
        </p>
      ) : null}
      <div className="mt-3 flex flex-col gap-2 sm:flex-row">
        <button
          type="button"
          onClick={onDraft}
          disabled={isDrafting || isSending || disabled}
          className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-3 text-sm font-semibold text-white hover:bg-slate-700 disabled:opacity-60"
        >
          {isDrafting ? "Preparing wording..." : "Suggest Wording"}
        </button>
        <button
          type="button"
          onClick={handleSend}
          disabled={sendBlocked}
          aria-busy={isSending}
          className="rounded-2xl bg-cyan-500 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
        >
          {isSending ? "Sending..." : requiresResendConfirmation ? "Resend Damage Email" : "Send Damage Email"}
        </button>
      </div>
    </>
  );
}
