export type InsuranceHistorySearch = {
  trailer: string;
  vessel: string;
  date: string;
  status: string;
};

export type InsuranceHistoryRow = {
  trailerNumber: string;
  vesselName: string;
  reportReference: string;
  signedAt: string | null;
};

export const filterSignedInsuranceReports = <T extends InsuranceHistoryRow>(reports: T[], query: InsuranceHistorySearch) => {
  if (query.status === "pending_signature") {
    return [];
  }

  const trailer = query.trailer.trim().toLowerCase();
  const vessel = query.vessel.trim().toLowerCase();
  return reports.filter((report) => {
    const matchesTrailer = !trailer || report.trailerNumber.toLowerCase().includes(trailer) || report.reportReference.toLowerCase().includes(trailer);
    const matchesVessel = !vessel || report.vesselName.toLowerCase().includes(vessel);
    const matchesDate = !query.date || (report.signedAt ?? "").slice(0, 10) === query.date;
    return matchesTrailer && matchesVessel && matchesDate;
  });
};
