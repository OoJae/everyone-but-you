/** The footer on every page, with the disclaimer the program requires, verbatim. */

export const DISCLAIMER = "This project is not audited, endorsed or operated by Zama. Use at your own risk.";

/** The public repository, when NEXT_PUBLIC_REPO_URL is set to an http(s) URL. */
export function repoUrl(): string | null {
  const raw = process.env.NEXT_PUBLIC_REPO_URL?.trim();
  if (raw === undefined || raw === "") return null;
  try {
    const url = new URL(raw);
    return url.protocol === "https:" || url.protocol === "http:" ? raw.replace(/\/+$/, "") : null;
  } catch {
    return null;
  }
}

export function SiteFooter() {
  const repo = repoUrl();
  return (
    <footer className="site-footer">
      <p className="site-footer__disclaimer">{DISCLAIMER}</p>
      <p className="site-footer__meta">
        Everyone But You · an onchain game on fully homomorphic encryption, on Sepolia testnet · test tokens only
        {repo !== null && (
          <>
            {" · "}
            <a className="link" href={repo} target="_blank" rel="noreferrer">
              Source code
            </a>
          </>
        )}
      </p>
    </footer>
  );
}
