import { Suspense } from "react";
import { DirectTrailersReport } from "@/components/reports/direct-trailers-report";

export default function DirectTrailersPage() {
  return (
    <Suspense fallback={<div className="p-6 text-sm text-slate-600">Loading direct trailers...</div>}>
      <DirectTrailersReport />
    </Suspense>
  );
}
