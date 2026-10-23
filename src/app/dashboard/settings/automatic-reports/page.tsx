"use client";

import { useCallback, useEffect, useState } from "react";
import { PermissionGuard } from "@/components/auth/permission-guard";
import { SettingsNav } from "@/components/settings/settings-nav";
import { useCurrentUser } from "@/lib/auth/use-current-user";
import { fetchRbacJson } from "@/lib/rbac/client-fetch";
import type { DailyOperationsReport } from "@/lib/reports/daily-operations-report";
import { PRIVATE_GMAIL_TEST_RECIPIENT } from "@/lib/reports/private-gmail-test";

type PreviewResponse = {
  enabled: boolean;
  scheduledTime: string;
  timezone: string;
  recipients: string[];
  recipientsError: string | null;
  report: DailyOperationsReport;
  preview: {
    subject: string;
    text: string;
  };
};

type TestSendResponse = {
  message: string;
  subject: string;
  recipients: string[];
  occurrenceKey: string;
  sendKind: "test";
};

type DamagePreviewResponse = {
  enabled: boolean;
  recipients: string[];
  recipientsError: string | null;
  gmailConfigured: boolean;
};

export default function AutomaticReportsSettingsPage() {
  const { roleKey } = useCurrentUser();
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [damagePreview, setDamagePreview] = useState<DamagePreviewResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [isLoadingDamage, setIsLoadingDamage] = useState(true);
  const [isSendingDamageTest, setIsSendingDamageTest] = useState(false);
  const [isConfirmingPrivateTest, setIsConfirmingPrivateTest] = useState(false);
  const [isSendingPrivateTest, setIsSendingPrivateTest] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [damageError, setDamageError] = useState<string | null>(null);
  const [damageMessage, setDamageMessage] = useState<string | null>(null);

  const loadPreview = useCallback(async () => {
    setIsLoading(true);
    setError(null);

    try {
      const payload = await fetchRbacJson<PreviewResponse>("/api/settings/automatic-reports/preview");
      setPreview(payload);
    } catch (loadError) {
      setPreview(null);
      setError(loadError instanceof Error ? loadError.message : "Unable to preview the Daily Operations Report.");
    } finally {
      setIsLoading(false);
    }
  }, []);

  const loadDamagePreview = useCallback(async () => {
    setIsLoadingDamage(true);
    setDamageError(null);

    try {
      const payload = await fetchRbacJson<DamagePreviewResponse>("/api/settings/automatic-reports/damage-preview");
      setDamagePreview(payload);
    } catch (loadError) {
      setDamagePreview(null);
      setDamageError(loadError instanceof Error ? loadError.message : "Unable to load Automatic Damage Report settings.");
    } finally {
      setIsLoadingDamage(false);
    }
  }, []);

  useEffect(() => {
    void loadPreview();
    void loadDamagePreview();
  }, [loadDamagePreview, loadPreview]);

  const sendTest = async () => {
    setIsSending(true);
    setError(null);
    setMessage(null);

    try {
      const payload = await fetchRbacJson<TestSendResponse>("/api/settings/automatic-reports/test-send", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setMessage(`${payload.message} Subject: ${payload.subject}`);
    } catch (sendError) {
      setError(sendError instanceof Error ? sendError.message : "The test email could not be sent.");
    } finally {
      setIsSending(false);
    }
  };

  const sendDamageTest = async () => {
    setIsSendingDamageTest(true);
    setDamageError(null);
    setDamageMessage(null);

    try {
      const payload = await fetchRbacJson<TestSendResponse>("/api/settings/automatic-reports/damage-test-send", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setDamageMessage(`${payload.message} Subject: ${payload.subject}`);
    } catch (sendError) {
      setDamageError(sendError instanceof Error ? sendError.message : "The test email could not be sent.");
    } finally {
      setIsSendingDamageTest(false);
    }
  };

  const sendPrivateTest = async () => {
    setIsSendingPrivateTest(true);
    setDamageError(null);
    setDamageMessage(null);

    try {
      const payload = await fetchRbacJson<TestSendResponse>("/api/settings/automatic-reports/damage-private-test-send", {
        method: "POST",
        body: JSON.stringify({ confirmPrivateRecipient: true }),
      });
      setDamageMessage(`${payload.message} Subject: ${payload.subject}`);
      setIsConfirmingPrivateTest(false);
    } catch (sendError) {
      setDamageError(sendError instanceof Error ? sendError.message : "The private test email could not be sent.");
    } finally {
      setIsSendingPrivateTest(false);
    }
  };

  const recipients = preview?.recipients ?? [];
  const canSendTest = Boolean(preview) && recipients.length > 0 && !preview?.recipientsError && !isSending;
  const damageRecipients = damagePreview?.recipients ?? [];
  const canSendDamageTest = Boolean(
    damagePreview?.gmailConfigured
    && damageRecipients.length > 0
    && !damagePreview.recipientsError
    && !isSendingDamageTest
    && !isSendingPrivateTest,
  );
  const canSendPrivateTest = Boolean(damagePreview?.gmailConfigured && !isSendingPrivateTest && !isSendingDamageTest);

  return (
    <PermissionGuard roleKey={roleKey} moduleKey="settings" action="manage_settings">
      <div className="space-y-6">
        <header className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.25em] text-cyan-700">Settings</p>
          <h1 className="mt-2 text-3xl font-semibold text-slate-900">Automatic Reports</h1>
          <p className="mt-3 max-w-3xl text-sm text-slate-600">
            Daily Operations and Automatic Damage Report settings. Recipients and enablement are deployment settings. Automatic sending stays off until each report is enabled in the server environment.
          </p>
          <div className="mt-5">
            <SettingsNav />
          </div>
        </header>

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold text-slate-900">Daily Operations Report</h2>
              <p className="mt-2 text-sm text-slate-600">Guernsey operational summary for the current report date.</p>
            </div>
            <span
              className={
                preview?.enabled
                  ? "rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800"
                  : "rounded-full border border-slate-300 bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700"
              }
            >
              {preview?.enabled ? "Enabled" : "Disabled"}
            </span>
          </div>

          <dl className="mt-5 grid gap-3 text-sm text-slate-700 sm:grid-cols-2">
            <div>
              <dt className="font-semibold text-slate-900">Scheduled time</dt>
              <dd>{preview?.scheduledTime ?? "Not configured"}</dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-900">Timezone</dt>
              <dd>{preview?.timezone ?? "Europe/Guernsey"}</dd>
            </div>
            <div className="sm:col-span-2">
              <dt className="font-semibold text-slate-900">Recipients</dt>
              <dd>{recipients.length > 0 ? recipients.join(", ") : "No recipients configured"}</dd>
            </div>
          </dl>

          {preview?.recipientsError ? <p className="mt-4 text-sm text-rose-700">{preview.recipientsError}</p> : null}
          {error ? <p className="mt-4 text-sm text-rose-700">{error}</p> : null}
          {message ? <p className="mt-4 text-sm text-emerald-700">{message}</p> : null}

          <div className="mt-5 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                void loadPreview();
              }}
              disabled={isLoading}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
            >
              {isLoading ? "Loading preview..." : "Preview"}
            </button>
            <button
              type="button"
              onClick={() => {
                void sendTest();
              }}
              disabled={!canSendTest}
              className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {isSending ? "Sending test..." : "Send Test"}
            </button>
          </div>
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div>
              <h2 className="text-xl font-semibold text-slate-900">Automatic Damage Report</h2>
              <p className="mt-2 max-w-3xl text-sm text-slate-600">
                Sends one damage report after a vessel trailer inspection is completed with damage saved. Recipients come from the existing Damage Report configuration. Send Test sends a synthetic TEST message to every configured recipient and does not read or change inspection records. Send Private Test is a separate diagnostic and does not change those recipients.
              </p>
            </div>
            <span
              className={
                damagePreview?.enabled
                  ? "rounded-full border border-emerald-300 bg-emerald-50 px-3 py-1 text-xs font-semibold text-emerald-800"
                  : "rounded-full border border-slate-300 bg-slate-100 px-3 py-1 text-xs font-semibold text-slate-700"
              }
            >
              {damagePreview?.enabled ? "Enabled" : "Disabled"}
            </span>
          </div>

          <dl className="mt-5 grid gap-3 text-sm text-slate-700 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <dt className="font-semibold text-slate-900">Recipients</dt>
              <dd>{damageRecipients.length > 0 ? damageRecipients.join(", ") : "No recipients configured"}</dd>
            </div>
            <div>
              <dt className="font-semibold text-slate-900">Gmail</dt>
              <dd>{damagePreview?.gmailConfigured ? "Configured" : "Not configured"}</dd>
            </div>
          </dl>

          {damagePreview?.recipientsError ? <p className="mt-4 text-sm text-rose-700">{damagePreview.recipientsError}</p> : null}
          {damageError ? <p className="mt-4 text-sm text-rose-700">{damageError}</p> : null}
          {damageMessage ? <p className="mt-4 text-sm text-emerald-700">{damageMessage}</p> : null}

          <div className="mt-5 flex flex-wrap gap-3">
            <button
              type="button"
              onClick={() => {
                void loadDamagePreview();
              }}
              disabled={isLoadingDamage}
              className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
            >
              {isLoadingDamage ? "Loading..." : "Refresh"}
            </button>
            <button
              type="button"
              onClick={() => {
                void sendDamageTest();
              }}
              disabled={!canSendDamageTest}
              className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
            >
              {isSendingDamageTest ? "Sending test..." : "Send Test"}
            </button>
            <button
              type="button"
              onClick={() => {
                setDamageError(null);
                setIsConfirmingPrivateTest(true);
              }}
              disabled={!canSendPrivateTest || isConfirmingPrivateTest}
              className="rounded-xl border border-slate-900 bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50 disabled:opacity-60"
            >
              {isSendingPrivateTest ? "Sending private test..." : "Send Private Test"}
            </button>
          </div>
          <p className="mt-3 text-sm text-slate-600">Send Test sends to all configured recipients.</p>
          {isConfirmingPrivateTest ? (
            <div className="mt-4 rounded-2xl border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-950">
              <p>
                Send one synthetic [PRIVATE TEST] email only to {PRIVATE_GMAIL_TEST_RECIPIENT}. This does not change production Damage Report recipients. Another private test is refused while an earlier one was accepted by Gmail or its outcome is unknown. Gmail acceptance does not confirm inbox delivery.
              </p>
              <div className="mt-3 flex flex-wrap gap-3">
                <button
                  type="button"
                  onClick={() => {
                    void sendPrivateTest();
                  }}
                  disabled={!canSendPrivateTest}
                  className="rounded-xl bg-slate-900 px-4 py-2 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60"
                >
                  {isSendingPrivateTest ? "Sending private test..." : "Confirm private test"}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setIsConfirmingPrivateTest(false);
                  }}
                  disabled={isSendingPrivateTest}
                  className="rounded-xl border border-slate-300 bg-white px-4 py-2 text-sm font-semibold text-slate-800 hover:bg-slate-50 disabled:opacity-60"
                >
                  Cancel
                </button>
              </div>
            </div>
          ) : null}
        </section>

        <section className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <h2 className="text-lg font-semibold text-slate-900">Preview</h2>
          <p className="mt-2 text-sm text-slate-600">This view does not send an email.</p>
          {preview ? (
            <div className="mt-4">
              <p className="text-sm font-semibold text-slate-900">{preview.preview.subject}</p>
              <pre className="mt-3 overflow-x-auto whitespace-pre-wrap rounded-2xl bg-slate-950 p-4 text-sm text-slate-100">{preview.preview.text}</pre>
            </div>
          ) : (
            <p className="mt-4 text-sm text-slate-500">{isLoading ? "Loading the report..." : "Preview is not available."}</p>
          )}
        </section>
      </div>
    </PermissionGuard>
  );
}
