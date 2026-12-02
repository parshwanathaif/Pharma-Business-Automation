import "server-only";
import { db } from "./db";
import type { DocSnapshot, FieldValue } from "../recon/types";
import { DOC_TYPE_LABEL } from "../domain/fields";

export function versionLabel(v: { revisionNo: number; revisionLabel: string; document: { typeCode: string; docNumber: string | null } }) {
  return `${DOC_TYPE_LABEL[v.document.typeCode] ?? v.document.typeCode}${v.document.docNumber ? " " + v.document.docNumber : ""} (${v.revisionLabel})`;
}

/** Current (non-superseded) extracted values of a version as an engine snapshot. */
export async function buildSnapshot(versionId: string): Promise<DocSnapshot> {
  const v = await db.documentVersion.findUniqueOrThrow({
    where: { id: versionId },
    include: { document: true, fields: { where: { supersededById: null } } },
  });
  const header: Record<string, FieldValue> = {};
  const lines = new Map<number, Record<string, FieldValue>>();
  for (const f of v.fields) {
    const fv: FieldValue = {
      text: f.valueText,
      number: f.valueNumber === null ? null : Number(f.valueNumber),
      unit: f.unit,
      currency: f.currency,
      page: f.pageNumber,
      location: f.sourceLocation,
      confidence: f.confidence,
      needsReview: f.needsReview,
      missing: f.isMissing,
    };
    if (f.lineNo === null) header[f.fieldKey] = fv;
    else {
      if (!lines.has(f.lineNo)) lines.set(f.lineNo, {});
      lines.get(f.lineNo)![f.fieldKey] = fv;
    }
  }
  return {
    versionId: v.id,
    typeCode: v.document.typeCode,
    label: versionLabel(v),
    header,
    lines: [...lines.entries()].filter(([, f]) => Object.values(f).some((x) => !x.missing)).sort((a, b) => a[0] - b[0]).map(([lineNo, fields]) => ({ lineNo, fields })),
  };
}
