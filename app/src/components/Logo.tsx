/** Balance mark: two equal weights on a level beam, longs and shorts held in balance. */
export function Logo({ size = 28 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="okean-mark" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="var(--accent)" />
          <stop offset="1" stopColor="var(--accent-2)" />
        </linearGradient>
      </defs>
      <path
        d="M16 5v20M5 10h22"
        stroke="url(#okean-mark)"
        strokeWidth="2.4"
        strokeLinecap="round"
      />
      <path d="M10 27h12" stroke="url(#okean-mark)" strokeWidth="2.4" strokeLinecap="round" />
      <circle cx="7" cy="17" r="4" fill="url(#okean-mark)" />
      <circle cx="25" cy="17" r="4" fill="url(#okean-mark)" />
      <path d="M7 10v3M25 10v3" stroke="url(#okean-mark)" strokeWidth="1.6" />
    </svg>
  );
}
