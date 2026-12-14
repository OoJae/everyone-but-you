/**
 * The wordmark, as live text: "Everyone" upright in the parlour's serif, "but you" in its wonky italic,
 * lit by the candle. The name is still "Everyone But You" wherever it is read aloud or written in a title;
 * this is only how it looks. Outlined files of it are made by scripts/brand-assets.mjs.
 */
export function Wordmark({ className = "wordmark" }: { className?: string }) {
  return (
    <span className={className} aria-hidden="true">
      Everyone <em>but you</em>
    </span>
  );
}
