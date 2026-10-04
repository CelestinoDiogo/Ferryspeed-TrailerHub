"use client";

import { useCallback, useEffect, useState } from "react";
import { PermissionGuard } from "@/components/auth/permission-guard";
import { SettingsNav } from "@/components/settings/settings-nav";
import { useCurrentUser } from "@/lib/auth/use-current-user";
import { fetchRbacJson } from "@/lib/rbac/client-fetch";
import type { DailyOperationsReport } from "@/lib/reports/daily-operations-report";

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

export default function AutomaticReportsSettingsPage() {
  const { roleKey } = useCurrentUser();
  const [preview, setPreview] = useState<PreviewResponse | null>(null);
  const [isLoading, setIsLoading] = useState(true);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [message, setMessage] = useState<string | null>(null);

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

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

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

  const recipients = preview?.recipients ?? [];
  const canSendTest = Boolean(preview) && recipients.length > 0 && !preview?.recipientsError && !isSending;

  return (
    <PermissionGuard roleKey={roleKey} moduleKey="settings" action="manage_settings">
      <div className="space-y-6">
        <header className="rounded-3xl border border-slate-200 bg-white p-6 shadow-sm">
          <p className="text-xs font-semibold uppercase tracking-[0.25em] text-cyan-700">Settings</p>
          <h1 className="mt-2 text-3xl font-semibold text-slate-900">Automatic Reports</h1>
          <p className="mt-3 max-w-3xl text-sm text-slate-600">
            Daily Operations Report preview and test send. Recipients and the send hour are deployment settings. Automatic scheduling stays off until it is enabled in the server environment.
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
