import {useState} from 'react'

const tones=[
  ['Warm','#ff9951','#ffda94','#fff6db'],
  ['Neutral','#edd8aa','#fff4d6','#fffefa'],
  ['Cool','#9dc2fe','#deeeff','#ffffff']
]

export default function Studio(){
  const [tone,setTone]=useState(0)
  const [,amber,light,white]=tones[tone]
  return <div className="hero">
    <svg aria-hidden="true" viewBox="0 0 1440 720" preserveAspectRatio="xMidYMid slice">
      <defs>
        <radialGradient id="room" cx=".73" cy=".57" r=".58">
          <stop stopColor={amber}/><stop offset=".36" stopColor={amber} stopOpacity=".51"/>
          <stop offset=".77" stopColor="#884828" stopOpacity=".43"/><stop offset="1" stopColor="#45281e"/>
        </radialGradient>
        <radialGradient id="wood" cx=".72" cy=".31" r=".55">
          <stop stopColor={light}/><stop offset=".31" stopColor={amber}/><stop offset=".76" stopColor="#693629"/><stop offset="1" stopColor="#241d1b"/>
        </radialGradient>
        <linearGradient id="stem">
          <stop stopColor="#734d39"/><stop offset=".08" stopColor={light}/><stop offset=".33" stopColor={white}/>
          <stop offset=".65" stopColor={light}/><stop offset=".93" stopColor="#8b5a42"/><stop offset="1" stopColor={white}/>
        </linearGradient>
        <linearGradient id="side" x2=".2" y2="1">
          <stop stopColor="#e1e0cb"/><stop offset=".45" stopColor="#968878"/><stop offset="1" stopColor="#493125"/>
        </linearGradient>
        <radialGradient id="halo"><stop stopColor={white}/><stop offset=".44" stopColor={light} stopOpacity=".58"/><stop offset="1" stopColor={amber} stopOpacity="0"/></radialGradient>
        <filter id="blur" x="-50%" y="-200%" width="200%" height="500%"><feGaussianBlur stdDeviation="10"/></filter>
        <filter id="grain"><feTurbulence baseFrequency=".65" numOctaves="3" stitchTiles="stitch"/></filter>

      </defs>
      <rect width="1440" height="720" fill="#7d422a"/>
      <rect width="1440" height="720" fill="url(#room)"/>
      <path d="M450 0H650L390 550H210ZM740 0H773L518 550H486Z" fill="#afbfbf" opacity=".09" filter="url(#blur)"/>
      <path d="M0 565L1440 500V720H0Z" fill="url(#wood)"/>
      <ellipse cx="1030" cy="581" rx="316" ry="50" fill="url(#halo)"/>
      <ellipse cx="1050" cy="596" rx="143" ry="15" fill="#401d0c" filter="url(#blur)"/>
      <path d="M919 565h234v23a117 18 0 0 1-234 0Z" fill="url(#stem)"/>
      <ellipse cx="1036" cy="565" rx="117" ry="18" fill={white}/>
      <path d="M1003 230h66v332q-31 9-66 0Z" fill="url(#stem)"/>
      <ellipse cx="1036" cy="300" rx="387" ry="278" fill="url(#halo)"/>
      <ellipse cx="1036" cy="294" rx="224" ry="25" fill={white}/>
      <path d="M812 294a224 195 0 0 1 448 0q-224 23-448 0" fill="url(#side)"/>
      {Array.from({length:91},(_,i)=>{
        const x=Math.sin((i-45)*Math.PI/92)
        return <path key={i} d={`M1036 99 Q${1036+222*x} 103 ${1036+224*x} ${305-11*x*x}`} stroke="#fff4db" opacity=".22" strokeWidth="2" fill="none"/>
      })}
      <ellipse cx="1036" cy="310" rx="212" ry="27" fill={light} opacity=".65" filter="url(#blur)"/>
      <path d="M821 295q215 21 430 0" stroke={white} strokeWidth="5" fill="none"/>
      <g transform="translate(1270 512) rotate(-5)">
        <path d="M-40 67h320v42H-40z" fill="#3a3024"/><path d="M-40 67l78-34h240v34" fill="#856b53"/>
        <path d="M-28 31h248v33H-28z" fill="#d7b38b"/><path d="M-28 31l59-26h208v26" fill="#fff2cf"/>
        <path d="M-28 31h200m-200 33h200" stroke="#913c1e" strokeWidth="5"/>
      </g>
      <g transform="translate(737 569)">
        <ellipse rx="115" ry="16" cx="-30" cy="8" fill="#311607" opacity=".65" filter="url(#blur)"/>
        <ellipse rx="61" ry="12" cy="-131" fill="#5a3826" stroke="#d09b5d" strokeWidth="4"/>
        {[-16,-8,4,12,21].map((angle,i)=><g key={angle} transform={`rotate(${angle} 0 -60) translate(${i*8-17} ${i%2*23})`}>
          <rect width="13" height="197" x="-7" y="-237" fill={['#a54126','#e4c07e','#504431','#b15b28','#edcd96'][i]}/>
          <path d="M-7 -237L0 -263L6 -237Z" fill="#f6cc96"/><path d="M-2 -256L0 -263L2 -256Z" fill="#30251e"/>
          <path d="M4 -237v170" stroke="#fff1cb" opacity=".5" strokeWidth="3"/>
        </g>)}
        <path d="M-61 -131Q0 -109 61 -131L53 0Q0 22 -53 0Z" fill="url(#stem)"/>
        <path d="M-61 -131Q0 -109 61 -131L53 0Q0 22 -53 0Z" fill="#8f4126" opacity=".64"/>
        {Array.from({length:23},(_,i)=><path key={i} d={`M${(i-11)*5} ${-120-(i-11)**2*.075} l${(11-i)*.65} 130`} stroke="#4c281a" opacity=".25" strokeWidth="2"/>)}
      </g>
      <rect width="1440" height="720" filter="url(#grain)" opacity=".095"/>
    </svg>
    <div className="intro"><h1>A clearer desk</h1><p>Give your pens, cables and papers a place of their own.</p><a href="#collection">Shop the collection</a></div>
    <div className="tones" role="group" aria-label="Preview lighting"><span>Light study · {tones[tone][0]}</span>
      {tones.map(([name,,color],i)=><button key={name} type="button" aria-pressed={i===tone} aria-label={name+' light'} onClick={()=>setTone(i)}><span style={{background:color}}/></button>)}</div>
  </div>
}