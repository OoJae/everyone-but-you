import type { Metadata } from "next";
import Link from "next/link";
import { Ghost } from "../components/art/Ghost.tsx";

export const metadata: Metadata = {
  title: "Page not found",
  description: "There is no page at this address.",
};

/**
 * The site's 404: any URL with no page, and any `notFound()`. It renders inside the root layout, so the
 * nav and footer stay, and it points back to the three places a visitor most likely meant. A Server
 * Component on purpose: Next.js ships the root not-found with every route.
 */
export default function NotFound() {
  return (
    <div className="page page--read lost">
      <Ghost id="pip" uid="lost" pose="bolted" className="lost__ghost" />
      <header className="page-head page-head--center">
        <p className="eyebrow">404 · Page not found</p>
        <h1 className="page-head__title">
          Nobody is sitting <em>here</em>
        </h1>
        <p className="page-head__lede">
          There is no page at this address. The link may be mistyped, or the page may have moved. A night or a Duel
          table that has not been played yet has no page either.
        </p>
      </header>
      <nav className="lost__actions" aria-label="Where to go instead">
        <Link className="btn btn--gold" href="/night">
          Play a night
        </Link>
        <Link className="btn btn--ghost" href="/duel">
          The Duel
        </Link>
        <Link className="btn btn--ghost" href="/verify">
          Verify a game
        </Link>
      </nav>
      <p className="lost__fine">
        Or start from <Link className="link" href="/">the home page</Link> or{" "}
        <Link className="link" href="/rules">the rules</Link>.
      </p>
    </div>
  );
}
