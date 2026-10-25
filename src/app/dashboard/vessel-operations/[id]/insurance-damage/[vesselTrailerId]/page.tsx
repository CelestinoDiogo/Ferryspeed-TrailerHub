"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useEffect, useState } from "react";
import { InsuranceDamageFormLoader } from "@/components/vessel/insurance-damage-form-loader";
import { supabase } from "@/lib/supabase";

export default function InsuranceDamageReportPage() {
  const params = useParams();
  const operationId = typeof params?.id === "string" ? params.id : "";
  const vesselTrailerId = typeof params?.vesselTrailerId === "string" ? params.vesselTrailerId : "";
  const [trailerNumber, setTrailerNumber] = useState("Trailer");
  const [error, setError] = useState<string | null>(null);
  const [isLoading, setIsLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;

    const load = async () => {
      const { data, error: trailerError } = await supabase
        .from("vessel_operation_trailers")
        .select("id, trailer_number, vessel_operation_id")
        .eq("id", vesselTrailerId)
        .maybeSingle();

      if (cancelled) {
        return;
      }

      if (trailerError || !data || data.vessel_operation_id !== operationId) {
        setError("This insurance report could not be opened for the selected vessel.");
        setIsLoading(false);
        return;
      }

      setTrailerNumber(data.trailer_number ?? "Trailer");
      setIsLoading(false);
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [operationId, vesselTrailerId]);

  return (
    <main className="min-h-screen bg-[radial-gradient(circle_at_top_left,_rgba(34,211,238,0.16),_transparent_32%),linear-gradient(135deg,_#020617_0%,_#0f172a_55%,_#111827_100%)] px-4 py-6 text-slate-100 sm:px-6 lg:px-8">
      <div className="mx-auto flex max-w-4xl flex-col gap-6">
        <header className="rounded-3xl border border-white/10 bg-slate-900/70 p-5">
          <p className="text-sm font-semibold uppercase tracking-[0.3em] text-cyan-300">Insurance Damage Form</p>
          <h1 className="mt-2 text-2xl font-semibold">{trailerNumber}</h1>
          <p className="mt-2 text-sm text-slate-300">Reopening this report does not change the original inspection, damage email, or photographs.</p>
          <div className="mt-4 flex flex-wrap gap-2">
            <Link href="/dashboard/vessel-operations/pending-signatures" className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-2 text-sm font-semibold text-white">
              Pending Signature
            </Link>
            <Link href="/dashboard/vessel-operations/damage-reports" className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-2 text-sm font-semibold text-white">
              Damage Reports History
            </Link>
            <Link href={`/dashboard/vessel-operations/${operationId}/boat-check/${vesselTrailerId}`} className="rounded-2xl border border-white/10 bg-slate-800 px-4 py-2 text-sm font-semibold text-white">
              Back to inspection
            </Link>
          </div>
        </header>
        {error ? <p className="rounded-2xl border border-rose-500/30 bg-rose-500/10 px-4 py-3 text-sm text-rose-100">{error}</p> : null}
        {isLoading || error ? null : (
          <InsuranceDamageFormLoader
            vesselTrailerId={vesselTrailerId}
            vesselOperationId={operationId}
            trailerNumber={trailerNumber}
          />
        )}
      </div>
    </main>
  );
}
