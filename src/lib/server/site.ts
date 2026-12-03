/**
 * The app's public address. Hosting platforms often provide it automatically
 * (Render: RENDER_EXTERNAL_URL), so APP_BASE_URL is only needed elsewhere.
 */
export function appBaseUrl(): string {
  return (process.env.APP_BASE_URL || process.env.RENDER_EXTERNAL_URL || "http://localhost:3000").replace(/\/$/, "");
}

/** Cookies are marked Secure only when the app is served over HTTPS. */
export function secureCookies(): boolean {
  return appBaseUrl().startsWith("https://");
}
