import { NextResponse, type NextRequest } from "next/server";

// Edge-safe gate: only checks that a session cookie is present.
// The cookie is verified against the database by requireUser()/getCurrentUser() on the server.
const SESSION_COOKIE = "hr_session";

// /careers and /api/careers are the public job board + application endpoint (no employee data).
// Company logo GET is public branding for login/careers; POST still requires company:manage in-handler.
const PUBLIC_PATHS = [
  "/setup",
  "/login",
  "/invite",
  "/api/invite",
  "/api/setup",
  "/api/auth/login",
  "/careers",
  "/api/careers",
  "/api/settings/company/logo",
];

function isPublic(pathname: string): boolean {
  return PUBLIC_PATHS.some((p) => pathname === p || pathname.startsWith(`${p}/`));
}

export function middleware(request: NextRequest) {
  const { pathname } = request.nextUrl;
  if (isPublic(pathname) || request.cookies.has(SESSION_COOKIE)) {
    return NextResponse.next();
  }
  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Not signed in" }, { status: 401 });
  }
  const url = request.nextUrl.clone();
  url.pathname = "/login";
  url.search = "";
  return NextResponse.redirect(url);
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
