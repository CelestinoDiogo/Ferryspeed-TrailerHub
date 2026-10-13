"use client";

import { useRef } from "react";
import { beginSend, endSend } from "@/lib/email/send-lock";

type DamageEmailStatusKind = "success" | "error" | "info";

type DamageEmailSendControlsProps = {
  wording: string;
  onWordingChange: (value: string) => void;
  status: string | null;
  statusKind: DamageEmailStatusKind;
  isSending: boolean;
  isDrafting: boolean;
  alreadySent: boolean;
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
  disabled = false,
  onDraft,
  onSend,
}: DamageEmailSendControlsProps) {
  const sendLock = useRef(false);

  const handleSend = () => {
    if (disabled || isSending || !beginSend(sendLock)) {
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
          disabled={isSending || disabled}
          aria-busy={isSending}
          className="rounded-2xl bg-cyan-500 px-4 py-3 text-sm font-semibold text-slate-950 hover:bg-cyan-400 disabled:opacity-60"
        >
          {isSending ? "Sending..." : alreadySent ? "Resend Damage Email" : "Send Damage Email"}
        </button>
      </div>
    </>
  );
}
