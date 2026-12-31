import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { buildWorkbook, xlDate, xlsxResponse } from "@/lib/excel";
import { riyadhParts, todayRiyadh } from "@/lib/meetings";
import { BD_STAGE_LABELS } from "@/lib/queries";
import { TASK_STATUS_LABEL } from "@/lib/tasks";
import { targetScheduleRows } from "@/lib/target-schedule";

const STEPS = [
  { cell: "research", label: "Market Research" },
  { cell: "mir", label: "MIR Report" },
  { cell: "approach", label: "Approach" },
  { cell: "followUp", label: "Follow-up" },
] as const;

/**
 * The BD Target Schedule in the layout of the original sheet (so it can be imported again), then the
 * fields the sheet and the PDF have no room for: the client's details and each BD step's owner, status
 * and completion.
 */
export async function GET(req: Request) {
  const session = await getServerSession(authOptions);
  if (!session?.user?.id || (session as { inactive?: boolean }).inactive) return new Response("Unauthorized", { status: 401 });
  const batch = new URL(req.url).searchParams.get("batch") ?? undefined;
  const rows = await targetScheduleRows(session.user, batch);
  const buf = await buildWorkbook({
    sheet: `${batch ?? "All"} Schedule`.slice(0, 31),
    title: `BD Target Companies - ${batch ?? "All Batches"} Schedule`,
    subtitle: `As of ${todayRiyadh()}`,
    columns: [
      { header: "#", width: 5 },
      { header: "Company", width: 26 },
      { header: "Location", width: 18 },
      { header: "Market Research Deadline", width: 16 },
      { header: "MIR Report Deadline", width: 16 },
      { header: "Research/MIR Owner", width: 20 },
      { header: "Research/MIR Status", width: 16 },
      { header: "Approach Deadline", width: 16 },
      { header: "Follow-up Deadline", width: 16 },
      { header: "Approach Owner", width: 20 },
      { header: "Approach Status", width: 16 },
      { header: "Notes", width: 30 },
      // More than the original sheet, after its columns so the file still imports
      { header: "Batch", width: 12 },
      { header: "Client Code", width: 12 },
      { header: "Business Unit", width: 18 },
      { header: "Client Type", width: 11 },
      { header: "Industry", width: 16 },
      { header: "Territory", width: 14 },
      { header: "Account Owner", width: 20 },
      { header: "BD Stage", width: 16 },
      ...STEPS.flatMap((s) => [
        { header: `${s.label}: Assigned To`, width: 20 },
        { header: `${s.label}: Task Status`, width: 14 },
        { header: `${s.label}: Overdue`, width: 9 },
        { header: `${s.label}: Completed On`, width: 12 },
      ]),
    ],
    rows: rows.map((r, i) => [
      i + 1,
      r.name,
      r.location,
      xlDate(r.research?.due),
      xlDate(r.mir?.due),
      r.researchOwner,
      r.researchStatus ? TASK_STATUS_LABEL[r.researchStatus] : null,
      xlDate(r.approach?.due),
      xlDate(r.followUp?.due),
      r.approachOwner,
      r.approachStatus ? TASK_STATUS_LABEL[r.approachStatus] : null,
      r.notes,
      r.batch,
      r.clientCode,
      r.unit,
      r.type.charAt(0) + r.type.slice(1).toLowerCase(),
      r.industry,
      r.territory,
      r.accountOwner,
      r.bdStage ? (BD_STAGE_LABELS[r.bdStage] ?? r.bdStage) : null,
      ...STEPS.flatMap((s) => {
        const c = r[s.cell];
        return [c?.owners || null, c ? TASK_STATUS_LABEL[c.status] : null, c?.overdue ? "Yes" : null, c?.completedAt ? xlDate(riyadhParts(c.completedAt).date) : null];
      }),
    ]),
  });
  return xlsxResponse(buf, `BD_Target_Schedule_${(batch ?? "All").replace(/\s+/g, "_")}_${todayRiyadh()}.xlsx`);
}
