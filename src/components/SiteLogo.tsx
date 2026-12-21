/** Top-left geometric monogram mark. Purely decorative, sits above the chrome backdrop. */
export default function SiteLogo() {
  return (
    <div className="site-logo" aria-hidden="true">
      <svg viewBox="110 110 300 300" fill="none" xmlns="http://www.w3.org/2000/svg">
        <path d="M310 260L360 360H160V318.252L239.126 160H360L310 260Z" fill="white" />
        <mask
          id="site-logo-mask"
          style={{ maskType: 'alpha' }}
          maskUnits="userSpaceOnUse"
          x="160"
          y="160"
          width="60"
          height="119"
        >
          <path d="M160 278.32V160H219.161L160 278.32Z" fill="white" />
        </mask>
        <g mask="url(#site-logo-mask)">
          <path d="M160 278.32V160H219.161L160 278.32Z" fill="white" fillOpacity="0.3" />
          <g filter="url(#site-logo-blur)">
            <path d="M310 260L360 360H160V318.252L239.126 160H360L310 260Z" fill="white" />
          </g>
        </g>
        <defs>
          <filter
            id="site-logo-blur"
            x="70"
            y="70"
            width="380"
            height="380"
            filterUnits="userSpaceOnUse"
            colorInterpolationFilters="sRGB"
          >
            <feFlood floodOpacity="0" result="BackgroundImageFix" />
            <feBlend mode="normal" in="SourceGraphic" in2="BackgroundImageFix" result="shape" />
            <feGaussianBlur stdDeviation="45" result="effect1_foregroundBlur" />
          </filter>
        </defs>
      </svg>
    </div>
  )
}
