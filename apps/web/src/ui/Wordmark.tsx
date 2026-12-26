/**
 * The name in three street colours: plain lettering, a road-yellow tag slapped on
 * at an angle, and survey pink. Sized in em, so the caller sets one font size.
 */
export const Wordmark = ({ className = "" }: { className?: string }) => (
  <span className={`wordmark ${className}`} role="img" aria-label="FixMyJilla">
    <span aria-hidden>Fix</span>
    <span aria-hidden className="wordmark-my">My</span>
    <span aria-hidden className="wordmark-jilla">Jilla</span>
  </span>
);
