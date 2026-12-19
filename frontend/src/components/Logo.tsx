export function Logo({ className = "h-10 w-10" }: { className?: string }) {
  return (
    <svg
      className={className}
      viewBox="0 0 64 64"
      fill="none"
      aria-hidden="true"
    >
      <rect width="64" height="64" rx="16" fill="#1C1915" />
      <rect x="10" y="16" width="44" height="32" rx="6" fill="#F3EFE6" />
      <rect x="10" y="16" width="44" height="10" rx="6" fill="#9A5B32" />
      <rect x="10" y="22" width="44" height="4" fill="#9A5B32" />
      <circle cx="32" cy="36" r="7" fill="#1C1915" />
      <circle cx="32" cy="36" r="3.2" fill="#C9844A" />
      <rect x="18" y="42" width="12" height="2.4" rx="1.2" fill="#6B6258" />
      <rect x="34" y="42" width="12" height="2.4" rx="1.2" fill="#6B6258" />
    </svg>
  );
}
