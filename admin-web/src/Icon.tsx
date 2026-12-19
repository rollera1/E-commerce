const paths={
 overview:'M3 3h7v10H3z M14 3h7v5h-7z M14 12h7v9h-7z M3 17h7v4H3z',
 settings:'M3 6h4m4 0h10M3 18h10m4 0h4M7 4h4v4H7zM13 16h4v4h-4z',
 log:'M6 3h12v18H6zM9 8h6M9 12h6M9 16h3',
 product:'M3 4h9l9 9-8 8-10-10z M8 8h.1',
 orders:'M4 5h16v15H4z M4 13h5l1 2h4l1-2h5 M8 9h8',
 copy:'M10 3l2.4 6.6L19 12l-6.6 2.4L10 21l-2.4-6.6L1 12l6.6-2.4z M19 2v6m-3-3h6',
 inbox:'M4 4h16v13H10l-5 4v-4H4z M8 9h8m-8 4h5',
 shop:'M4 11v10h16V11M2 10l2-7h16l2 7q-2 4-5 0-2 4-5 0-2 4-5 0-3 4-5 0M9 21v-6h6v6',
 search:'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0m-2 5 6 6',
 refresh:'M20 10a8 8 0 1 0-1 6M20 4v6h-6',
 exit:'M11 4H4v16h7M9 12h12m-5-5 5 5-5 5',
 arrow:'M5 12h14M12 5l7 7-7 7',
 download:'M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4',
 menu:'M3 6h18M3 12h18M3 18h18',
 external:'M13 4h7v7m0-7L10 14M9 5H4v15h15v-5'
}
export default function Icon({name}:{name:keyof typeof paths}) {
 return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" stroke="currentColor" strokeWidth="1.8" fill="none" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]}/></svg>
}
