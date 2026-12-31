'use client';

export function AmbientBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 -z-10 overflow-hidden select-none"
    >
      {/* Rich atmospheric gradients so WebGL2 Liquid Glass has color & light to refract */}
      <div
        className="absolute -top-[22%] -left-[12%] h-[62vh] w-[58vw] rounded-full opacity-45 dark:opacity-55"
        style={{
          background:
            'radial-gradient(circle at center, rgba(56, 189, 248, 0.34) 0%, rgba(37, 99, 235, 0.14) 45%, transparent 72%)',
        }}
      />
      <div
        className="absolute top-[18%] -right-[14%] h-[64vh] w-[56vw] rounded-full opacity-40 dark:opacity-50"
        style={{
          background:
            'radial-gradient(circle at center, rgba(129, 140, 248, 0.34) 0%, rgba(79, 70, 229, 0.14) 48%, transparent 74%)',
        }}
      />
      <div
        className="absolute -bottom-[24%] left-[24%] h-[54vh] w-[56vw] rounded-full opacity-35 dark:opacity-45"
        style={{
          background:
            'radial-gradient(circle at center, rgba(16, 185, 129, 0.24) 0%, rgba(14, 165, 233, 0.1) 46%, transparent 72%)',
        }}
      />

      {/* Subtle fine grid lines (Liquid Glass refracts crisp lines visibly at glass rims) */}
      <div
        className="absolute inset-0 opacity-[0.35] dark:opacity-[0.22]"
        style={{
          backgroundImage:
            'linear-gradient(to right, rgba(148, 163, 184, 0.16) 1px, transparent 1px), linear-gradient(to bottom, rgba(148, 163, 184, 0.16) 1px, transparent 1px)',
          backgroundSize: '48px 48px',
          maskImage:
            'radial-gradient(ellipse 75% 65% at 50% 42%, rgba(0,0,0,0.85) 0%, transparent 100%)',
          WebkitMaskImage:
            'radial-gradient(ellipse 75% 65% at 50% 42%, rgba(0,0,0,0.85) 0%, transparent 100%)',
        }}
      />
    </div>
  );
}
