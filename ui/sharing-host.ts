/** GitHub Pages serves static assets without the collaboration Worker. */
export function isGitHubPagesHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.$/, "");
  return host === "github.io" || host.endsWith(".github.io");
}

export function shouldShowShareButton(hostname: string): boolean {
  return !isGitHubPagesHost(hostname);
}

export function shouldShowEntranceNotice(
  hostname: string,
  protocol = "https:",
): boolean {
  return protocol !== "file:" && isGitHubPagesHost(hostname);
}
