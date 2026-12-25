/* Classic minimal line icons (single stroke style, currentColor).
   Used instead of emoji symbols throughout the Dclean UI. */
const PATHS = {
  home: <><path d="m3 10.5 9-7.5 9 7.5" /><path d="M5 9.5V21h14V9.5" /><path d="M9.5 21v-6h5v6" /></>,
  users: <><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.8-3.2 3.4-5 6.5-5s5.7 1.8 6.5 5" /><path d="M16 5.2a3.5 3.5 0 0 1 0 5.9M17.8 15.3c2 .7 3.3 2.2 3.8 4.7" /></>,
  user: <><circle cx="12" cy="8" r="4" /><path d="M4.5 21c.9-3.8 3.9-6 7.5-6s6.6 2.2 7.5 6" /></>,
  briefcase: <><rect x="3" y="7.5" width="18" height="12.5" rx="2" /><path d="M9 7.5V6a3 3 0 0 1 3-3h0a3 3 0 0 1 3 3v1.5M3 13h18" /></>,
  calendar: <><rect x="3.5" y="5" width="17" height="16" rx="2" /><path d="M3.5 10h17M8 3v4M16 3v4" /></>,
  bell: <><path d="M18 16.5v-5a6 6 0 1 0-12 0v5L4.5 19h15Z" /><path d="M10 21a2.2 2.2 0 0 0 4 0" /></>,
  login: <><path d="M14 4h4a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-4" /><path d="m10 8-4 4 4 4M6 12h11" /></>,
  logout: <><path d="M10 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h4" /><path d="m14 8 4 4-4 4M18 12H7" /></>,
  search: <><circle cx="11" cy="11" r="7" /><path d="m20.5 20.5-4.8-4.8" /></>,
  star: <path d="m12 3.5 2.6 5.3 5.9.9-4.3 4.1 1 5.8-5.2-2.7-5.2 2.7 1-5.8L3.5 9.7l5.9-.9Z" />,
  heart: <path d="M12 20.5S4 15.6 4 9.8A4.6 4.6 0 0 1 12 6a4.6 4.6 0 0 1 8 3.8c0 5.8-8 10.7-8 10.7Z" />,
  check: <path d="m4.5 12.5 5 5 10-11" />,
  x: <path d="m6 6 12 12M18 6 6 18" />,
  pin: <><path d="M12 21s-6.5-5.4-6.5-10.5a6.5 6.5 0 0 1 13 0C18.5 15.6 12 21 12 21Z" /><circle cx="12" cy="10.5" r="2.4" /></>,
  phone: <path d="M5 4h4l1.5 4.5L8 10.5a12 12 0 0 0 5.5 5.5l2-2.5L20 15v4a2 2 0 0 1-2.2 2A17 17 0 0 1 3 6.2 2 2 0 0 1 5 4Z" />,
  camera: <><path d="M4 8h3l2-2.5h6L17 8h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1Z" /><circle cx="12" cy="13.5" r="3.5" /></>,
  image: <><rect x="3.5" y="5" width="17" height="14" rx="2" /><circle cx="9" cy="10" r="1.8" /><path d="m4 17 5-5 3.5 3.5L16 12l4.5 5" /></>,
  trash: <><path d="M4 7h16M9 7V4h6v3M6.5 7l1 13h9l1-13M10 11v6M14 11v6" /></>,
  shield: <><path d="M12 3 5 5.5v5.7c0 4.4 2.9 7.6 7 9.3 4.1-1.7 7-4.9 7-9.3V5.5Z" /><path d="m9 11.5 2.2 2.2L15.5 9.5" /></>,
  mail: <><rect x="3" y="5.5" width="18" height="13" rx="2" /><path d="m4 7 8 6 8-6" /></>,
  smartphone: <><rect x="7" y="2.5" width="10" height="19" rx="2" /><path d="M11 18.5h2" /></>,
  key: <><circle cx="8" cy="15" r="4.5" /><path d="m11.2 11.8 8.3-8.3M17 6l3 3M14.5 8.5l2.5 2.5" /></>,
  clock: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  message: <path d="M4 5h16a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H9l-5 4V6a1 1 0 0 1 1-1Z" />,
  settings: <><circle cx="12" cy="12" r="3.2" /><path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1" /></>,
  wallet: <><path d="M4 7.5A2.5 2.5 0 0 1 6.5 5H19v3M4 7.5V18a2 2 0 0 0 2 2h14a1 1 0 0 0 1-1V9a1 1 0 0 0-1-1H6.5A2.5 2.5 0 0 1 4 5.5Z" /><circle cx="16.5" cy="14" r="1" fill="currentColor" stroke="none" /></>,
  file: <><path d="M6 2.5h8L19 7.5V21a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-17a1 1 0 0 1 1-1Z" /><path d="M13.5 2.5v5.5H19M8.5 13h7M8.5 17h7" /></>,
  trophy: <><path d="M8 4h8v5a4 4 0 0 1-8 0Z" /><path d="M8 5H5a3 3 0 0 0 3.2 5M16 5h3a3 3 0 0 1-3.2 5M12 13v4M8.5 21h7M10 17h4l.7 4H9.3Z" /></>,
  graduation: <><path d="m2.5 9 9.5-4 9.5 4-9.5 4Z" /><path d="M6.5 11.5V16c0 1.7 2.5 3 5.5 3s5.5-1.3 5.5-3v-4.5M21.5 9v5" /></>,
  arrowLeft: <><path d="M20 12H5M10 6l-6 6 6 6" /></>,
  arrowRight: <><path d="M4 12h15M14 6l6 6-6 6" /></>,
  arrowUp: <><path d="M12 20V5M6 10l6-6 6 6" /></>,
  arrowDown: <><path d="M12 4v15M6 14l6 6 6-6" /></>,
  award: <><circle cx="12" cy="9" r="5.5" /><path d="m8.8 13.5-1.8 7 5-2.7 5 2.7-1.8-7" /></>,
  building: <><path d="M5 21V4a1 1 0 0 1 1-1h8a1 1 0 0 1 1 1v17M3 21h18M15 9h3a1 1 0 0 1 1 1v11" /><path d="M8 7h2M8 11h2M8 15h2M11.5 7h.01M11.5 11h.01" /></>,
  sparkles: <path d="M12 3v4M12 17v4M3 12h4M17 12h4M5.6 5.6l2.8 2.8M15.6 15.6l2.8 2.8M18.4 5.6l-2.8 2.8M8.4 15.6l-2.8 2.8" />,
  alert: <><path d="M12 4 2.8 20h18.4Z" /><path d="M12 10v4.5M12 17.4h.01" /></>,
  info: <><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 7.8h.01" /></>,
  chevronLeft: <path d="m14.5 5-7 7 7 7" />,
  chevronRight: <path d="m9.5 5 7 7-7 7" />,
  plus: <path d="M12 5v14M5 12h14" />,
  refresh: <><path d="M20 12a8 8 0 1 1-2.3-5.6M20 3.5V8h-4.5" /></>,
  mic: <><rect x="9" y="2.5" width="6" height="11" rx="3" /><path d="M5.5 11a6.5 6.5 0 0 0 13 0M12 17.5V21M8.5 21h7" /></>,
  micOff: <><path d="m4 4 16 16M9.5 5.2A3 3 0 0 1 15 5v4M15 10v.5a3 3 0 0 1-5.2 2M6 11a6.5 6.5 0 0 0 10.5 5M18.5 11a6.5 6.5 0 0 1-2 4.8M12 17.5V21M8.5 21h7" /></>,
  car: <><path d="M5 16 6.5 9.5A2 2 0 0 1 8.4 8h7.2a2 2 0 0 1 1.9 1.5L19 16M4 16h16v4h-2.5v-2h-11v2H4Z" /><circle cx="7.5" cy="18" r=".6" fill="currentColor" /><circle cx="16.5" cy="18" r=".6" fill="currentColor" /></>,
  id: <><rect x="2.5" y="5" width="19" height="14" rx="2" /><circle cx="8" cy="11" r="2.2" /><path d="M5 17c.6-1.8 1.7-2.7 3-2.7s2.4.9 3 2.7M14.5 9.5H19M14.5 13.5H19" /></>,
};

export default function Icon({ name, size = 18, className = '', filled = false }) {
  return (
    <svg className={'dc-icon ' + className} width={size} height={size} viewBox="0 0 24 24"
      fill={filled ? 'currentColor' : 'none'} stroke="currentColor" strokeWidth="1.8"
      strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      {PATHS[name] || PATHS.info}
    </svg>
  );
}
