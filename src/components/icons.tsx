import type { ReactNode } from "react";

// Panel geometry was drawn on a 20-unit grid; scale it to match the 24-unit icon frame.
const panel = (
  <g transform="scale(1.2)" fill="currentColor" stroke="none">
    <path
      opacity="0.2"
      d="M1 6C1 3.79086 2.79086 2 5 2H10V18H5C2.79086 18 1 16.2091 1 14V6Z"
      fill="currentColor"
    />
    <path
      d="M8.51669 6.5C8.51669 6.77614 8.29283 7 8.01669 7H4.5C4.22386 7 4 6.77614 4 6.5C4 6.22386 4.22386 6 4.5 6H8.01669C8.29283 6 8.51669 6.22386 8.51669 6.5Z"
      fill="currentColor"
    />
    <path
      d="M8.51669 8.5C8.51669 8.77614 8.29283 9 8.01669 9H4.5C4.22386 9 4 8.77614 4 8.5C4 8.22386 4.22386 8 4.5 8H8.01669C8.29283 8 8.51669 8.22386 8.51669 8.5Z"
      fill="currentColor"
    />
    <path
      d="M8.01669 11C8.29283 11 8.51669 10.7761 8.51669 10.5C8.51669 10.2239 8.29283 10 8.01669 10H4.5C4.22386 10 4 10.2239 4 10.5C4 10.7761 4.22386 11 4.5 11H8.01669Z"
      fill="currentColor"
    />
    <path
      fillRule="evenodd"
      clipRule="evenodd"
      d="M19 5C19 3.34315 17.6569 2 16 2H4C2.34315 2 1 3.34315 1 5V15C1 16.6569 2.34315 18 4 18H16C17.6569 18 19 16.6569 19 15V5ZM16 3.5H4C3.17157 3.5 2.5 4.17157 2.5 5V15C2.5 15.8284 3.17157 16.5 4 16.5H16C16.8284 16.5 17.5 15.8284 17.5 15V5C17.5 4.17157 16.8284 3.5 16 3.5Z"
      fill="currentColor"
    />
  </g>
);

const icons = {
  archive: <path d="M4 4h16v4H4z M6 8v12h12V8 M10 12h4" />,
  chevronLeft: <path d="M15 6l-6 6 6 6" />,
  contrast: <path d="M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18z M12 3v18" />,
  ellipsis: (
    <g fill="currentColor" stroke="none">
      <circle cx="5" cy="12" r="2" />
      <circle cx="12" cy="12" r="2" />
      <circle cx="19" cy="12" r="2" />
    </g>
  ),
  library: <path d="M4 4h3v16H4z M10 4h3v16h-3z M15 5l3-1 4 15-3 1z" />,
  panelLeft: panel,
  panelRight: <g transform="translate(24 0) scale(-1 1)">{panel}</g>,
  plus: <path d="M12 5v14 M5 12h14" />,
  search: <path d="M20 20l-4-4 M18 11a7 7 0 1 1-14 0 7 7 0 0 1 14 0z" />,
  settings: <path d="M4 7h8 M16 7h4 M4 17h4 M12 17h8 M14 4v6 M8 14v6" />,
  trash: <path d="M4 7h16 M9 7V4h6v3 M6 7l1 13h10l1-13 M10 11v5 M14 11v5" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof icons;

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      aria-hidden="true"
      width="18"
      height="18"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.6"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      {icons[name]}
    </svg>
  );
}
