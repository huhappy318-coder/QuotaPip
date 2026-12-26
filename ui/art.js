const marks = {
  external:'M13 4h7v7m0-7L10 14m-1-9H5a1 1 0 00-1 1v13a1 1 0 001 1h13a1 1 0 001-1v-4',
  add:'M12 5v14M5 12h14', back:'M15 5l-7 7 7 7', right:'M9 5l7 7-7 7',
  up:'M5 15l7-7 7 7', down:'M5 9l7 7 7-7', close:'M6 6l12 12M6 18L18 6',
  sync:'M20.5 10a8.6 8.6 0 00-15-4l-2 2M3.5 3v5h5m-5 6a8.6 8.6 0 0015 4l2-2m0 5v-5h-5',
  clock:'M21 12a9 9 0 11-18 0 9 9 0 1118 0M12 7v5l3 2',
  pin:'M7 4h10l-1 8 3 3H5l3-3zM12 15v6',
  account:'M16 8a4 4 0 11-8 0 4 4 0 118 0M4 21a8 7 0 0116 0',
  eye:'M2 12q10-15 20 0-10 15-20 0M15 12a3 3 0 11-6 0 3 3 0 116 0',
  hidden:'M3 3l18 18M9 5q8-3 13 7l-3 4M5 8l-3 4q6 10 14 6',
  chart:'M4 5v15h16M8 15l4-5 3 2 5-7',
  settings:'M4 7h3m6 0h7M4 17h8m6 0h2M13 7a3 3 0 11-6 0 3 3 0 116 0M18 17a3 3 0 11-6 0 3 3 0 116 0',
  home:'M3 11a9 9 0 1118 0v4a5 5 0 01-5 5H8a5 5 0 01-5-5zM7 13l3-2 3 2 4-4',
  shield:'M12 3l8 3v5q0 7-8 10-8-3-8-10V6zM8 12l3 3 5-6',
  check:'M4 12l5 5L20 6', private:'M6 10h12a2 2 0 012 2v7a2 2 0 01-2 2H6a2 2 0 01-2-2v-7a2 2 0 012-2zm1 0V8a5 5 0 0110 0v2',
  power:'M12 3v9M6 6a9 9 0 1012 0',
  wallet:'M20 8H5a2 2 0 010-4h12v4M3 6v12a2 2 0 002 2h15V8M20 12h-5v4h5',
  warn:'M12 8v5m0 3v.1M21 12a9 9 0 11-18 0 9 9 0 1118 0',
  minimize:'M5 12h14',
  history:'M3 11a9 9 0 119 10 9 9 0 01-8-5M3 5v6h6M12 7v5l3 2',
  trash:'M4 6h16M7 6l1 14h8l1-14M9 6V3h6v3M11 10v6m3-6v6',
  bell:'M4 17h16l-2-4V9a6 6 0 00-12 0v4zM10 20q2 2 4 0',
  grid:'M4 4h6v6H4zM14 4h6v6h-6zM4 14h6v6H4zM14 14h6v6h-6z'
}

export function icon(id, size=18) {
  return `<svg aria-hidden="true" viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round" stroke-width="1.8"><path d="${marks[id]}"/></svg>`
}

const expressions={
  full:'<g stroke="none" fill="#36251f"><ellipse cx="61" cy="61" rx="3.5" ry="4.5"/><ellipse cx="105" cy="61" rx="3.5" ry="4.5"/><g fill="#fff6dd"><circle cx="62" cy="59.8" r="1"/><circle cx="106" cy="59.8" r="1"/></g></g>',
  low:'<path d="M48 57q12-9 24-5" fill="none" stroke-width="2.15"/><path d="M94 52q12-4 24 5" fill="none" stroke-width="2.15"/><g stroke="none" fill="#36251f"><ellipse cx="61" cy="63" rx="3.2" ry="3.35"/><ellipse cx="105" cy="63" rx="3.2" ry="3.35"/><g fill="#fff6dd"><circle cx="61.8" cy="62.2" r="0.72"/><circle cx="105.8" cy="62.2" r="0.72"/></g></g>',
  empty:'<path d="M55 63q5 6 10 0m35 0q5 6 10 0" fill="none" stroke-width="3"/>',
  old:'<path d="M47 55.5q7 3.5 14-1.2q7-3.2 12 2" fill="none" stroke-width="2.15"/><path d="M93 53.5q9-11 16-1.5q6 5.5 13 1" fill="none" stroke-width="2.15"/><g stroke="none" fill="#36251f"><ellipse cx="59.6" cy="62.4" rx="3.05" ry="3.9"/><ellipse cx="106.4" cy="59.4" rx="3.65" ry="4.35"/><g fill="#fff6dd"><circle cx="58.3" cy="61.5" r="0.78"/><circle cx="107.8" cy="57.9" r="1.02"/></g></g>',
  expiring:'<path d="M46 51.5q15-11 28 2" fill="none" stroke-width="2.15"/><path d="M92 53.5q13-13 28-2" fill="none" stroke-width="2.15"/><g stroke="none" fill="#36251f"><circle cx="61" cy="62" r="5.25"/><circle cx="105" cy="62" r="5.25"/><g fill="#fff6dd"><circle cx="63.1" cy="59.7" r="1.45"/><circle cx="107.1" cy="59.7" r="1.45"/><circle cx="59.2" cy="63.2" r="0.55"/><circle cx="103.2" cy="63.2" r="0.55"/></g></g>',
  private:'<path d="M53.5 52.5h15" fill="none" stroke-width="2.15"/><path d="M97.5 52.5h15" fill="none" stroke-width="2.15"/><g stroke="none" fill="#36251f"><ellipse cx="61" cy="61" rx="3.25" ry="3.5"/><ellipse cx="105" cy="61" rx="3.25" ry="3.5"/><g fill="#fff6dd"><circle cx="62" cy="60.1" r="0.65"/><circle cx="106" cy="60.1" r="0.65"/></g></g>'
}

export function landscape(state='full', mascot=true) {
  const masked=state==='private'
  const sleep=state==='empty'
  const tired=state==='low'||state==='old'
  const eyes=expressions[state]||expressions.full
  return `<svg class="scene" aria-hidden="true" viewBox="0 0 356 180" preserveAspectRatio="xMaxYMid slice" xmlns="http://www.w3.org/2000/svg">
    <defs>
      <linearGradient id="shore"><stop offset="0" stop-color="var(--sky)"/><stop offset=".48" stop-color="var(--sky)" stop-opacity=".92"/><stop offset=".83" stop-color="var(--sky)" stop-opacity="0"/></linearGradient>
      <linearGradient id="water" x1="0" x2="0" y1="0" y2="1"><stop stop-color="var(--pond1)"/><stop offset="1" stop-color="var(--pond2)"/></linearGradient>
      <linearGradient id="coat" x1="0" x2=".4" y1="0" y2="1"><stop stop-color="#db9260"/><stop offset="1" stop-color="#a75b39"/></linearGradient>
    </defs>
    <rect width="356" height="180" fill="var(--sky)"/>
    <circle cx="307" cy="46" r="25" fill="var(--sun)"/>
    <path d="M202 45q4-8 12-6 10-18 21-4 12-2 17 10Zm102 12q5-6 12-4 8-14 20-3 12-4 17 7" fill="var(--cloud)"/>
    <path d="M110 116Q183 27 226 71T330 62Q360 26 410 54V171H110" fill="var(--hill1)"/>
    <path d="M138 114Q176 67 236 96T358 67V144H123" fill="var(--hill2)"/>
    <g fill="var(--hill3)"><path d="M339 119V65l-15 32 8-2-11 15 11-1-8 11m32-65-17 38 7-3-12 19 14-1-11 14h36V54zM182 122V85l-9 21 4-1-10 13Z"/></g>
    <path d="M0 109q100-7 212 0t151-1v72H0Z" fill="url(#water)"/>
    <path d="M154 123h45m-35 12h17m36 26h45m38-38h32m-42 42h49" stroke="var(--cloud)" stroke-width="3" stroke-linecap="round" opacity=".7"/>
    <rect width="356" height="180" fill="url(#shore)"/>
    ${mascot?`<g class="otter" transform="translate(190 15)">
      <ellipse cx="88" cy="125" rx="67" ry="12" fill="#116452" opacity=".22"/>
      <g stroke="#582f21" stroke-width="2.6" stroke-linejoin="round" stroke-linecap="round">
        <path d="M92 123Q123 119 134 94Q138 87 143 93C154 115 130 130 105 130" fill="#995336"/>
        <path d="M38 123C37 76 61 68 82 67Q131 69 126 125Q91 134 38 123Z" fill="url(#coat)"/>
        <ellipse cx="82" cy="113" rx="29" ry="18" fill="#ffe1ac" stroke="none"/>
        <g transform="rotate(${masked?0:sleep?12:tired?-11:-5} 82 65)">
          <g fill="#b46943"><circle cx="46" cy="41" r="11"/><circle cx="118" cy="41" r="11"/></g>
          <path d="M36 65C36 40 54 23 82 23C111 23 129 42 129 65C130 105 35 105 36 65Z" fill="url(#coat)"/>
          <path d="M42 69C42 49 64 43 82 55C100 42 122 51 123 68C125 99 42 100 42 69Z" fill="#ffe3b5" stroke="none"/>
          <g stroke="none" fill="#f3a17a" opacity=".8"><ellipse cx="54" cy="71" rx="6.2" ry="3.4"/><ellipse cx="112" cy="71" rx="6.2" ry="3.4"/></g>
          ${eyes}
          <path d="M76 63Q76 59 83 60Q94 59 89 65Q83 72 76 63" fill="#3a251e" stroke="none"/>
          <path d="M83 67v3m-9 2q4 5 9-2 4 7 9 2M45 71l-16-3m18 9-14 2m86-8 16-4m-17 10 14 2" stroke-width="2.1" fill="none"/>
          <path d="M76 31l-5 4m11-5-4 5" stroke="#f5b981" stroke-width="2.4"/>
        </g>
        ${state==='expiring'?`<g stroke="#884938" stroke-width="1.9">
          <path d="M78 126Q57 115 59 104Q60 98 67 100Q72 92 78 96Q83 90 89 96Q97 92 100 100Q108 98 108 106Q109 114 89 126Z" fill="#ffba9d"/>
          <path d="M68 101L80 121L77 98M89 98L86 121L99 101" fill="none" stroke="#d37254"/>
          <path d="M76 126Q83 119 91 126Z" fill="#ffe0c0"/>
        </g>`:`<path d="M59 120q-3-20 16-23 29-4 30 21C99 132 64 131 59 120Z" fill="#f6bb54"/>
        <path d="M74 105q7-5 15-2" stroke="#ffe4a1" stroke-width="3" fill="none"/>`}
        <path d="M48 103Q67 93 70 107C71 116 58 120 49 115M118 103Q104 95 97 104C91 114 108 119 116 115" fill="#bd7447"/>
      </g>
      <path d="M20 122Q50 117 74 125T145 122L140 131Q92 145 30 132Z" fill="var(--pond1)"/>
      <path d="M22 123q20-4 41 1m22 3q22 5 56-5m-74 15h21" stroke="var(--cloud)" stroke-linecap="round" fill="none" stroke-width="3"/>
      ${masked?'':state==='old'?'<text x="135" y="35" font-size="23" font-weight="800" fill="var(--ink)">?</text>':sleep?'<text x="132" y="34" font-size="14" font-weight="700" fill="var(--ink)">Z z</text>':'<path d="M21 67l3 8 7 3-7 3-3 8-3-8-7-3 7-3zm120-39 2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" fill="var(--cloud)"/>'}
    </g>`:''}
  </svg>`
}
