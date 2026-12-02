/** Abstract horizon: layered swells in the theme's own colours, drawn below the hero text. */
export function HeroArt() {
  return (
    <svg
      viewBox="0 0 800 140"
      preserveAspectRatio="none"
      aria-hidden="true"
      focusable="false"
      width="100%"
      height="100%"
    >
      <defs>
        <linearGradient id="hero-sea" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0" stopColor="var(--accent)" />
          <stop offset="1" stopColor="var(--accent-2)" />
        </linearGradient>
      </defs>
      <path
        d="M0 30 C 140 6 260 48 400 26 S 660 2 800 24 V140 H0Z"
        fill="url(#hero-sea)"
        opacity="0.2"
      />
      <path
        d="M0 62 C 160 42 300 82 440 60 S 680 40 800 60 V140 H0Z"
        fill="url(#hero-sea)"
        opacity="0.32"
      />
      <path
        d="M0 98 C 180 80 320 116 480 96 S 700 80 800 94 V140 H0Z"
        fill="url(#hero-sea)"
        opacity="0.55"
      />
    </svg>
  );
}
