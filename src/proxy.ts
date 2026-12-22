import { withAuth } from "next-auth/middleware";
import { NextResponse } from "next/server";

// Every page needs a signed-in user; /admin/* needs an Admin role (BU Admin or Super Admin).
// Role checks are repeated on the server in each page and action (requireUser / requireAdmin).
export default withAuth(
  function proxy(req) {
    if (req.nextUrl.pathname.startsWith("/admin") && !["ADMIN", "SUPER_ADMIN"].includes(req.nextauth.token?.role ?? "")) {
      return NextResponse.redirect(new URL("/?denied=1", req.url));
    }
    return NextResponse.next();
  },
  { pages: { signIn: "/login" } },
);

export const config = {
  // Public images (the logo) must load on the sign-in pages too; the phone-app files must load before sign-in.
  // vendor-apply is the public vendor application form (its own private-link access, no sign-in).
  // api/storage/local stands in for the bucket in local development and checks its own signed upload permission.
  matcher: ["/((?!login|forgot-password|set-password|vendor-apply|api/auth|api/vendor-apply|api/storage/local|_next/static|_next/image|favicon.ico|manifest.webmanifest|sw.js|offline.html|.*\\.(?:png|jpg|jpeg|svg|webp|ico)$).*)"],
};
