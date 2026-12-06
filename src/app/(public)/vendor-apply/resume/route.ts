import { NextResponse } from "next/server";
import { appForKey, setVendorCookie } from "@/lib/vendor-app-public";

export const dynamic = "force-dynamic";

/** The link from the vendor's email: remembers the application in this browser, then opens it. */
export async function GET(req: Request) {
  const url = new URL(req.url);
  const key = url.searchParams.get("t");
  const app = await appForKey(key);
  if (!app) return NextResponse.redirect(new URL("/vendor-apply?expired=1", req.url));
  await setVendorCookie(app.id, key!.slice(key!.indexOf(".") + 1));
  const to = app.status === "DRAFT" ? `/vendor-apply/form?step=${Math.min(app.stepsDone + 1, 6)}` : app.status === "INFO_REQUESTED" ? "/vendor-apply/form?step=6" : "/vendor-apply/done";
  return NextResponse.redirect(new URL(to, req.url));
}
